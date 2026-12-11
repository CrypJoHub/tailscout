// Vercel serverless function — GET /api/feed
// Runs the same feed pipeline as the local server (src/feed.js).
// Two cache layers: the CDN (s-maxage=45 + 15s SWR) and an
// in-memory stale-while-revalidate cache in the function instance
// (src/cache.js) — a warm instance serves the last build instantly
// and refreshes in the background instead of making the caller
// (page, or the bot's check-channel) wait out a slow upstream
// build (~35s observed). updatedAt is the build time, so data age
// is always visible; stale figures are the last real
// GeckoTerminal build, never fabricated.
import { buildFeed } from "../src/feed.js";
import { cachedSWR } from "../src/cache.js";
import { normalizeLang } from "../src/i18n.js";

export default async function handler(req, res) {
  try {
    const lang = normalizeLang(req.query?.lang);
    const { value: tokens, at, stale } = await cachedSWR(
      `feed:${lang}`, 45_000, 5 * 60_000, () => buildFeed(lang),
      { validate: (tokens) => tokens.length > 0 });
    res.setHeader("Cache-Control", "s-maxage=45, stale-while-revalidate=60");
    if (stale) res.setHeader("X-TailScout-Stale", "1");
    res.status(200).json({ updatedAt: new Date(at).toISOString(), tokens });
  } catch (e) {
    res.status(500).json({ error: String(e) });
  }
}
