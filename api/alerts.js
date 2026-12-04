// Vercel serverless twin of the local server's /api/alerts route.
import { buildAlerts } from "../src/alerts.js";
import { normalizeLang } from "../src/i18n.js";

export default async function handler(req, res) {
  try {
    const alerts = await buildAlerts(normalizeLang(req.query?.lang));
    res.setHeader("Cache-Control", "s-maxage=60, stale-while-revalidate=120");
    res.status(200).json({ alerts, updatedAt: new Date().toISOString() });
  } catch (e) {
    res.status(500).json({ error: e.message ?? String(e) });
  }
}
