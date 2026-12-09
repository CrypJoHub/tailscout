// Ask TailScout — plain language scouting. The user types what they want
// in words ("safe tokens under $1M, not a pump"), a deterministic parser
// turns it into criteria, and the wider Solana meme ecosystem is filtered
// against them: the top pools across Solana DEXs (pages 1 to 8 of
// CoinGecko's top pools list), one entry per token, majors and stables
// excluded, every candidate scored. Matches are ranked safest first
// (score, then liquidity) and capped at 100; the UI pages them 20 at a
// time. Every match carries the reason it matched, in the user's
// language, and anything the parser did not recognise is simply ignored,
// never an error. The parser is English keyword based; numbers and units
// are language neutral, and the answers come back fully translated.
//
// Criteria and their rules:
//   scoreMin     "over 70", "score > 60", "at least 75", "safe" (= 70)
//   fdvMax       "under $1M", "below 500k", "small cap", "micro cap" (= $1M)
//   fdvMin       "over $2M"
//   liqMin       "at least $50K liquidity", "liquid", "deep liquidity" (= $100K)
//   volHigh      "high volume"      volume24 at least $500K
//   volRising    "rising volume"    turnover rule: 24h volume is at least
//                                   3 times the pool liquidity, the pool
//                                   trades several times its own size a
//                                   day, a plain sign of rising interest
//   steady       "not a pump", "no pumps", "steady"
//                                   24h change at most 300, 1h at most 50
//   fresh        "new", "fresh"     pool younger than 24 hours
//   established  "established", "older"   pool older than 7 days
//   twoSided     "two sided", "real trading"
//                                   buy sell ratio inside 0.8 to 1.6
//   distributed  "well distributed", "no whales"
//                                   top 10 holders at most 40%, and only
//                                   tokens that HAVE holder data can match
import { topSolanaPools, normalisePool, tokensMulti, applyTokenFigures } from "./coingecko.js";
import { scoreToken } from "./score.js";
import { enrichTop } from "./enrich.js";
import { toDisplay } from "./feed.js";
import { tr } from "./i18n.js";

// Majors, stables and wrapped majors are not memes — the same exclusion
// list the alerts scan uses (src/alerts.js), so Ask searches the same
// ecosystem the rest of the product reasons about.
const NOT_MEMES = new Set([
  "SOL", "WSOL", "USDC", "USDT", "PYUSD", "DAI", "USDH", "USDS", "USD1",
  "ETH", "WETH", "BTC", "WBTC", "CBBTC", "MSOL", "JITOSOL", "STSOL", "BSOL", "ZEC",
]);

const money = (n) => n == null || !isFinite(n) ? "$0" : n >= 1e6 ? "$" + (n / 1e6).toFixed(2) + "M" : n >= 1e3 ? "$" + (n / 1e3).toFixed(1) + "K" : "$" + n.toFixed(0);
const signedPct = (n) => (n >= 0 ? "+" : "") + (n ?? 0).toFixed(1) + "%";
const bySafest = (a, b) => (b.score - a.score) || ((b.liquidityUsd ?? 0) - (a.liquidityUsd ?? 0));

// ---- Ecosystem scan set -------------------------------------------------
// The candidate pool for Ask: CoinGecko's top Solana pools, pages 1 to 8
// (about 160 pools), deduped to one entry per token (GeckoTerminal's
// own top pool for the token when it is among the scanned pools, else
// its deepest scanned pool), majors and stables removed, every token's
// name and picture batch filled, headline price / FDV aligned to
// CoinGecko's token-level figures like every other surface. The set is
// language neutral (scoring happens per request, in the caller's
// language) and is cached in module memory for 60 seconds — the same
// freshness budget as the rest of the platform — so a burst of asks
// costs one scan, not one scan per question.
let scanList = null;
let scanAt = 0;
let scanBuilding = null;

