// Shared feed pipeline — used by the local server (src/server.js) and the
// Vercel serverless function (api/feed.js). Builds the scored, enriched,
// explained token feed in the exact shape the UI consumes.
import { trendingSolanaPools, normalisePool, tokensMulti } from "./coingecko.js";
import { scoreToken } from "./score.js";
import { explainToken, verdict } from "./explain.js";
import { enrichTop } from "./enrich.js";

// The display shape the UI consumes — shared by the feed and by
// single-token lookup so a searched token renders identically.
export function toDisplay(t) {
  return {
    name: t.name, symbol: t.tokenSymbol, poolAddress: t.poolAddress,
    tokenAddress: t.tokenAddress ?? null,
    tokenName: t.tokenName ?? null, imageUrl: t.imageUrl ?? null,
    top10HolderPct: t.top10HolderPct ?? null,
    priceUsd: t.priceUsd, fdvUsd: t.fdvUsd, liquidityUsd: t.liquidityUsd,
    volume24: t.volume.h24, change24: t.change.h24, change1h: t.change.h1,
    buys24: t.buys24, sells24: t.sells24,
    createdAt: t.createdAt, score: t.score, reasons: t.reasons, flags: t.flags,
    verdict: verdict(t.score), explanation: explainToken(t),
    poolUrl: `https://www.geckoterminal.com/solana/pools/${t.poolAddress}`,
  };
}

// Majors and stables are not memes — if one of these is the pool's base
// token, it is not a trending-meme candidate.
const NOT_MEMES = new Set([
  "SOL", "WSOL", "USDC", "USDT", "PYUSD", "DAI", "USDH", "USDS", "USD1",
  "ETH", "WETH", "BTC", "WBTC", "CBBTC", "MSOL", "JITOSOL", "STSOL", "BSOL", "ZEC",
]);

// Trending heat over the 30-minute → 2-hour window Sethman specified:
// the last 30 minutes of transactions count double (freshest heat), the
// last hour counts once, and recent volume breaks ties. Ranked most
// trending → least.
export function trendHeat(t) {
  return (t.txns?.m30 ?? 0) * 2 + (t.txns?.h1 ?? 0) + (t.volume?.m30 ?? 0) / 1000;
}

export async function buildFeed() {
  const pages = [await trendingSolanaPools(1), await trendingSolanaPools(2)];
  const seen = new Set();
  const candidates = [];
  const collect = (pools) => {
    for (const p of pools) {
      const t = normalisePool(p);
      if (!t.poolAddress || seen.has(t.poolAddress)) continue;
      seen.add(t.poolAddress);
      if (t.liquidityUsd < 10_000) continue;
      if (NOT_MEMES.has((t.tokenSymbol ?? "").toUpperCase())) continue;
      candidates.push(t);
    }
  };
  pages.forEach(collect);
  if (candidates.length < 25) collect(await trendingSolanaPools(3));
  candidates.sort((a, b) => trendHeat(b) - trendHeat(a) || b.volume.h1 - a.volume.h1);
  // One entry per token — after the heat sort, the first pool seen for a
  // token is its hottest one.
  const seenTokens = new Set();
  const ranked = candidates.filter((t) => {
    if (!t.tokenAddress) return true;
    if (seenTokens.has(t.tokenAddress)) return false;
    seenTokens.add(t.tokenAddress);
    return true;
  });
  const top = ranked.slice(0, 25).map((t) => ({ ...t, ...scoreToken(t) }));
  const enriched = await enrichTop(top, 10, { preserveOrder: true });
  // Every card gets the token's picture + real name (one batch call).
  const media = await tokensMulti(enriched.map((t) => t.tokenAddress));
  for (const t of enriched) {
    const m = media.get(t.tokenAddress);
    if (m) {
      if (!t.imageUrl) t.imageUrl = m.imageUrl;
      if (!t.tokenName) t.tokenName = m.name;
    }
  }
  return enriched.map(toDisplay);
}
