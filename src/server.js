// TailScout web server — zero dependencies (Node built-ins only).
// Serves the UI and a JSON feed of scored + explained tokens.
//   GET /            -> public/index.html
//   GET /api/feed    -> { updatedAt, tokens: [...] }
// Cache: the feed is cached for 60s so refreshes don't burn API quota.
// (On Vercel, api/feed.js runs the same pipeline serverlessly.)
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { buildFeed } from "./feed.js";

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
    if (req.url === "/api/feed") {
      const data = await cachedFeed();
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(data));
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
