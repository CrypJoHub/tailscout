// Vercel serverless twin of the local server's /api/guardian route.
// Guardian mode: rechecks the pools on the caller's watchlist and reports
// each one's current score, liquidity, holder concentration and risks.
import { checkWatched } from "../src/guardian.js";
import { normalizeLang } from "../src/i18n.js";

export default async function handler(req, res) {
  try {
    const pools = String(req.query?.pools ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    const tokens = await checkWatched(pools, normalizeLang(req.query?.lang));
    res.setHeader("Cache-Control", "s-maxage=60, stale-while-revalidate=120");
    res.status(200).json({ updatedAt: new Date().toISOString(), tokens });
  } catch (e) {
    res.status(500).json({ error: e.message ?? String(e) });
  }
}
