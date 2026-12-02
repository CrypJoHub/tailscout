// Vercel serverless function — GET /api/chart?pool=<pool address>&range=1h|6h|24h|7d
import { getPoolChart } from "../src/chart.js";

export default async function handler(req, res) {
  try {
    const chart = await getPoolChart(req.query?.pool ?? "", req.query?.range ?? "24h");
    res.setHeader("Cache-Control", "s-maxage=60, stale-while-revalidate=120");
    res.status(200).json(chart);
  } catch (e) {
    const code = e.code === "NO_DATA" ? 404 : e.code ? 400 : 500;
    res.status(code).json({ error: e.message ?? String(e) });
  }
}
