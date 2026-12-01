// TailScout web server — zero dependencies (Node built-ins only).
// Serves the UI and a JSON feed of scored + explained tokens.
//   GET /            -> public/index.html
//   GET /api/feed    -> [{ token fields..., score, reasons, flags, explanation }]
// Cache: the feed is cached for 60s so judges refreshing don't burn API quota.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { trendingSolanaPools, newSolanaPools, normalisePool } from "./coingecko.js";
import { scoreToken } from "./score.js";
import { explainToken, verdict } from "./explain.js";
import { enrichTop } from "./enrich.js";

const PORT = process.env.PORT || 4173;
let cache = { at: 0, data: null };

async function buildFeed() {
  if (cache.data && Date.now() - cache.at < 60_000) return cache.data;
  const [trending, fresh] = await Promise.all([trendingSolanaPools(), newSolanaPools()]);
  const seen = new Set();
  const scored = [];
  for (const p of [...trending, ...fresh]) {
    const t = normalisePool(p);
    if (!t.poolAddress || seen.has(t.poolAddress) || t.liquidityUsd < 10_000) continue;
    seen.add(t.poolAddress);
    scored.push({ ...t, ...scoreToken(t) });
  }
  scored.sort((a, b) => b.score - a.score);
  const enriched = await enrichTop(scored, 10);
  const data = enriched.slice(0, 30).map((t) => ({
    name: t.name, symbol: t.tokenSymbol, poolAddress: t.poolAddress,
    tokenName: t.tokenName ?? null, imageUrl: t.imageUrl ?? null,
    top10HolderPct: t.top10HolderPct ?? null,
    priceUsd: t.priceUsd, fdvUsd: t.fdvUsd, liquidityUsd: t.liquidityUsd,
    volume24: t.volume.h24, change24: t.change.h24, change1h: t.change.h1,
    buys24: t.buys24, sells24: t.sells24,
    createdAt: t.createdAt, score: t.score, reasons: t.reasons, flags: t.flags,
    verdict: verdict(t.score), explanation: explainToken(t),
    poolUrl: `https://www.geckoterminal.com/solana/pools/${t.poolAddress}`,
  }));
  cache = { at: Date.now(), data };
  return data;
}

const html = await readFile(new URL("../public/index.html", import.meta.url), "utf8");

createServer(async (req, res) => {
  try {
    if (req.url === "/api/feed") {
      const data = await buildFeed();
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ updatedAt: new Date().toISOString(), tokens: data }));
    } else if (req.url === "/" || req.url === "/index.html") {
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end(html);
    } else {
      res.writeHead(404); res.end("not found");
    }
  } catch (e) {
    res.writeHead(500, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: String(e) }));
  }
}).listen(PORT, () => console.log(`TailScout running at http://localhost:${PORT}`));