async function buildScanSet() {
  const pages = await Promise.all(
    [1, 2, 3, 4, 5, 6, 7, 8].map((p) => topSolanaPools(p).catch(() => []))
  );
  const candidates = new Map(); // tokenAddress -> pools seen for it
  for (const p of pages.flat()) {
    const t = normalisePool(p);
    if (!t.poolAddress || !t.tokenAddress) continue;
    if (NOT_MEMES.has((t.tokenSymbol ?? "").toUpperCase())) continue;
    if (!candidates.has(t.tokenAddress)) candidates.set(t.tokenAddress, []);
    candidates.get(t.tokenAddress).push(t);
  }
  // Batch token data (name, picture, token-level figures, and
  // GeckoTerminal's designated top pool) for every candidate token.
  const addresses = [...candidates.keys()];
  const chunks = [];
  for (let i = 0; i < addresses.length; i += 30) chunks.push(addresses.slice(i, i + 30));
  const medias = await Promise.all(chunks.map((c) => tokensMulti(c)));
  const meta = new Map();
  for (const media of medias) for (const [k, v] of media) meta.set(k, v);
  const list = [];
  for (const [addr, pools] of candidates) {
    const m = meta.get(addr);
    // The token's main pool is GeckoTerminal's top pool when the scan
    // saw it; the deepest scanned pool is the fallback (the old rule,
    // kept for tokens whose top pool trades outside the top pages).
    const chosen = (m?.topPoolAddress && pools.find((t) => t.poolAddress === m.topPoolAddress))
      || pools.reduce((a, b) => (b.liquidityUsd > a.liquidityUsd ? b : a));
    applyTokenFigures(chosen, m);
    if (m) {
      if (!chosen.imageUrl) chosen.imageUrl = m.imageUrl;
      if (!chosen.tokenName) chosen.tokenName = m.name;
    }
    list.push(chosen);
  }
  return list;
}

async function ecosystemScan() {
  if (scanList && Date.now() - scanAt < 60_000) return scanList;
  if (!scanBuilding) {
    scanBuilding = buildScanSet()
      .then((list) => { scanList = list; scanAt = Date.now(); scanBuilding = null; return list; })
      .catch(() => { scanBuilding = null; return scanList ?? []; });
  }
  return scanBuilding;
}

function amountValue(num, suffix) {
  const v = parseFloat(String(num).replace(/,/g, ""));
  if (!isFinite(v)) return null;
  if (suffix === "k") return v * 1e3;
  if (suffix === "m") return v * 1e6;
  return v;
}

export function parseAskQuery(query) {
  const q = " " + String(query ?? "").toLowerCase() + " ";
  const c = {};
  const floor = (key, v) => { if (v != null && (c[key] == null || v > c[key])) c[key] = v; };
  const cap = (key, v) => { if (v != null && (c[key] == null || v < c[key])) c[key] = v; };

  // Numeric mentions: classify each by the words around it.
  let explicitLiq = false;
  const mentionRe = /\$?\s*(\d[\d,]*(?:\.\d+)?)\s*([km])?\b/g;
  let m;
  while ((m = mentionRe.exec(q)) !== null) {
    const value = amountValue(m[1], m[2]);
    if (value == null) continue;
    const before = q.slice(Math.max(0, m.index - 22), m.index);
    const after = q.slice(m.index + m[0].length, m.index + m[0].length + 14);
    const moneyLike = m[0].includes("$") || !!m[2] || value >= 10000;
    const isCap = /\b(under|below|less|max|maximum|smaller)\b/.test(before);
    const isFloor = /\b(over|above|at least|more|min|minimum|greater)\b/.test(before) || before.includes(">");
    if (/liquid/.test(after) || /\bliquid/.test(before)) {
      if (isFloor || !isCap) { floor("liqMin", value); explicitLiq = true; }
      continue;
    }
    if (/\bscore\b/.test(before)) { floor("scoreMin", Math.round(value)); continue; }
    if (isCap && moneyLike) { cap("fdvMax", value); continue; }
    if (isFloor && moneyLike) { floor("fdvMin", value); continue; }
    if (isFloor && !moneyLike && value <= 100) { floor("scoreMin", Math.round(value)); continue; }
    // A bare amount with a size word nearby reads as an FDV cap.
    if (moneyLike && /\b(fdv|cap|size|worth)\b/.test(before + after)) cap("fdvMax", value);
  }

  // Keyword criteria.
  if (/\bsafe\b/.test(q)) floor("scoreMin", 70);
  if (/\b(small|micro)\s?cap\b/.test(q)) cap("fdvMax", 1_000_000);
  // A bare liquidity mention means "properly liquid", a $100K floor,
  // unless an explicit amount was already parsed above.
  if (!explicitLiq && /\bliquid/.test(q)) floor("liqMin", 100_000);
  if (/\bhigh volume\b/.test(q)) c.volHigh = true;
  if (/\brising volume\b/.test(q)) c.volRising = true;
  if (/\bnot a pump\b/.test(q) || /\bno pumps?\b/.test(q) || /\bsteady\b/.test(q)) c.steady = true;
  if (/\bfresh\b/.test(q) || /\bnew\b/.test(q)) c.fresh = true;
  if (/\bestablished\b/.test(q) || /\bolder\b/.test(q)) c.established = true;
  if (/\btwo[\s-]?sided\b/.test(q) || /\breal trading\b/.test(q)) c.twoSided = true;
  if (/\bwell distributed\b/.test(q) || /\bno whales\b/.test(q) || /\bdistributed\b/.test(q)) c.distributed = true;
  return c;
}

