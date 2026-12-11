// Shared feed pipeline — used by the local server (src/server.js) and the
// Vercel serverless function (api/feed.js). Builds the scored, enriched,
// explained token feed in the exact shape the UI consumes.
import { trendingSolanaPools, normalisePool, tokensMulti, applyTokenFigures } from "./coingecko.js";
import { scoreToken } from "./score.js";
import { explainToken, verdict } from "./explain.js";
import { enrichTop } from "./enrich.js";
import { applyCachedClusters } from "./clusters.js";

// The display shape the UI consumes — shared by the feed and by
// single-token lookup so a searched token renders identically.
export function toDisplay(t, lang = "en") {
  return {
    name: t.name, symbol: t.tokenSymbol, poolAddress: t.poolAddress,
    tokenAddress: t.tokenAddress ?? null,
    tokenName: t.tokenName ?? null, imageUrl: t.imageUrl ?? null,
    top10HolderPct: t.top10HolderPct ?? null,
    priceUsd: t.priceUsd, fdvUsd: t.fdvUsd, liquidityUsd: t.liquidityUsd,
    volume24: t.volume.h24, change24: t.change.h24, change1h: t.change.h1,
    buys24: t.buys24, sells24: t.sells24,
    createdAt: t.createdAt, score: t.score, reasons: t.reasons, flags: t.flags,
    clusters: t.clusterData ?? null, clusterLine: t.clusterLine ?? null,
    clusterPendingLabel: t.clusterPendingLabel ?? null,
    verdict: verdict(t.score, lang), explanation: explainToken(t, lang),
    quoteOnly: t.quoteOnly ?? false,
    poolUrl: t.poolAddress ? `https://www.geckoterminal.com/solana/pools/${t.poolAddress}` : null,
  };
}

// Membership is CoinGecko's, ranking is ours (Sethman's call, 2026-12-04,
// extended to 3 pages 2026-12-05): the feed takes CoinGecko's trending
// Solana tokens exactly as the trending_pools API returns them (one entry
// per token, its highest-ranked pool), up to 75 for three UI pages of 25.
// Page 1 stays exactly the established Top 25: the first 25 collected,
// ranked among themselves by trending heat. Pages 2 and 3 continue with
// the next 50, heat-ranked the same way, so the ranking runs on in the
// same order instead of reshuffling page 1.
export function trendHeat(t) {
  return (t.txns?.m30 ?? 0) * 2 + (t.txns?.h1 ?? 0) + (t.volume?.m30 ?? 0) / 1000;
}

export async function buildFeed(lang = "en") {
  const seenPools = new Set();
  const seenTokens = new Set();
  const collected = [];
  const collect = (pools) => {
    for (const p of pools) {
      if (collected.length >= 75) return;
      const t = normalisePool(p);
      if (!t.poolAddress || seenPools.has(t.poolAddress)) continue;
      seenPools.add(t.poolAddress);
      if (t.tokenAddress) {
        if (seenTokens.has(t.tokenAddress)) continue;
        seenTokens.add(t.tokenAddress);
      }
      collected.push(t);
    }
  };
  // Pages fetched in parallel waves of 4 (was one-by-one: up to 8
  // sequential upstream round-trips before anything else could
  // start). Collection still runs strictly in page order, so
  // membership, dedupe and the Top-25 boundary are unchanged; a
  // failed page in a wave is treated as empty rather than failing
  // the whole feed, matching the ticker's behaviour. Page 1
  // failing with nothing collected still throws (no feed at all is
  // better than an empty one masquerading as real).
  for (let wave = 0; wave < 2 && collected.length < 75; wave++) {
    const pages = [1, 2, 3, 4].map((n) => wave * 4 + n);
    const results = await Promise.all(
      pages.map((page) => trendingSolanaPools(page).then(
        (pools) => ({ pools }), (error) => ({ error })))
    );
    if (wave === 0 && results[0].error && !results.some((r) => r.pools?.length)) {
      throw results[0].error;
    }
    for (const r of results) if (r.pools) collect(r.pools);
  }
  const byHeat = (a, b) => trendHeat(b) - trendHeat(a) || b.volume.h1 - a.volume.h1;
  const ranked = [...collected.slice(0, 25)].sort(byHeat).concat([...collected.slice(25)].sort(byHeat));
  // Every card gets the token's picture + real name (one batch call),
  // and its headline price / FDV / market cap from CoinGecko's
  // token-level aggregation — the same figures contract search uses —
  // so a token shows identical headline numbers in the feed and in its
  // search report (pool-level FDV ran up to ~1.6% off the token-level
  // figure GeckoTerminal headlines). Applied BEFORE scoring so the
  // score's own FDV reason uses the same figure the card prints.
  // Pool data still drives liquidity, volume, flow and age.
  const media = await tokensMulti(ranked.map((t) => t.tokenAddress));
  for (const t of ranked) {
    const m = media.get(t.tokenAddress);
    if (m) {
      applyTokenFigures(t, m);
      if (!t.imageUrl) t.imageUrl = m.imageUrl;
      if (!t.tokenName) t.tokenName = m.name;
    }
  }
  const scored = ranked.map((t) => ({ ...t, ...scoreToken(t, lang) }));
  const enriched = await enrichTop(scored, 10, { preserveOrder: true, lang });
  // Enrichment can leave a top token's name/picture empty when its info
  // call came back thin — refill from the batch data, as before.
  for (const t of enriched) {
    const m = media.get(t.tokenAddress);
    if (m) {
      if (!t.imageUrl) t.imageUrl = m.imageUrl;
      if (!t.tokenName) t.tokenName = m.name;
    }
  }
  // Wallet-cluster flags ride along only when a single-token lookup has
  // already run (and cached) the on-chain analysis for that mint — the
  // feed itself never triggers RPC work.
  return enriched.map((t) => toDisplay(applyCachedClusters(t, lang), lang));
}
