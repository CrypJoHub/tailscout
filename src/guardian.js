// Guardian mode — watchlist protection. The client sends the pool
// addresses on the user's watchlist; Guardian refetches each pool, scores
// it fresh, enriches it (holder concentration) and reports where it
// stands right now, plus absolute risk lines computed here on the server:
//
//   weakNow   score under 35, deep in the weak zone
//   thinLiq   liquidity under $20K, exits can vanish
//   whales    top 10 holders control over 60% of supply
//
// Change based warnings (score dropped since baselined, liquidity
// draining, holders concentrating) are computed on the client, which owns
// the baselines in localStorage. A pool that fails to load is skipped,
// never sinks the whole batch.
import { poolByAddress, normalisePool, tokensMulti } from "./coingecko.js";
import { scoreToken } from "./score.js";
import { enrichToken } from "./enrich.js";
import { verdict } from "./explain.js";
import { tr } from "./i18n.js";

const money = (n) => n >= 1e6 ? "$" + (n / 1e6).toFixed(2) + "M" : n >= 1e3 ? "$" + (n / 1e3).toFixed(1) + "K" : "$" + n.toFixed(0);

export function guardianRisks(t, lang = "en") {
  const risks = [];
  if (t.score < 35) risks.push({ kind: "weakNow", text: tr(lang, "guardianWeak", { score: t.score }) });
  if (t.liquidityUsd < 20_000) risks.push({ kind: "thinLiq", text: tr(lang, "guardianThin", { amt: money(t.liquidityUsd) }) });
  if (t.top10HolderPct != null && t.top10HolderPct > 60) {
    risks.push({ kind: "whales", text: tr(lang, "guardianWhales", { pct: t.top10HolderPct.toFixed(0) }) });
  }
  return risks;
}

export async function checkWatched(pools, lang = "en") {
  const list = [...new Set((Array.isArray(pools) ? pools : []).filter(Boolean))].slice(0, 25);
  const checked = new Map();
  await Promise.all(list.map(async (addr) => {
    try {
      const raw = await poolByAddress(addr);
      if (!raw) return;
      const t = normalisePool(raw);
      if (!t.poolAddress) return;
      const scored = { ...t, ...scoreToken(t, lang) };
      const enriched = await enrichToken(scored, lang);
      checked.set(addr, enriched);
    } catch { /* one bad pool never sinks the batch */ }
  }));
  const media = await tokensMulti([...checked.values()].map((t) => t.tokenAddress));
  const out = [];
  for (const addr of list) {
    const t = checked.get(addr);
    if (!t) continue;
    const m = media.get(t.tokenAddress);
    out.push({
      poolAddress: t.poolAddress,
      tokenAddress: t.tokenAddress ?? null,
      symbol: t.tokenSymbol,
      tokenName: t.tokenName ?? m?.name ?? null,
      imageUrl: t.imageUrl ?? m?.imageUrl ?? null,
      score: t.score,
      verdict: verdict(t.score, lang),
      liquidityUsd: t.liquidityUsd,
      top10HolderPct: t.top10HolderPct ?? null,
      change1h: t.change.h1,
      risks: guardianRisks(t, lang),
    });
  }
  return out;
}
