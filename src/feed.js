// Shared feed pipeline — used by the local server (src/server.js) and the
// Vercel serverless function (api/feed.js). Builds the scored, enriched,
// explained token feed in the exact shape the UI consumes.
import { trendingSolanaPools, newSolanaPools, normalisePool } from "./coingecko.js";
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

export async function buildFeed() {
  const [trending, fresh] = await Promise.all([trendingSolanaPools(), newSolanaPools()]);
  const seen = new Set();
  const scored = [];
  for (const p of [...trending, ...fresh]) {
    const t = normalisePool(p);
    if (!t.poolAddress || seen.has(t.poolAddress) || t.liquidityUsd < 10_000) continue;
    seen.add(t.poolAddress);
    scored.push({ ...t, ...scoreToken(t) });
  }
  scored.sort((a, b) => b.score - a.score);
  const enriched = await enrichTop(scored, 10);
  return enriched.slice(0, 30).map(toDisplay);
}
