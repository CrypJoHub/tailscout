// Wallet-cluster detection — the holder-concentration blind spot.
//
// The top-10-holders figure (enrich.js) reads each big wallet on its own.
// A single entity can stay invisible in that list by splitting its bag
// across many wallets it controls: 25 wallets at 0.6% each never trip a
// per-wallet check, but together they are a 15% hidden hand. This module
// links wallets back into entities using two on-chain signals:
//
//   A. Same owner — several of the largest token accounts belong to one
//      wallet (split across token accounts).
//   B. Shared funder — several wallets were all first funded with SOL by
//      the same wallet (the classic fresh-cluster pattern: one funder
//      seeds a batch of wallets that then buy together).
//
// Data comes straight from the public Solana RPC — no API key, no third
// party indexer. One exception: getTokenLargestAccounts is aggressively
// rate-limited on the public RPC (persistent HTTP 429 from many egress
// IPs), so when it is unavailable the base holder list falls back to the
// CoinGecko top-holders data the app already fetches for concentration
// (src/coingecko.js) and only the funder tracing stays on RPC. Either
// way the result object records its `source`, and percentages are only
// ever computed from fetched data. Analysis runs ON DEMAND only
// (single-token lookups), is cached per mint for 10 minutes, and the
// feed merely reads the cache — it never triggers RPC work. Honest-data
// rule: a missing flag means "not detected / not checked", never
// "proven clean", and any failure degrades to no flag at all rather
// than an invented one.

import { tr } from "./i18n.js";
import { topHolders } from "./coingecko.js";

const RPC_URL = process.env.SOLANA_RPC_URL || "https://api.mainnet-beta.solana.com";
const CACHE_TTL_MS = 10 * 60_000;
const FAIL_TTL_MS = 60_000;
const MAX_OWNERS_TRACED = 10;   // distinct owners whose funder we trace
const MAX_SIG_PAGES = 4;        // 4 x 1000 signatures back per owner
const MAX_CALLS_PER_TOKEN = 56; // soft budget; tracing stops beyond it (partial)
const REQ_TIMEOUT_MS = Number(process.env.SOLANA_RPC_TIMEOUT_MS) || 8_000;
const FUNDER_DEADLINE_MS = Number(process.env.SOLANA_CLUSTER_DEADLINE_MS) || 14_000;

// Owners that are infrastructure, not wallets: never traced, never
// counted as cluster members. (Pool vaults are owned by per-pool PDA
// authorities — a single account each — so the >=2-accounts rule below
// already keeps them out; programs are excluded outright.)
const INFRA_OWNERS = new Set([
  "11111111111111111111111111111111", // System Program
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", // SPL Token
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb", // Token-2022
  "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL", // Associated Token
  "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8", // Raydium AMM v4
  "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P", // pump.fun
  "whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc", // Orca Whirlpools
  "1nc1nerator11111111111111111111111111111111", // burn incinerator
]);

// mint -> { at, result } | { at, promise }
const cache = new Map();
let rpcCalls = 0;

