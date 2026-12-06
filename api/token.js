// Vercel serverless function — GET /api/token?address=<solana mint>
// Scores and explains a single token by contract address (search bar).
import { lookupToken } from "../src/lookup.js";
import { normalizeLang } from "../src/i18n.js";

export default async function handler(req, res) {
  try {
    const address = req.query?.address ?? "";
    const token = await lookupToken(address, normalizeLang(req.query?.lang));
    res.setHeader("Cache-Control", "s-maxage=20, stale-while-revalidate=10");
    res.status(200).json({ token });
  } catch (e) {
    const code = e.code === "BAD_ADDRESS" ? 400 : e.code === "NOT_FOUND" ? 404 : 500;
    res.status(code).json({ error: e.message ?? String(e) });
  }
}
