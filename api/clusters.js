// Vercel serverless function — GET /api/clusters?address=<solana mint>
// Poll for the background wallet-cluster analysis that /api/token starts
// without blocking: { done:false } while it runs, { done:true, token }
// with the full display payload (cluster flag applied) once it lands.
import { clusterPoll } from "../src/lookup.js";
import { normalizeLang } from "../src/i18n.js";

export default async function handler(req, res) {
  try {
    const out = await clusterPoll(req.query?.address ?? "", normalizeLang(req.query?.lang));
    res.setHeader("Cache-Control", "no-store");
    res.status(200).json(out);
  } catch (e) {
    const code = e.code === "BAD_ADDRESS" ? 400 : 500;
    res.status(code).json({ error: e.message ?? String(e) });
  }
}
