// CoinGecko data layer for TailScout.
// Primary source: GeckoTerminal API (CoinGecko's DEX data network) — free, no key.
// Docs: https://www.geckoterminal.com/dex-api
// Optional: set COINGECKO_API_KEY to also use the CoinGecko Pro/Demo API for
// coin-level metadata (descriptions, categories, market rank).

import { readFileSync } from "node:fs";

// Minimal .env loader (no dependencies): KEY=VALUE lines.
try {
  const envText = readFileSync(new URL("../.env", import.meta.url), "utf8");
  for (const line of envText.split("\n")) {
    const m = line.match(/^([A-Z_]+)=(.*)$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim();
  }
} catch { /* no .env — keyless mode */ }

const API_KEY = process.env.COINGECKO_API_KEY || null;
// With a Pro key, route onchain calls through the Pro host (500 RPM Analyst
// limits instead of the public GeckoTerminal rate limit).
const GT_BASE = API_KEY ? "https://pro-api.coingecko.com/api/v3/onchain" : "https://api.geckoterminal.com/api/v2";
const CG_BASE = "https://pro-api.coingecko.com/api/v3";
const keyHeaders = () => (API_KEY ? { "x-cg-pro-api-key": API_KEY } : {});

// Every upstream call carries a timeout: one hanging GeckoTerminal
// request used to stall a whole feed/ticker build (~35s observed),
// which then timed out the bot's check-channel trending fetch.
// 8s is generous for a single GT call; callers fan out in parallel,
// so a build is bounded by roughly two timeout waves, not N.
export const UPSTREAM_TIMEOUT_MS = 8_000;

async function getJson(url, headers = {}) {
  const res = await fetch(url, {
    headers: { Accept: "application/json", ...headers },
    signal: typeof AbortSignal !== "undefined" && AbortSignal.timeout
      ? AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) : undefined,
  });
  if (!res.ok) {
    const e = new Error(`GET ${url} -> ${res.status}`);
    e.status = res.status;
    throw e;
  }
  return res.json();
}

// Trending pools on Solana (most active right now).
export async function trendingSolanaPools(page = 1) {
  const j = await getJson(`${GT_BASE}/networks/solana/trending_pools?page=${page}`, keyHeaders());
  return j.data ?? [];
}

// Newest pools on Solana (the raw long tail — most new launches live here).
export async function newSolanaPools(page = 1) {
  const j = await getJson(`${GT_BASE}/networks/solana/new_pools?page=${page}`, keyHeaders());
  return j.data ?? [];
}

// Top pools by 24h volume, for a baseline of "established" Solana liquidity.
export async function topSolanaPools(page = 1) {
  const j = await getJson(`${GT_BASE}/networks/solana/pools?page=${page}`, keyHeaders());
  return j.data ?? [];
}

// Coin-level metadata from the main CoinGecko API (needs a demo/pro key for
// anything beyond ping-rate limits; returns null without a key).
export async function coinMetadata(coingeckoId) {
  if (!API_KEY || !coingeckoId) return null;
  const headers = keyHeaders();
  const j = await getJson(
    `${CG_BASE}/coins/${coingeckoId}?localization=false&tickers=false&market_data=true&community_data=false&developer_data=false`,
    headers
  );
  return j;
}

// Normalise a GeckoTerminal pool object into the shape the scorer uses.
export function normalisePool(pool) {
  const a = pool.attributes ?? {};
  const vol = a.volume_usd ?? {};
  const chg = a.price_change_percentage ?? {};
  const tx = a.transactions ?? {};
  const buys24 = tx.h24?.buys ?? 0;
  const sells24 = tx.h24?.sells ?? 0;
  const txCount = (w) => (tx[w]?.buys ?? 0) + (tx[w]?.sells ?? 0);
  const baseId = pool.relationships?.base_token?.data?.id ?? "";
  return {
    tokenAddress: baseId.startsWith("solana_") ? baseId.slice(7) : null,
    poolAddress: a.address,
    name: a.name, // e.g. "TOKEN / SOL"
    tokenSymbol: (a.name ?? "").split("/")[0]?.trim() ?? "?",
    createdAt: a.pool_created_at ? new Date(a.pool_created_at) : null,
    priceUsd: parseFloat(a.base_token_price_usd ?? "0"),
    fdvUsd: a.fdv_usd != null ? parseFloat(a.fdv_usd) : null,
    marketCapUsd: a.market_cap_usd != null ? parseFloat(a.market_cap_usd) : null,
    liquidityUsd: parseFloat(a.reserve_in_usd ?? 0),
    volume: {
      m5: parseFloat(vol.m5 ?? 0), m30: parseFloat(vol.m30 ?? 0), h1: parseFloat(vol.h1 ?? 0),
      h6: parseFloat(vol.h6 ?? 0), h24: parseFloat(vol.h24 ?? 0),
    },
    txns: { m30: txCount("m30"), h1: txCount("h1") },
    change: {
      m5: parseFloat(chg.m5 ?? 0), m30: parseFloat(chg.m30 ?? 0), h1: parseFloat(chg.h1 ?? 0),
      h6: parseFloat(chg.h6 ?? 0), h24: parseFloat(chg.h24 ?? 0),
    },
    buys24, sells24,
    buySellRatio: sells24 > 0 ? buys24 / sells24 : (buys24 > 0 ? Infinity : 0),
  };
}

