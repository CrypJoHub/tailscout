// TailScout web server — zero dependencies (Node built-ins only).
// Serves the UI and a JSON feed of scored + explained tokens.
//   GET /            -> public/index.html
//   GET /api/feed    -> { updatedAt, tokens: [...] }
// Cache: the feed is cached for 60s so refreshes don't burn API quota.
// (On Vercel, api/feed.js runs the same pipeline serverlessly.)
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { buildFeed } from "./feed.js";
import { buildAlerts } from "./alerts.js";
import { lookupToken } from "./lookup.js";
import { getPoolChart } from "./chart.js";

const PORT = process.env.PORT || 4173;
let cache = { at: 0, data: null };

async function cachedFeed() {
  if (cache.data && Date.now() - cache.at < 60_000) return cache.data;
  const tokens = await buildFeed();
  cache = { at: Date.now(), data: { updatedAt: new Date().toISOString(), tokens } };
  return cache.data;
}

const html = await readFile(new URL("../public/index.html", import.meta.url), "utf8");

createServer(async (req, res) => {
  try {
    if (req.url.startsWith("/api/chart")) {
      const u = new URL(req.url, "http://localhost");
      try {
        const chart = await getPoolChart(u.searchParams.get("pool") ?? "", u.searchParams.get("range") ?? "24h");
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(chart));
      } catch (e) {
        const code = e.code === "NO_DATA" ? 404 : e.code ? 400 : 500;
        res.writeHead(code, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: e.message ?? String(e) }));
      }
    } else if (req.url.startsWith("/api/token")) {
      const address = new URL(req.url, "http://localhost").searchParams.get("address") ?? "";
      try {
        const token = await lookupToken(address);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ token }));
      } catch (e) {
        const code = e.code === "BAD_ADDRESS" ? 400 : e.code === "NOT_FOUND" ? 404 : 500;
        res.writeHead(code, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: e.message ?? String(e) }));
      }
    } else if (req.url === "/api/alerts") {
      const alerts = await buildAlerts();
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ alerts, updatedAt: new Date().toISOString() }));
    } else if (req.url === "/api/feed") {
      const data = await cachedFeed();
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(data));
    } else if (req.url === "/logo-day.png" || req.url === "/logo-night.png" || req.url === "/favicon.png") {
      const png = await readFile(new URL(`../public${req.url}`, import.meta.url));
      res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "public, max-age=86400" });
      res.end(png);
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