function buySellRatio(t) {
  const b = t.buys24 ?? 0, s = t.sells24 ?? 0;
  return s > 0 ? b / s : (b > 0 ? Infinity : 0);
}

function ageMs(t) {
  return t.createdAt ? Date.now() - new Date(t.createdAt).getTime() : null;
}

// Each checker returns a match reason string, or null when the token
// fails that criterion. Order here is the canonical understood order.
const CHECKS = [
  ["scoreMin", (t, v, lang) => t.score >= v ? tr(lang, "ask_m_score", { score: t.score, min: v }) : null,
    (v, lang) => tr(lang, "ask_u_score", { min: v })],
  ["fdvMax", (t, v, lang) => t.fdvUsd != null && t.fdvUsd <= v ? tr(lang, "ask_m_fdv_under", { amt: money(t.fdvUsd), cap: money(v) }) : null,
    (v, lang) => tr(lang, "ask_u_fdv_under", { amt: money(v) })],
  ["fdvMin", (t, v, lang) => t.fdvUsd != null && t.fdvUsd >= v ? tr(lang, "ask_m_fdv_over", { amt: money(t.fdvUsd), floor: money(v) }) : null,
    (v, lang) => tr(lang, "ask_u_fdv_over", { amt: money(v) })],
  ["liqMin", (t, v, lang) => t.liquidityUsd >= v ? tr(lang, "ask_m_liq", { amt: money(t.liquidityUsd), min: money(v) }) : null,
    (v, lang) => tr(lang, "ask_u_liq", { amt: money(v) })],
  ["volHigh", (t, v, lang) => t.volume24 >= 500_000 ? tr(lang, "ask_m_vol_high", { amt: money(t.volume24) }) : null,
    (v, lang) => tr(lang, "ask_u_vol_high")],
  ["volRising", (t, v, lang) => {
    const turn = t.liquidityUsd > 0 ? t.volume24 / t.liquidityUsd : 0;
    return turn >= 3 ? tr(lang, "ask_m_vol_rising", { x: turn.toFixed(1) }) : null;
  }, (v, lang) => tr(lang, "ask_u_vol_rising")],
  ["steady", (t, v, lang) => (t.change24 ?? 0) <= 300 && (t.change1h ?? 0) <= 50 ? tr(lang, "ask_m_steady", { chg: signedPct(t.change24) }) : null,
    (v, lang) => tr(lang, "ask_u_steady")],
  ["fresh", (t, v, lang) => {
    const a = ageMs(t);
    return a != null && a < 8.64e7 ? tr(lang, "ask_m_fresh", { h: (a / 3.6e6).toFixed(1) }) : null;
  }, (v, lang) => tr(lang, "ask_u_fresh")],
  ["established", (t, v, lang) => {
    const a = ageMs(t);
    return a != null && a > 7 * 8.64e7 ? tr(lang, "ask_m_established", { d: (a / 8.64e7).toFixed(0) }) : null;
  }, (v, lang) => tr(lang, "ask_u_established")],
  ["twoSided", (t, v, lang) => {
    const r = buySellRatio(t);
    return r >= 0.8 && r <= 1.6 ? tr(lang, "ask_m_two_sided", { ratio: r.toFixed(2) }) : null;
  }, (v, lang) => tr(lang, "ask_u_two_sided")],
  ["distributed", (t, v, lang) => t.top10HolderPct != null && t.top10HolderPct <= 40 ? tr(lang, "ask_m_distributed", { pct: t.top10HolderPct.toFixed(0) }) : null,
    (v, lang) => tr(lang, "ask_u_distributed")],
];

