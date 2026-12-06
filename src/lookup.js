// Contract-address lookup — the search bar's backend.
// Given a Solana token mint address, find its deepest pool, score it,
// enrich it (identity + holder concentration) and explain it, in exactly
// the display shape the feed uses, so the UI renders it identically.
//
// Accuracy rule (Sethman's fix, 2026-12-04): a report must describe the
// token that was searched, never a different one. Tokens that trade only
// as a pool's QUOTE side (USDC, USDT, wrapped SOL, many alts) have no
// pool where they are the base token in the first pages — the old code
// fell back to the deepest pool and reported that pool's BASE token
// (searching USDC returned a GRAM report). Those tokens are now reported
// from their own CoinGecko token-level data instead, and a token
// GeckoTerminal does not know at all returns a clean not-found.
import { tokenPools, tokenMeta, normalisePool, tokensMulti, coinMetadata, applyTokenFigures } from "./coingecko.js";
import { scoreToken } from "./score.js";
import { enrichToken } from "./enrich.js";
import { attachClusters, getClusterState, startClusterAnalysis } from "./clusters.js";
import { toDisplay } from "./feed.js";
import { tr } from "./i18n.js";

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function isValidAddress(a) {
  return typeof a === "string" && BASE58.test(a.trim());
}

export async function lookupToken(address, lang = "en") {
  const addr = address.trim();
  if (!isValidAddress(addr)) {
    const err = new Error(tr(lang, "err_bad"));
    err.code = "BAD_ADDRESS";
    throw err;
  }
  // Three pages of pools: quote-heavy tokens (majors, stables, alts) can
  // have their own base pools beyond page 1, and page 1 alone is also
  // where the false reports came from. A failed page is just an empty
  // page — existence is decided by the token-level check below. The
  // token-level data is fetched alongside: it carries CoinGecko's
  // aggregated price and FDV for the token (the coingecko.com figures).
  const [pages, meta] = await Promise.all([
    Promise.all([1, 2, 3].map((p) => tokenPools(addr, p).catch(() => []))),
    tokenMeta(addr),
  ]);
  // Pools stay in GeckoTerminal's own ranked order (pages in order,
  // no re-sorting): the head of the token's pool list is the pool
  // GeckoTerminal itself designates as the token's top pool — the same
  // pool its top_pools relationship names, verified identical on every
  // sampled token. That ranking is also what keeps spoof pools out: a
  // pool advertising billions in fake reserves does NOT become
  // GeckoTerminal's top pool, whereas sorting by reserve here would
  // crown exactly that pool (the original dead-pool bug), and sorting
  // by 24h volume crowned a different pool than the main pool
  // GeckoTerminal shows (JUP: the volume-first pool held $400K against
  // the main pool's $1.35M, so the card's "liquidity in its main pool"
  // and the pool age were both wrong for the token's real market).
  const normalised = pages.flat().map(normalisePool).filter((t) => t.poolAddress);
  const basePools = normalised.filter((t) => t.tokenAddress === addr);
  if (basePools.length) {
    // The token's main pool is GeckoTerminal's top pool: prefer the
    // pool its token record names, else the highest-ranked base pool
    // in GeckoTerminal's own list order.
    const best = (meta?.topPoolAddress && basePools.find((t) => t.poolAddress === meta.topPoolAddress)) || basePools[0];
    // Price and FDV come from CoinGecko's token-level aggregation (the
    // same figures coingecko.com shows), not one pool's possibly stale
    // quote. Pool data still drives liquidity, volume, flow and age.
    applyTokenFigures(best, meta);
    const scored = { ...best, ...scoreToken(best, lang) };
    const enriched = attachClusters(await enrichToken(scored, lang), lang);
    if (!enriched.imageUrl) {
      const media = await tokensMulti([addr]);
      const m = media.get(addr);
      if (m) { enriched.imageUrl = m.imageUrl; if (!enriched.tokenName) enriched.tokenName = m.name; }
    }
    return toDisplay(enriched, lang);
  }
  // No pool trades this token as the base. Build the report from the
  // token's own CoinGecko data — accurate for memes and alts alike.
  if (!meta) {
    const err = new Error(tr(lang, "err_notfound"));
    err.code = "NOT_FOUND";
    throw err;
  }
  const deepest = normalised.length ? [...normalised].sort((a, b) => b.liquidityUsd - a.liquidityUsd)[0] : null;
  // Pool choice for a quote-side token: GeckoTerminal's own top pool for
  // the token, never the deepest-by-reserve pool — spoof pools advertise
  // billions in fake reserves (a "MONERO / USDC" pool claims $8B) and
  // would poison both the link and the liquidity figure. Liquidity is
  // the token's own total reserve across its pools for the same reason.
  const poolAddress = meta.topPoolAddress ?? deepest?.poolAddress ?? null;
  // The token's own 24h change cannot come from a pool (a pool's change
  // describes its BASE token, and this token is never the base). Take
  // CoinGecko's coin-level figure when the token is listed there; when
  // it is not, leave the change unknown — null renders as "—" — rather
  // than printing a flat 0% the token never had.
  let change24 = null;
  if (meta.coingeckoCoinId) {
    try {
      const coin = await coinMetadata(meta.coingeckoCoinId);
      const c = coin?.market_data?.price_change_percentage_24h;
      if (typeof c === "number" && isFinite(c)) change24 = c;
    } catch { /* unknown stays unknown */ }
  }
  const t = {
    tokenAddress: addr,
    poolAddress,
    name: deepest && deepest.poolAddress === poolAddress ? deepest.name : (meta.symbol ?? "?"),
    tokenSymbol: meta.symbol ?? "?",
    createdAt: null, // the token's own age is not claimed from a pool's
    priceUsd: meta.priceUsd,
    fdvUsd: meta.fdvUsd,
    marketCapUsd: meta.marketCapUsd,
    liquidityUsd: meta.reserveUsd ?? deepest?.liquidityUsd ?? 0,
    volume: { m5: 0, m30: 0, h1: 0, h6: 0, h24: meta.volumeH24 },
    txns: { m30: 0, h1: 0 },
    change: { m5: 0, m30: 0, h1: 0, h6: 0, h24: change24 },
    buys24: 0,
    sells24: 0,
    buySellRatio: null, // pool flow describes the base token, not this one
    quoteOnly: true, // the UI hides the pool chart for these (it would chart the base token)
  };
  const scored = { ...t, ...scoreToken(t, lang) };
  const enriched = attachClusters(await enrichToken(scored, lang), lang);
  if (!enriched.imageUrl && meta.imageUrl) enriched.imageUrl = meta.imageUrl;
  if (!enriched.tokenName && meta.name) enriched.tokenName = meta.name;
  return toDisplay(enriched, lang);
}

// Poll behind the detail view's "Checking holder clusters…" line. The
// lookup above no longer waits for the on-chain cluster analysis: it
// starts it in the background and marks the token pending. When the
// analysis has completed, this returns the full display payload rebuilt
// through the normal lookup path — with the cache warm, lookupToken
// attaches the cluster flag / line / score adjustment itself, so the
// polled result is identical to a fresh warm /api/token. While the
// analysis is still running (or had never been started — start it),
// returns { done: false }.
export async function clusterPoll(address, lang = "en") {
  const addr = (address ?? "").trim();
  if (!isValidAddress(addr)) {
    const err = new Error(tr(lang, "err_bad"));
    err.code = "BAD_ADDRESS";
    throw err;
  }
  const state = getClusterState(addr);
  if (state.status === "done") {
    const token = await lookupToken(addr, lang);
    return { done: true, token };
  }
  if (state.status === "none") startClusterAnalysis(addr);
  return { done: false };
}
