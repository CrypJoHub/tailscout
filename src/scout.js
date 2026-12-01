// TailScout CLI v0 — fetch the Solana long tail, score it, print cards.
// Usage: node src/scout.js [--json] [--min-liq 10000] [--limit 15]
import { trendingSolanaPools, newSolanaPools, normalisePool } from "./coingecko.js";
import { scoreToken } from "./score.js";

const args = process.argv.slice(2);
const asJson = args.includes("--json");
const minLiq = parseFloat(args[args.indexOf("--min-liq") + 1]) || 10_000;
const limit = parseInt(args[args.indexOf("--limit") + 1]) || 15;

const [trending, fresh] = await Promise.all([trendingSolanaPools(), newSolanaPools()]);

// Merge + dedupe by pool address; trending first (they have real activity).
const seen = new Set();
const tokens = [];
for (const p of [...trending, ...fresh]) {
  const t = normalisePool(p);
  if (!t.poolAddress || seen.has(t.poolAddress)) continue;
  seen.add(t.poolAddress);
  if (t.liquidityUsd < minLiq) continue; // below this it's dust, not a market
  tokens.push(t);
}

const scored = tokens
  .map((t) => ({ ...t, ...scoreToken(t) }))
  .sort((a, b) => b.score - a.score)
  .slice(0, limit);

if (asJson) {
  console.log(JSON.stringify(scored, null, 2));
} else {
  console.log(`TailScout — top ${scored.length} long-tail Solana tokens (min liquidity $${minLiq.toLocaleString()})\n`);
  for (const t of scored) {
    console.log(`#${t.score}  ${t.name}  —  $${t.priceUsd.toPrecision(3)}  (24h ${t.change.h24?.toFixed(1)}%)`);
    for (const r of t.reasons) console.log(`      · ${r}`);
    for (const f of t.flags) console.log(`      ⚠ ${f}`);
    console.log(`      Pool: https://www.geckoterminal.com/solana/pools/${t.poolAddress}\n`);
  }
}
