// Vercel serverless function — GET /api/feed
// Runs the same feed pipeline as the local server (src/feed.js).
// The CDN caches the response for 60s (stale-while-revalidate beyond that),
// so judge refreshes don't burn CoinGecko quota.
import { buildFeed } from "../src/feed.js";
import { normalizeLang } from "../src/i18n.js";

export default async function handler(req, res) {
  try {
    const tokens = await buildFeed(normalizeLang(req.query?.lang));
    res.setHeader("Cache-Control", "s-maxage=60, stale-while-revalidate=120");
    res.status(200).json({ updatedAt: new Date().toISOString(), tokens });
  } catch (e) {
    res.status(500).json({ error: String(e) });
  }
}
