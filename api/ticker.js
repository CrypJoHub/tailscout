// Vercel serverless twin of the local server's /api/ticker route.
// Trending ticker: top 50 trending Solana tokens for the scrolling belt.
// Its own 5-minute cache, independent of the feed's cycle.
import { buildTicker } from "../src/ticker.js";

export default async function handler(req, res) {
  try {
    const tokens = await buildTicker();
    res.setHeader("Cache-Control", "s-maxage=300, stale-while-revalidate=300");
    res.status(200).json({ updatedAt: new Date().toISOString(), tokens });
  } catch (e) {
    res.status(500).json({ error: e.message ?? String(e) });
  }
}
