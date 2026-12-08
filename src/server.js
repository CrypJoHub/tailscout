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
import { checkWatched } from "./guardian.js";
import { askTokens } from "./ask.js";
import { buildFresh } from "./fresh.js";
import { buildTicker } from "./ticker.js";
import { lookupToken, clusterPoll } from "./lookup.js";
import { getPoolChart } from "./chart.js";
import { normalizeLang } from "./i18n.js";

const PORT = process.env.PORT || 4173;
const feedCaches = new Map(); // lang -> { at, data }
const guardianCaches = new Map(); // pools|lang -> { at, data }
const freshCaches = new Map(); // lang -> { at, data }
let tickerCache = null; // { at, data } — the ticker runs on its own 1-minute cycle

async function cachedTicker() {
  if (tickerCache && Date.now() - tickerCache.at < 60_000) return tickerCache.data;
  const tokens = await buildTicker();
  const data = { updatedAt: new Date().toISOString(), tokens };
  tickerCache = { at: Date.now(), data };
  return data;
}

async function cachedFresh(lang) {
  const c = freshCaches.get(lang);
  if (c && Date.now() - c.at < 60_000) return c.data;
  const tokens = await buildFresh(lang);
  const data = { updatedAt: new Date().toISOString(), tokens };
  freshCaches.set(lang, { at: Date.now(), data });
  return data;
}

async function cachedGuardian(pools, lang) {
  const key = [...pools].sort().join(",") + "|" + lang;
  const c = guardianCaches.get(key);
  if (c && Date.now() - c.at < 60_000) return c.data;
  const tokens = await checkWatched(pools, lang);
  const data = { updatedAt: new Date().toISOString(), tokens };
  guardianCaches.set(key, { at: Date.now(), data });
  return data;
}

async function cachedFeed(lang) {
  const c = feedCaches.get(lang);
  if (c && Date.now() - c.at < 60_000) return c.data;
  const tokens = await buildFeed(lang);
  const data = { updatedAt: new Date().toISOString(), tokens };
  feedCaches.set(lang, { at: Date.now(), data });
  return data;
}

const html = await readFile(new URL("../public/index.html", import.meta.url), "utf8");

createServer(async (req, res) => {
  try {
    // Route on the pathname only — a query string (e.g. the ?token=
    // deep link) must not turn "/" into a 404.
    const pathname = new URL(req.url, "http://localhost").pathname;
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
    } else if (req.url.startsWith("/api/clusters")) {
      const u = new URL(req.url, "http://localhost");
      const lang = normalizeLang(u.searchParams.get("lang"));
      try {
        const out = await clusterPoll(u.searchParams.get("address") ?? "", lang);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(out));
      } catch (e) {
        const code = e.code === "BAD_ADDRESS" ? 400 : 500;
        res.writeHead(code, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: e.message ?? String(e) }));
      }
    } else if (req.url.startsWith("/api/token")) {
      const u = new URL(req.url, "http://localhost");
      const address = u.searchParams.get("address") ?? "";
      const lang = normalizeLang(u.searchParams.get("lang"));
      try {
        const token = await lookupToken(address, lang);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ token }));
      } catch (e) {
        const code = e.code === "BAD_ADDRESS" ? 400 : e.code === "NOT_FOUND" ? 404 : 500;
        res.writeHead(code, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: e.message ?? String(e) }));
      }
    } else if (req.url.startsWith("/api/fresh")) {
      const lang = normalizeLang(new URL(req.url, "http://localhost").searchParams.get("lang"));
      const data = await cachedFresh(lang);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(data));
    } else if (req.url.startsWith("/api/ask")) {
      const u = new URL(req.url, "http://localhost");
      const lang = normalizeLang(u.searchParams.get("lang"));
      const result = await askTokens(u.searchParams.get("q") ?? "", lang);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(result));
    } else if (req.url.startsWith("/api/guardian")) {
      const u = new URL(req.url, "http://localhost");
      const lang = normalizeLang(u.searchParams.get("lang"));
      const pools = (u.searchParams.get("pools") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
      const data = await cachedGuardian(pools, lang);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(data));
    } else if (req.url.startsWith("/api/alerts")) {
      const lang = normalizeLang(new URL(req.url, "http://localhost").searchParams.get("lang"));
      const alerts = await buildAlerts(lang);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ alerts, updatedAt: new Date().toISOString() }));
    } else if (req.url.startsWith("/api/ticker")) {
      const data = await cachedTicker();
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(data));
        } else if (req.url.startsWith("/api/feed")) {
      const lang = normalizeLang(new URL(req.url, "http://localhost").searchParams.get("lang"));
      const data = await cachedFeed(lang);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(data));
    } else if (pathname === "/logo-day.png" || pathname === "/logo-night.png" || pathname === "/favicon.png") {
      const png = await readFile(new URL(`../public${pathname}`, import.meta.url));
      res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "public, max-age=86400" });
      res.end(png);
    } else if (pathname === "/sw.js") {
      const sw = await readFile(new URL("../public/sw.js", import.meta.url), "utf8");
      res.writeHead(200, { "Content-Type": "text/javascript", "Cache-Control": "no-cache" });
      res.end(sw);
    } else if (pathname === "/" || pathname === "/index.html") {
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