// The checkers read the flat display fields (volume24, change24, ...).
// Scan candidates are raw normalised pools with nested volume/change
// objects, so give the checkers a flat view while the original token
// object is what gets enriched, displayed and returned.
const checkView = (t) => t.volume24 != null ? t : {
  ...t,
  volume24: t.volume?.h24 ?? 0,
  change24: t.change?.h24 ?? 0,
  change1h: t.change?.h1 ?? 0,
};

function filterMatches(list, active, criteria, lang) {
  const out = [];
  for (const t of list) {
    const view = checkView(t);
    const reasons = [];
    let ok = true;
    for (const [key, check] of active) {
      const r = check(view, criteria[key], lang);
      if (r == null) { ok = false; break; }
      reasons.push(r);
    }
    if (ok) out.push({ ...t, matchReasons: reasons });
  }
  return out;
}

// ---- Smart fallback (0 or 1 exact matches) ------------------------------
// When almost nothing matches, the answer explains why and offers the
// closest real tokens plus one-tap relaxations, all computed from the
// same scanned set. The payload is structured (criterion key, actual,
// target, delta) so the UI localises it; figures are the tokens' own,
// never invented. Exact matches are excluded from "closest".
function missFor(key, view, v) {
  const rel = (x) => Math.min(2, Math.max(0, x));
  switch (key) {
    case "scoreMin": return { actual: view.score, target: v, delta: v - view.score, shortfall: rel((v - view.score) / v) };
    case "fdvMax": return { actual: view.fdvUsd ?? null, target: v, delta: view.fdvUsd != null ? view.fdvUsd - v : null, shortfall: view.fdvUsd != null ? rel((view.fdvUsd - v) / v) : 2 };
    case "fdvMin": return { actual: view.fdvUsd ?? null, target: v, delta: view.fdvUsd != null ? v - view.fdvUsd : null, shortfall: view.fdvUsd != null ? rel((v - view.fdvUsd) / v) : 2 };
    case "liqMin": return { actual: view.liquidityUsd ?? 0, target: v, delta: v - (view.liquidityUsd ?? 0), shortfall: rel((v - (view.liquidityUsd ?? 0)) / v) };
    case "volHigh": return { actual: view.volume24 ?? 0, target: 500_000, delta: 500_000 - (view.volume24 ?? 0), shortfall: rel((500_000 - (view.volume24 ?? 0)) / 500_000) };
    case "volRising": {
      const turn = view.liquidityUsd > 0 ? (view.volume24 ?? 0) / view.liquidityUsd : 0;
      return { actual: +turn.toFixed(2), target: 3, delta: +(3 - turn).toFixed(2), shortfall: rel((3 - turn) / 3) };
    }
    case "steady": return { actual: view.change24 ?? 0, target: 300, delta: Math.max((view.change24 ?? 0) - 300, (view.change1h ?? 0) - 50), shortfall: rel(Math.max(((view.change24 ?? 0) - 300) / 300, ((view.change1h ?? 0) - 50) / 50)) };
    case "fresh": {
      const a = ageMs(view);
      return { actual: a != null ? +(a / 3.6e6).toFixed(1) : null, target: 24, delta: a != null ? +((a / 3.6e6) - 24).toFixed(1) : null, shortfall: a != null ? rel((a / 8.64e7) - 1) : 2 };
    }
    case "established": {
      const a = ageMs(view);
      return { actual: a != null ? +(a / 8.64e7).toFixed(1) : null, target: 7, delta: a != null ? +(7 - a / 8.64e7).toFixed(1) : null, shortfall: a != null ? rel(1 - a / (7 * 8.64e7)) : 2 };
    }
    case "twoSided": {
      const r = buySellRatio(view);
      const dist = r < 0.8 ? 0.8 - r : r - 1.6;
      return { actual: isFinite(r) ? +r.toFixed(2) : null, target: r < 0.8 ? 0.8 : 1.6, delta: +dist.toFixed(2), shortfall: rel(dist) };
    }
    case "distributed": return { actual: view.top10HolderPct ?? null, target: 40, delta: view.top10HolderPct != null ? +(view.top10HolderPct - 40).toFixed(1) : null, shortfall: view.top10HolderPct != null ? rel((view.top10HolderPct - 40) / 40) : 1 };
    default: return { actual: null, target: v ?? null, delta: null, shortfall: 1 };
  }
}

const amountPhrase = (n) => n >= 1e6 ? "$" + +(n / 1e6).toFixed(2) + "M" : n >= 1e3 ? "$" + +(n / 1e3).toFixed(2) + "K" : "$" + Math.round(n);