// One JSON-RPC call via fetch with a hard timeout. "Connection: close"
// asks for a fresh connection per call — some egress proxies kill reused
// keep-alive sockets mid-batch, and a dead socket must only ever cost us
// one call. Resolves null on any failure (HTTP error, RPC error,
// timeout). With opts.retries, HTTP-429 / RPC-429 responses (the public
// endpoint rate-limits expensive methods per IP) are retried with
// backoff; every attempt counts toward rpcCalls.
async function rpc(method, params, opts = {}) {
  const timeoutMs = opts.timeoutMs ?? REQ_TIMEOUT_MS;
  const retries = opts.retries ?? 0;
  for (let attempt = 0; ; attempt++) {
    rpcCalls++;
    let rateLimited = false;
    try {
      const res = await fetch(RPC_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json", Connection: "close" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.status === 429) rateLimited = true;
      else if (!res.ok) return null;
      else {
        const j = await res.json().catch(() => null);
        if (j && !j.error) return j.result ?? null;
        if (j?.error?.code !== 429) return null;
        rateLimited = true;
      }
    } catch {
      return null;
    }
    if (!rateLimited || attempt >= retries) return null;
    await new Promise((r) => setTimeout(r, attempt === 0 ? 1500 : 4000));
  }
}

// The wallet that first funded `owner`: walk the owner's signatures
// back to the earliest transaction (bounded pages) and look for a
// system transfer / createAccount INTO the owner; failing that, the
// earliest transaction's fee payer (its sponsor — see below). Returns
// the funder address, or null when unknown (too much history, no
// funding evidence, or any RPC failure). Never guesses beyond that.
async function traceFirstFunder(owner, deadline, budget) {
  let before = null;
  let earliestSig = null;
  for (let page = 0; page < MAX_SIG_PAGES; page++) {
    if (Date.now() > deadline || budget.spent()) return { funder: null, partial: true };
    const opts = { limit: 1000 };
    if (before) opts.before = before;
    const sigs = await rpc("getSignaturesForAddress", [owner, opts]);
    if (!Array.isArray(sigs) || sigs.length === 0) return { funder: null, partial: page > 0 };
    earliestSig = sigs[sigs.length - 1].signature;
    if (sigs.length < 1000) break; // reached the wallet's first transaction
    before = earliestSig;
    if (page === MAX_SIG_PAGES - 1) return { funder: null, partial: true }; // history too deep to reach the start
  }
  if (!earliestSig) return { funder: null, partial: false };
  const tx = await rpc("getTransaction", [earliestSig, { encoding: "jsonParsed", maxSupportedTransactionVersion: 0 }]);
  const instrs = [
    ...(tx?.transaction?.message?.instructions ?? []),
    ...((tx?.meta?.innerInstructions ?? []).flatMap((g) => g.instructions ?? [])),
  ];
  for (const ix of instrs) {
    if (ix?.program !== "system" || !ix.parsed?.info) continue;
    const info = ix.parsed.info;
    if (ix.parsed.type === "transfer" && info.destination === owner && info.source && info.source !== owner) {
      return { funder: info.source, partial: false };
    }
    if (ix.parsed.type === "createAccount" && info.newAccount === owner && info.source && info.source !== owner) {
      return { funder: info.source, partial: false };
    }
  }
  // No direct SOL transfer into the wallet in its first transaction —
  // common when the wallet was sponsored: someone else paid for the
  // transaction that created its token account / placed its first trade
  // (the wallet itself may never have held SOL). That sponsor — the
  // first transaction's fee payer — is the wallet's effective funder,
  // and batch-created cluster wallets share one.
  const payer = tx?.transaction?.message?.accountKeys?.[0]?.pubkey
    ?? tx?.transaction?.message?.accountKeys?.[0];
  if (payer && payer !== owner) return { funder: payer, partial: false };
  return { funder: null, partial: false };
}

// Base holder list, RPC first: the mint's largest token accounts with
// owners resolved in one batched call. Returns [{ account, owner, pct }]
// or null when the RPC path is unavailable (notably the persistent 429
// on getTokenLargestAccounts).
async function accountsFromRpc(mint) {
  const [supplyRes, largestRes] = await Promise.all([
    rpc("getTokenSupply", [mint], { retries: 2 }),
    rpc("getTokenLargestAccounts", [mint], { retries: 2 }),
  ]);
  const supply = supplyRes?.value?.amount ? BigInt(supplyRes.value.amount) : null;
  const largest = largestRes?.value ?? null;
  if (!supply || supply === 0n || !Array.isArray(largest) || !largest.length) return null;
  const acctAddrs = largest.map((a) => a.address);
  const multi = await rpc("getMultipleAccounts", [acctAddrs, { encoding: "jsonParsed", commitment: "confirmed" }]);
  const accounts = [];
  (multi?.value ?? []).forEach((v, i) => {
    const info = v?.data?.parsed?.info;
    if (!info || info.mint !== mint || !info.owner) return;
    if (INFRA_OWNERS.has(info.owner) || info.owner === mint) return;
    const amount = BigInt(info.tokenAmount?.amount ?? largest[i]?.amount ?? "0");
    if (amount === 0n) return;
    accounts.push({ account: acctAddrs[i], owner: info.owner, pct: Number((amount * 100000n) / supply) / 1000 });
  });
  return accounts.length ? accounts : null;
}

// Fallback base list: CoinGecko's top holders (the same data enrich.js
// uses), percentages as published. Holder addresses are resolved through
// the RPC: a token account resolves to its owner; anything else (a plain
// wallet, or an account since closed) stands as its own owner.
async function accountsFromCoinGecko(mint) {
  let holders = null;
  try { holders = await topHolders(mint); } catch { /* fall through */ }
  const real = (holders ?? []).filter((h) => (h.label ?? "") !== "LP" && h.address);
  if (!real.length) return null;
  const addrs = real.slice(0, 20).map((h) => h.address);
  const multi = await rpc("getMultipleAccounts", [addrs, { encoding: "jsonParsed", commitment: "confirmed" }]);
  const accounts = [];
  real.slice(0, 20).forEach((h, i) => {
    const info = multi?.value?.[i]?.data?.parsed?.info;
    const isTokenAcct = info && info.mint === mint && info.owner;
    const owner = isTokenAcct ? info.owner : h.address;
    if (INFRA_OWNERS.has(owner) || owner === mint) return;
    const pct = parseFloat(h.percentage ?? 0);
    if (!isFinite(pct) || pct <= 0) return;
    accounts.push({ account: h.address, owner, pct });
  });
  return accounts.length ? accounts : null;
}

// Full analysis for one mint. Resolves to a result object, or null when
// no base holder data could be fetched from either source.
async function runAnalysis(mint) {
  const started = Date.now();
  const callsBefore = rpcCalls;
  let source = "rpc";
  let accounts = await accountsFromRpc(mint);
  if (!accounts) {
    accounts = await accountsFromCoinGecko(mint);
    source = "coingecko";
  }
  if (!accounts) return null;

  // Union-find over token accounts.
  const parent = accounts.map((_, i) => i);
  const find = (x) => (parent[x] === x ? x : (parent[x] = find(parent[x])));
  const union = (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) parent[ra] = rb; };
  const byOwner = new Map();
  accounts.forEach((a, i) => {
    if (!byOwner.has(a.owner)) byOwner.set(a.owner, []);
    byOwner.get(a.owner).push(i);
  });
  for (const idxs of byOwner.values()) for (let k = 1; k < idxs.length; k++) union(idxs[0], idxs[k]);

  // Signal B: trace first funders for the biggest owners, in parallel
  // batches, under a deadline. Owners left untraced simply stay unlinked.
  let partial = false;
  const ownerTotals = [...byOwner.entries()]
    .map(([owner, idxs]) => ({ owner, total: idxs.reduce((s, i) => s + accounts[i].pct, 0) }))
    .sort((a, b) => b.total - a.total);
  const traced = ownerTotals.slice(0, MAX_OWNERS_TRACED);
  if (ownerTotals.length > traced.length) partial = true;
  const deadline = Date.now() + FUNDER_DEADLINE_MS;
  const budget = { spent: () => rpcCalls - callsBefore > MAX_CALLS_PER_TOKEN };
  const funderOf = new Map();
  for (let i = 0; i < traced.length; i += 6) {
    const batch = traced.slice(i, i + 6);
    const results = await Promise.all(batch.map((o) => traceFirstFunder(o.owner, deadline, budget)));
    results.forEach((r, k) => {
      if (r.partial) partial = true;
      if (r.funder && r.funder !== batch[k].owner && !INFRA_OWNERS.has(r.funder)) funderOf.set(batch[k].owner, r.funder);
    });
    if (Date.now() > deadline || budget.spent()) { partial = true; break; }
  }
  const byFunder = new Map();
  for (const [owner, funder] of funderOf) {
    if (!byFunder.has(funder)) byFunder.set(funder, []);
    byFunder.get(funder).push(owner);
  }
  for (const owners of byFunder.values()) {
    if (owners.length < 2) continue;
    const idxs = owners.flatMap((o) => byOwner.get(o) ?? []);
    for (let k = 1; k < idxs.length; k++) union(idxs[0], idxs[k]);
  }

  // Aggregate entities.
  const groups = new Map();
  accounts.forEach((a, i) => {
    const root = find(i);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(a);
  });
  const entities = [...groups.values()].map((members) => {
    const owners = [...new Set(members.map((m) => m.owner))];
    const pct = Math.round(members.reduce((s, m) => s + m.pct, 0) * 1000) / 1000;
    const signals = [];
    if (owners.length > 1) signals.push("funder");
    if (owners.some((o) => members.filter((m) => m.owner === o).length > 1)) signals.push("owner");
    if (owners.length === 1 && members.length > 1 && !signals.includes("owner")) signals.push("owner");
    return { wallets: members.length, accounts: members.length, owners: owners.length, pct, signals };
  }).sort((a, b) => b.pct - a.pct);

  // The flag needs a genuinely hidden concentration: a combined share
  // over 10% spread across 2+ holding addresses. A lone single-account
  // whale is already plainly visible in the top-holders data, so it is
  // deliberately NOT flagged here (no double-flagging).
  const largestFlagged = entities.find((e) => e.pct > 10 && e.accounts >= 2) ?? null;
  return {
    mint, at: Date.now(), partial, source,
    accountsChecked: accounts.length,
    entities: entities.filter((e) => e.pct > 1),
    largestFlagged,
    rpcCalls: rpcCalls - callsBefore,
    ms: Date.now() - started,
  };
}

