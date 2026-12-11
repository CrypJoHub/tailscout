// Vercel serverless twin of the local server's /api/ticker route.
// Trending ticker: every trending Solana token for the scrolling belt.
// Its own 1-minute cache, independent of the feed's cycle.
// In-memory stale-while-revalidate (src/cache.js) under the CDN
// cache: a warm instance answers instantly from the last build and
// refreshes in the background, so the bot's check-channel trending
// fetch no longer waits out a slow upstream build. updatedAt is
// the build time; belt membership is untouched (every trending
// token, pages 1-10, no cap — only freshness mechanics change).
import { buildTicker } from "../src/ticker.js";
import { cachedSWR } from "../src/cache.js";

export default async function handler(req, res) {
  try {
    const { value: tokens, at, stale } = await cachedSWR(
      "ticker", 45_000, 5 * 60_000, () => buildTicker(),
      { validate: (tokens) => tokens.length > 0 });
    res.setHeader("Cache-Control", "s-maxage=45, stale-while-revalidate=60");
    if (stale) res.setHeader("X-TailScout-Stale", "1");
    res.status(200).json({ updatedAt: new Date(at).toISOString(), tokens });
  } catch (e) {
    res.status(500).json({ error: e.message ?? String(e) });
  }
}