// Canonical English query for a criteria set, phrased in the order the
// parser reads reliably (size caps before score, score before the
// liquidity amount — other orders mis-parse).
function criteriaQuery(c) {
  const parts = [];
  if (c.fdvMin != null) parts.push("over " + amountPhrase(c.fdvMin));
  if (c.fdvMax != null) parts.push("under " + amountPhrase(c.fdvMax));
  if (c.scoreMin != null) parts.push(c.scoreMin === 70 ? "safe" : "score over " + c.scoreMin);
  if (c.liqMin != null) parts.push("at least " + amountPhrase(c.liqMin) + " liquidity");
  if (c.volHigh) parts.push("high volume");
  if (c.volRising) parts.push("rising volume");
  if (c.steady) parts.push("steady");
  if (c.fresh) parts.push("fresh");
  if (c.established) parts.push("established");
  if (c.twoSided) parts.push("two sided");
  if (c.distributed) parts.push("no whales");
  return parts.join(", ");
}

function buildFallback(scored, active, criteria, lang, exact, display) {
  const exactKeys = new Set(exact.map((t) => t.tokenAddress || t.poolAddress));
  const ranked = [];
  for (const t of scored) {
    if (exactKeys.has(t.tokenAddress || t.poolAddress)) continue;
    const view = checkView(t);
    const passes = [], misses = [];
    for (const [key, check, label] of active) {
      const r = check(view, criteria[key], lang);
      if (r != null) passes.push(r);
      else misses.push({ key, label: label(criteria[key], lang), ...missFor(key, view, criteria[key]) });
    }
    if (!misses.length) continue; // exact match the enrichment step dropped; not "closest"
    ranked.push({ t, passes, misses, shortfall: misses.reduce((s, m) => s + m.shortfall, 0) });
  }
  ranked.sort((a, b) => (a.misses.length - b.misses.length) || (a.shortfall - b.shortfall) || bySafest(a.t, b.t));
  const closest = ranked.slice(0, 3).map(({ t, passes, misses }) => ({
    ...(display ? toDisplay(t, lang) : t),
    matchReasons: passes,
    misses: misses.map(({ shortfall, ...m }) => m),
  }));

  // One-tap relaxations: loosen or drop one criterion at a time, counted
  // against the same scanned set. Only options that actually broaden
  // the result beyond the exact count are offered.
  const variants = [];
  const addVariant = (kind, next, params) => {
    if (!Object.keys(next).length) return;
    const nextActive = CHECKS.filter(([key]) => next[key] != null && next[key] !== false);
    const count = filterMatches(scored, nextActive, next, lang).length;
    if (count > exact.length) variants.push({ kind, ...params, query: criteriaQuery(next), count });
  };
  if (criteria.scoreMin != null && criteria.scoreMin > 50) {
    const lowered = Math.max(50, criteria.scoreMin - 10);
    addVariant("scoreLower", { ...criteria, scoreMin: lowered }, { from: criteria.scoreMin, to: lowered });
  }
  if (criteria.fdvMax != null) {
    addVariant("capRaise", { ...criteria, fdvMax: criteria.fdvMax * 10 }, { from: criteria.fdvMax, to: criteria.fdvMax * 10 });
    const { fdvMax, ...rest } = criteria;
    addVariant("capDrop", rest, { from: criteria.fdvMax });
  }
  if (criteria.fdvMin != null) {
    addVariant("floorLower", { ...criteria, fdvMin: criteria.fdvMin / 2 }, { from: criteria.fdvMin, to: criteria.fdvMin / 2 });
  }
  if (criteria.liqMin != null) {
    addVariant("liqLower", { ...criteria, liqMin: criteria.liqMin / 2 }, { from: criteria.liqMin, to: criteria.liqMin / 2 });
  }
  for (const key of ["volHigh", "volRising", "steady", "fresh", "established", "twoSided", "distributed", "scoreMin", "liqMin", "fdvMin"]) {
    if (criteria[key] == null) continue;
    const { [key]: _dropped, ...rest } = criteria;
    const labelFn = CHECKS.find(([k]) => k === key)?.[2];
    addVariant("drop", rest, { key, label: labelFn ? labelFn(criteria[key], lang) : key });
  }
  const relaxations = variants.slice(0, 4);

  // Plain-language why, as structured facts for the UI to localise.
  let explanation = { kind: "generic", scanned: scored.length, exact: exact.length };
  if (criteria.scoreMin != null && criteria.fdvMax != null) {
    const underCap = scored.filter((t) => t.fdvUsd != null && t.fdvUsd <= criteria.fdvMax).sort(bySafest);
    if (underCap.length && underCap[0].score < criteria.scoreMin) {
      explanation = {
        kind: "scoreUnderCap", cap: criteria.fdvMax, minScore: criteria.scoreMin,
        bestScore: underCap[0].score, bestSymbol: underCap[0].tokenSymbol ?? underCap[0].symbol ?? null,
        exact: exact.length,
      };
    }
  } else if (criteria.scoreMin != null && scored.length) {
    const best = [...scored].sort(bySafest)[0];
    if (best.score < criteria.scoreMin) explanation = {
      kind: "scoreOnly", minScore: criteria.scoreMin,
      bestScore: best.score, bestSymbol: best.tokenSymbol ?? best.symbol ?? null,
      exact: exact.length,
    };
  }
  return { explanation, closest, relaxations };
}