// Cached entry point. Concurrent lookups for the same mint share one
// in-flight analysis; failures are cached briefly so a sick RPC is not
// hammered, and never surface as errors to callers.
export function analyzeClusters(mint) {
  if (!mint) return Promise.resolve(null);
  const hit = cache.get(mint);
  if (hit) {
    if (hit.promise) return hit.promise;
    const ttl = hit.result ? CACHE_TTL_MS : FAIL_TTL_MS;
    if (Date.now() - hit.at < ttl) return Promise.resolve(hit.result);
  }
  const promise = runAnalysis(mint)
    .catch(() => null)
    .then((result) => {
      cache.set(mint, { at: Date.now(), result });
      return result;
    });
  cache.set(mint, { at: Date.now(), promise });
  return promise;
}

// Synchronous cache read for the feed path — no RPC work, ever.
export function getCachedClusters(mint) {
  const hit = cache.get(mint);
  if (!hit || hit.promise || !hit.result) return null;
  if (Date.now() - hit.at >= CACHE_TTL_MS) return null;
  return hit.result;
}

// Synchronous state of one mint's analysis, for the non-blocking lookup
// and the /api/clusters poll: "done" (a completed result is cached —
// possibly null when no holder data could be fetched), "running" (an
// analysis is in flight), or "none" (never started, or cache expired).
export function getClusterState(mint) {
  if (!mint) return { status: "none", result: null };
  const hit = cache.get(mint);
  if (!hit) return { status: "none", result: null };
  if (hit.promise) return { status: "running", result: null };
  const ttl = hit.result ? CACHE_TTL_MS : FAIL_TTL_MS;
  if (Date.now() - hit.at >= ttl) return { status: "none", result: null };
  return { status: "done", result: hit.result };
}

