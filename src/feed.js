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

// The feed mirrors CoinGecko's own trending list exactly: the
// trending_pools API returns Solana pools in CoinGecko's trending order,
// and the feed keeps that order untouched — no re-ranking, no liquidity
// floor, no symbol filtering. The only adjustment is one entry per token:
// when a token has several trending pools, its highest-ranked pool (the
// first one CoinGecko returns) is the one shown.
export async function buildFeed() {
  const pages = [await trendingSolanaPools(1), await trendingSolanaPools(2)];
  const seen = new Set();
  const candidates = [];
  const collect = (pools) => {
    for (const p of pools) {
      const t = normalisePool(p);
      if (!t.poolAddress || seen.has(t.poolAddress)) continue;
      seen.add(t.poolAddress);
      candidates.push(t);
    }
  };
  pages.forEach(collect);
  const seenTokens = new Set();
  const ranked = candidates.filter((t) => {
    if (!t.tokenAddress) return true;
    if (seenTokens.has(t.tokenAddress)) return false;
    seenTokens.add(t.tokenAddress);
    return true;
  });
  if (ranked.length < 25) {
    collect(await trendingSolanaPools(3));
    for (const t of candidates) {
      if (ranked.length >= 25) break;
      if (!t.tokenAddress) { ranked.push(t); continue; }
      if (seenTokens.has(t.tokenAddress)) continue;
      seenTokens.add(t.tokenAddress);
      ranked.push(t);
    }
  }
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
