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
import { tokenPools, tokenMeta, normalisePool, tokensMulti } from "./coingecko.js";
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
  const normalised = pages.flat().map(normalisePool).filter((t) => t.poolAddress);
  normalised.sort((a, b) => b.liquidityUsd - a.liquidityUsd);
  const basePools = normalised.filter((t) => t.tokenAddress === addr);
  if (basePools.length) {
    // Rank by 24h volume, never by reserve alone: dead and spoof pools
    // advertise the biggest reserves at stale prices on zero trades (a
    // dead ZEUS pool quoted 129x CoinGecko's price). The most-traded
    // pool is the token's real market.
    basePools.sort((a, b) => (b.volume.h24 - a.volume.h24) || (b.liquidityUsd - a.liquidityUsd));
    const best = basePools[0];
    // Price and FDV come from CoinGecko's token-level aggregation (the
    // same figures coingecko.com shows), not one pool's possibly stale
    // quote. Pool data still drives liquidity, volume, flow and age.
    if (meta) {
      if (meta.priceUsd) best.priceUsd = meta.priceUsd;
      if (meta.fdvUsd != null) best.fdvUsd = meta.fdvUsd;
      if (meta.marketCapUsd != null) best.marketCapUsd = meta.marketCapUsd;
    }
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
  const deepest = normalised[0] ?? null;
  // Pool choice for a quote-side token: GeckoTerminal's own top pool for
  // the token, never the deepest-by-reserve pool — spoof pools advertise
  // billions in fake reserves (a "MONERO / USDC" pool claims $8B) and
  // would poison both the link and the liquidity figure. Liquidity is
  // the token's own total reserve across its pools for the same reason.
  const poolAddress = meta.topPoolAddress ?? deepest?.poolAddress ?? null;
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
    change: { m5: 0, m30: 0, h1: 0, h6: 0, h24: 0 },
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
