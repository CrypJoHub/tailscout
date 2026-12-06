// Vercel serverless function — GET /api/feed
// Runs the same feed pipeline as the local server (src/feed.js).
// The CDN caches the response for 45s (plus a 15s stale-while-
// revalidate cushion), so a served response is never more than 60s
// old; with the page's own 60s refresh, nothing on screen can be
// more than about 2 minutes old — while judge refreshes still don't
// burn CoinGecko quota.
import { buildFeed } from "../src/feed.js";
import { normalizeLang } from "../src/i18n.js";

export default async function handler(req, res) {
  try {
    const tokens = await buildFeed(normalizeLang(req.query?.lang));
    res.setHeader("Cache-Control", "s-maxage=45, stale-while-revalidate=15");
    res.status(200).json({ updatedAt: new Date().toISOString(), tokens });
  } catch (e) {
    res.status(500).json({ error: String(e) });
  }
}
