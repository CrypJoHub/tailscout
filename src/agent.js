// TailScout agent CLI — the scout's ranked feed, with a plain-English card
// for every token. This is the agent's "decision log": what it picked, why,
// and what would change its mind (the flags).
// Usage: node src/agent.js [--limit 10] [--min-score 50] [--json]
import { trendingSolanaPools, newSolanaPools, normalisePool } from "./coingecko.js";
import { scoreToken } from "./score.js";
import { explainToken } from "./explain.js";
import { enrichTop } from "./enrich.js";

const args = process.argv.slice(2);
const asJson = args.includes("--json");
const limit = parseInt(args[args.indexOf("--limit") + 1]) || 10;
const minScore = parseInt(args[args.indexOf("--min-score") + 1]) || 0;

const [trending, fresh] = await Promise.all([trendingSolanaPools(), newSolanaPools()]);
const seen = new Set();
const out = [];
for (const p of [...trending, ...fresh]) {
  const t = normalisePool(p);
  if (!t.poolAddress || seen.has(t.poolAddress) || t.liquidityUsd < 10_000) continue;
  seen.add(t.poolAddress);
  const s = scoreToken(t);
  if (s.score < minScore) continue;
  out.push({ ...t, ...s });
}
out.sort((a, b) => b.score - a.score);
const enriched = await enrichTop(out, 10);
out.length = 0; out.push(...enriched);

const cards = out.slice(0, limit).map((t) => ({ token: t, explanation: explainToken(t) }));

if (asJson) {
  console.log(JSON.stringify(cards, null, 2));
} else {
  console.log(`TailScout agent — ${cards.length} tokens explained (Data by CoinGecko API)\n`);
  for (const { token: t, explanation: e } of cards) {
    console.log(`■ ${e.headline}`);
    console.log(`  ${e.card}`);
    console.log(`  Pool: https://www.geckoterminal.com/solana/pools/${t.poolAddress}\n`);
  }
}
