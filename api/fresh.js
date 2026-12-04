// Vercel serverless twin of the local server's /api/fresh route.
// Fresh launches: the newest Solana pools, scored, newest first.
import { buildFresh } from "../src/fresh.js";
import { normalizeLang } from "../src/i18n.js";

export default async function handler(req, res) {
  try {
    const tokens = await buildFresh(normalizeLang(req.query?.lang));
    res.setHeader("Cache-Control", "s-maxage=60, stale-while-revalidate=120");
    res.status(200).json({ updatedAt: new Date().toISOString(), tokens });
  } catch (e) {
    res.status(500).json({ error: e.message ?? String(e) });
  }
}