export async function askTokens(query, lang = "en", tokens = null) {
  const criteria = parseAskQuery(query);
  const active = CHECKS.filter(([key]) => criteria[key] != null && criteria[key] !== false);
  const understood = active.map(([key, , label]) => label(criteria[key], lang));

  // Caller supplied list (tests, legacy callers): filter it as given,
  // no scan, no enrichment — the tokens are already display shaped.
  if (tokens != null) {
    const matched = active.length ? filterMatches(tokens, active, criteria, lang) : [];
    matched.sort(bySafest);
    return {
      query: String(query ?? ""), understood,
      matches: matched.slice(0, 100), totalMatches: matched.length,
      scanned: tokens.length, noCriteria: active.length === 0,
      fallback: active.length && matched.length <= 1
        ? buildFallback(tokens, active, criteria, lang, matched, false) : null,
    };
  }

  const candidates = await ecosystemScan();
  const noCriteriaResult = {
      query: String(query ?? ""), understood, matches: [], totalMatches: 0,
      scanned: candidates.length, noCriteria: true, fallback: null,
    };
  if (!active.length) return noCriteriaResult;

  // Score the whole ecosystem in the caller's language, safest first.
  let scored = candidates.map((t) => ({ ...t, ...scoreToken(t, lang) }));
  scored.sort(bySafest);

  // Holder data is the expensive part, so it is fetched in exactly one
  // of two places: when the question asks about distribution, the top
  // 30 candidates by score are enriched BEFORE filtering (only tokens
  // with holder data can pass that check); otherwise the top 10 final
  // matches are enriched after filtering, so their cards carry the
  // holder line where it is cheap to get.
  const wantsDistributed = criteria.distributed != null;
  if (wantsDistributed) {
    scored = await enrichTop(scored, 30, { preserveOrder: true, lang });
  }

  let matched = filterMatches(scored, active, criteria, lang);
  // Fallback facts must use final (post-enrichment) scores, or the
  // explanation can contradict itself: a token enriched below the bar
  // drops out of matches, and its pre-enrichment score must not be
  // quoted as "the safest under the cap".
  let scoredFinal = scored;
  if (!wantsDistributed && matched.length) {
    matched.sort(bySafest);
    const head = await enrichTop(matched.slice(0, 10), 10, { preserveOrder: true, lang });
    const enrichedByAddr = new Map(head.map((t) => [t.tokenAddress || t.poolAddress, t]));
    scoredFinal = scored.map((t) => enrichedByAddr.get(t.tokenAddress || t.poolAddress) ?? t);
    // Enrichment can lower a score (holder concentration feeds back as
    // an adjustment), so the enriched few are checked again with their
    // final scores: a token the holder data exposed as risky drops out
    // instead of being shown breaking its own match reasons, and the
    // survivors' reasons are regenerated against the adjusted score.
    matched = [...filterMatches(head, active, criteria, lang), ...matched.slice(10)];
  }
  matched.sort(bySafest);
  const totalMatches = matched.length;
  const fallback = totalMatches <= 1
    ? buildFallback(scoredFinal, active, criteria, lang, matched, true) : null;
  matched = matched.slice(0, 100);

  return {
    query: String(query ?? ""), understood,
    matches: matched.map((t) => ({ ...toDisplay(t, lang), matchReasons: t.matchReasons })),
    totalMatches,
    scanned: candidates.length, noCriteria: false, fallback,
  };
}