// Fire-and-forget: kick off the analysis without awaiting it.
// analyzeClusters already dedupes concurrent runs for a mint and writes
// the result to the cache when it lands. (No seed data is passed: the
// analysis sources its own base holder list — RPC largest accounts, or
// the same CoinGecko top-holders fallback — so callers have nothing
// extra to hand it.)
export function startClusterAnalysis(mint) {
  if (!mint) return;
  analyzeClusters(mint).catch(() => {});
}

function signalKey(entity) {
  const has = (s) => entity.signals.includes(s);
  if (has("funder") && has("owner")) return "cluster_sig_both";
  if (has("funder")) return "cluster_sig_funder";
  return "cluster_sig_owner";
}

// Apply a completed analysis to a scored token (mutates a copy): flag +
// reason + score adjustment, following the enrich.js holder pattern —
// >=25% costs 12 points like the top-holder high tier, >10% costs 5
// like the mid tier. Also attaches the structured data + the localized
// detail line. Idempotent per token object.
export function applyClusters(t, analysis, lang = "en") {
  if (!t || !analysis || t.clusterApplied) return t;
  const out = { ...t, clusterApplied: true };
  const e = analysis.largestFlagged;
  out.clusterData = {
    checked: true,
    partial: analysis.partial,
    source: analysis.source,
    accountsChecked: analysis.accountsChecked,
    largest: e ? { wallets: e.wallets, owners: e.owners, pct: e.pct, signals: e.signals } : null,
  };
  if (!e) return out;
  const pct = e.pct;
  const hi = pct >= 25;
  out.score = Math.max(0, out.score - (hi ? 12 : 5));
  out.flags = [...out.flags, tr(lang, "cluster_flag", { n: e.wallets, pct: pct.toFixed(1) })];
  out.reasons = [...out.reasons, tr(lang, hi ? "cluster_reason_hi" : "cluster_reason_mid", { n: e.wallets, pct: pct.toFixed(1) })];
  out.clusterLine = tr(lang, "cluster_line", {
    n: e.wallets, pct: pct.toFixed(1), signal: tr(lang, signalKey(e)),
  });
  return out;
}

// On-demand path (single-token lookup): run (or reuse) the analysis and
// apply it. Never throws — RPC trouble just means no cluster data.
// NOTE: this BLOCKS on the analysis (seconds on a cold mint). The live
// lookup path uses attachClusters() below instead; this remains for
// callers that explicitly want the completed result.
export async function enrichWithClusters(t, lang = "en") {
  if (!t?.tokenAddress) return t;
  try {
    const analysis = await analyzeClusters(t.tokenAddress);
    return applyClusters(t, analysis, lang);
  } catch {
    return t;
  }
}

// Non-blocking lookup path: if a completed analysis is cached, apply it
// exactly as enrichWithClusters would. Otherwise start the analysis in
// the background and mark the token pending — no flag, no score change —
// so the response returns at normal lookup speed and the client polls
// /api/clusters for the finished result.
export function attachClusters(t, lang = "en") {
  if (!t?.tokenAddress) return t;
  const state = getClusterState(t.tokenAddress);
  if (state.status === "done") {
    return state.result ? applyClusters(t, state.result, lang) : t;
  }
  startClusterAnalysis(t.tokenAddress);
  if (t.clusterApplied || t.clusterData) return t;
  const out = { ...t };
  out.clusterData = { checked: false, pending: true };
  out.clusterPendingLabel = tr(lang, "cluster_checking");
  return out;
}

// Feed path: apply only what an earlier lookup already cached.
export function applyCachedClusters(t, lang = "en") {
  if (!t?.tokenAddress) return t;
  const analysis = getCachedClusters(t.tokenAddress);
  return analysis ? applyClusters(t, analysis, lang) : t;
}