// Batch token identity (name + image) for up to 30 addresses in ONE call —
// used so every card can show the token's picture, not just enriched ones.
// Also returns the token-level market figures (price, FDV, market cap —
// the aggregated numbers CoinGecko itself headlines for the token) and
// GeckoTerminal's own top pool for the token, so callers can align pool
// reports with them the way contract search already does.
// Returns a Map: address -> { name, imageUrl, priceUsd, fdvUsd,
// marketCapUsd, topPoolAddress }. Works keyless too.
export async function tokensMulti(addresses) {
  const list = [...new Set(addresses.filter(Boolean))];
  const out = new Map();
  if (!list.length) return out;
  // The multi endpoint takes up to 30 addresses per call; chunk larger
  // lists (the feed now runs to 75 tokens, Fresh to 200) and merge.
  // Chunks run in PARALLEL (they were sequential: a 165-token ticker
  // paid 6 round-trips back to back). Each chunk still fails soft.
  const chunks = [];
  for (let i = 0; i < list.length; i += 30) chunks.push(list.slice(i, i + 30));
  await Promise.all(chunks.map(async (chunk) => {
    try {
      const j = await getJson(`${GT_BASE}/networks/solana/tokens/multi/${chunk.join(",")}`, keyHeaders());
      for (const d of j.data ?? []) {
        const a = d.attributes ?? {};
        if (a.address) out.set(a.address, {
          name: a.name ?? null,
          imageUrl: a.image_url ?? null,
          priceUsd: a.price_usd != null ? parseFloat(a.price_usd) : null,
          fdvUsd: a.fdv_usd != null ? parseFloat(a.fdv_usd) : null,
          marketCapUsd: a.market_cap_usd != null ? parseFloat(a.market_cap_usd) : null,
          topPoolAddress: (d.relationships?.top_pools?.data?.[0]?.id ?? "").replace(/^solana_/, "") || null,
        });
      }
    } catch { /* images are additive; never fail the feed over them */ }
  }));
  return out;
}

// Override a pool report's headline price / FDV / market cap with the
// token-level aggregated figures (the ones CoinGecko headlines for the
// token itself), when they exist. Pool data still drives liquidity,
// volume, flow and age. Shared by contract search, the feed, Fresh and
// the Ask scan so the same token shows the same headline figures on
// every surface. Guards mirror the original search fix: a missing or
// zero figure never overwrites a real pool figure.
export function applyTokenFigures(t, m) {
  if (!t || !m) return t;
  if (m.priceUsd) t.priceUsd = m.priceUsd;
  if (m.fdvUsd != null) t.fdvUsd = m.fdvUsd;
  if (m.marketCapUsd != null) t.marketCapUsd = m.marketCapUsd;
  return t;
}

// SOL market snapshot from the main CoinGecko API (price + windowed
// percentage changes). Uses the Pro host with the key, the public host
// without one. Returns null on any failure.
export async function solanaMarket() {
  try {
    const host = API_KEY ? CG_BASE : "https://api.coingecko.com/api/v3";
    const j = await getJson(`${host}/coins/markets?vs_currency=usd&ids=solana&price_change_percentage=1h,24h,7d`, keyHeaders());
    const m = Array.isArray(j) ? j[0] : null;
    if (!m) return null;
    return {
      price: m.current_price ?? null,
      change1h: m.price_change_percentage_1h_in_currency ?? null,
      change24h: m.price_change_percentage_24h ?? null,
      change7d: m.price_change_percentage_7d_in_currency ?? null,
      volume24: m.total_volume ?? null,
      marketCap: m.market_cap ?? null,
    };
  } catch { return null; }
}

