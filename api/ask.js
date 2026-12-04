// Vercel serverless twin of the local server's /api/ask route.
// Ask TailScout: plain language scouting over the wider Solana meme
// ecosystem (top pools scan, ranked safest first, up to 100 matches).
import { askTokens } from "../src/ask.js";
import { normalizeLang } from "../src/i18n.js";

export default async function handler(req, res) {
  try {
    const result = await askTokens(String(req.query?.q ?? ""), normalizeLang(req.query?.lang));
    res.setHeader("Cache-Control", "s-maxage=60, stale-while-revalidate=120");
    res.status(200).json(result);
  } catch (e) {
    res.status(500).json({ error: e.message ?? String(e) });
  }
}