// Token info via the CoinGecko onchain API (Pro key): name, image,
// coingecko_coin_id, supply, and socials where available.
export async function tokenInfo(tokenAddress) {
  if (!tokenAddress) return null;
  const j = await getJson(`${GT_BASE}/networks/solana/tokens/${tokenAddress}/info`, keyHeaders());
  return j.data?.attributes ?? null;
}

// Top holders via the CoinGecko onchain API (Pro key): used for the
// concentration signal — if a handful of wallets hold most of the supply,
// they can dump on everyone else.
export async function topHolders(tokenAddress) {
  if (!tokenAddress) return null;
  const j = await getJson(`${GT_BASE}/networks/solana/tokens/${tokenAddress}/top_holders`, keyHeaders());
  // Shape: data.attributes.holders = [{ rank, address, label, percentage }]
  return j.data?.attributes?.holders ?? [];
}

// Share of supply held by the top N non-LP holders, as a percentage (0-100),
// or null when holder data is unavailable. LP-labelled wallets are the
// liquidity pool itself — locked liquidity, not a dump risk — so they are
// excluded from the concentration figure.
export function holderConcentration(holders, n = 10) {
  if (!holders?.length) return null;
  const real = holders.filter((h) => (h.label ?? "") !== "LP");
  const pct = real.slice(0, n).map((h) => parseFloat(h.percentage ?? 0));
  if (!pct.length || pct.every((p) => !p)) return null;
  return pct.reduce((a, b) => a + b, 0);
}

// All DEX pools for one token (CoinGecko onchain API), best first.
// Used by contract-address search: pick the deepest pool and score it.
export async function tokenPools(tokenAddress, page = 1) {
  const j = await getJson(`${GT_BASE}/networks/solana/tokens/${tokenAddress}/pools?page=${page}`, keyHeaders());
  return j.data ?? [];
}

// Token-level data from the CoinGecko onchain API: the token's own
// identity, price, FDV, market cap, total reserve and 24h volume (not a
// pool's). Returns null when GeckoTerminal does not know the token.
// Search uses this for tokens that trade only as a pool's quote side
// (majors, stables, many alts) so their reports stay accurate.
export async function tokenMeta(tokenAddress) {
  if (!tokenAddress) return null;
  try {
    const j = await getJson(`${GT_BASE}/networks/solana/tokens/${tokenAddress}`, keyHeaders());
    const a = j.data?.attributes;
    if (!a) return null;
    return {
      name: a.name ?? null,
      symbol: a.symbol ?? null,
      imageUrl: a.image_url ?? null,
      coingeckoCoinId: a.coingecko_coin_id ?? null,
      priceUsd: parseFloat(a.price_usd ?? "0"),
      fdvUsd: a.fdv_usd != null ? parseFloat(a.fdv_usd) : null,
      marketCapUsd: a.market_cap_usd != null ? parseFloat(a.market_cap_usd) : null,
      reserveUsd: a.total_reserve_in_usd != null ? parseFloat(a.total_reserve_in_usd) : null,
      volumeH24: parseFloat(a.volume_usd?.h24 ?? "0"),
      topPoolAddress: (j.data.relationships?.top_pools?.data?.[0]?.id ?? j.data.relationships?.top_pool?.data?.id ?? "").replace(/^solana_/, "") || null,
    };
  } catch { return null; }
}

// One pool by its address (CoinGecko onchain API). Used by Guardian mode
// to recheck a specific watched pool. Returns the raw pool object or null.
export async function poolByAddress(poolAddress) {
  if (!poolAddress) return null;
  const j = await getJson(`${GT_BASE}/networks/solana/pools/${poolAddress}`, keyHeaders());
  return j.data ?? null;
}

// OHLCV candles for one pool (CoinGecko onchain API). Returns the raw
// list, newest first: [timestamp, open, high, low, close, volumeUsd].
export async function poolOhlcv(poolAddress, timeframe, aggregate, limit) {
  const j = await getJson(
    `${GT_BASE}/networks/solana/pools/${poolAddress}/ohlcv/${timeframe}?aggregate=${aggregate}&limit=${limit}&currency=usd`,
    keyHeaders()
  );
  return j.data?.attributes?.ohlcv_list ?? [];
}
