// TailScout explainer — turns a scored token into a plain-English card.
//
// The hackathon's AI Agents lens is "can it explain its own decisions?" — so
// every sentence here is generated FROM the score's reasons and flags. No
// invented facts, no hype. An LLM layer can later rephrase these cards, but
// the facts and verdict always come from this deterministic core, so the
// agent can never hallucinate a number.

import { tr } from "./i18n.js";

// Wrapped SOL's mint. Solana itself is never introduced by size — it is
// the chain's native token (see expl_s1_sol in i18n.js).
const SOL_MINT = "So11111111111111111111111111111111111111112";

// Which intro template a token gets. The size tier follows the same cap
// figure the sentence prints (FDV, or market cap when FDV is unknown):
// micro under $100K, small under $1M, mid-sized under $50M, large at or
// above $50M. An unknown cap keeps the historical default (small).
// SOL is detected by mint; the symbol is only a fallback for payloads
// that carry no address at all, so a copycat "SOL" token with its own
// mint still gets a size tier.
function introKey(t, cap) {
  if (t.tokenAddress === SOL_MINT || (t.tokenAddress == null && t.tokenSymbol === "SOL")) return "expl_s1_sol";
  if (cap == null || !isFinite(cap) || cap <= 0) return "expl_s1";
  if (cap < 100_000) return "expl_s1_micro";
  if (cap < 1_000_000) return "expl_s1";
  if (cap < 50_000_000) return "expl_s1_mid";
  return "expl_s1_big";
}

const money = (n, lang) => {
  if (n == null || !isFinite(n) || n === 0) return tr(lang, "unknown");
  if (n >= 1e6) return "$" + (n / 1e6).toFixed(2) + "M";
  if (n >= 1e3) return "$" + (n / 1e3).toFixed(1) + "K";
  return "$" + n.toFixed(0);
};

export function verdict(score, lang = "en") {
  if (score >= 75) return tr(lang, "verdict_hi");
  if (score >= 55) return tr(lang, "verdict_mid");
  if (score >= 35) return tr(lang, "verdict_lo");
  return tr(lang, "verdict_avoid");
}

export function explainToken(t, lang = "en") {
  const ageDays = t.createdAt ? (Date.now() - t.createdAt.getTime()) / 8.64e7 : null;
  const fdv = t.fdvUsd ?? t.marketCapUsd;

  // Sentence 1 — what it is: a long-tail token with size, liquidity and age.
  const s1 = tr(lang, introKey(t, fdv), { sym: t.tokenSymbol, fdv: money(fdv, lang), liq: money(t.liquidityUsd, lang) }) +
    (ageDays != null ? tr(lang, ageDays < 1 ? "expl_age_h" : "expl_age_d", { n: ageDays < 1 ? (ageDays * 24).toFixed(0) : ageDays.toFixed(0) }) + "." : ".");

  // Sentence 2 — why it's moving / what the trading looks like right now.
  const chg = t.change.h24 ?? 0;
  const direction = chg > 3 ? tr(lang, "dir_up", { pct: chg.toFixed(1) }) : chg < -3 ? tr(lang, "dir_down", { pct: Math.abs(chg).toFixed(1) }) : tr(lang, "dir_flat");
  // A null ratio means the buy/sell split is genuinely unknown (a token
  // reported from its own CoinGecko data, not a pool's) — never claim
  // sellers are exiting on no evidence; use the neutral clause.
  const flow = t.buySellRatio == null
    ? tr(lang, "flow_bal")
    : t.buySellRatio >= 0.8 && t.buySellRatio <= 1.6
      ? tr(lang, "flow_bal")
      : t.buySellRatio > 1.6
        ? tr(lang, "flow_buy")
        : tr(lang, "flow_sell");
  const s2 = tr(lang, "expl_s2", { dir: direction, vol: money(t.volume.h24, lang), flow });

  // Sentence 3 — the biggest risk, or the strongest point if no flags.
  const s3 = t.flags.length
    ? tr(lang, "risk_prefix") + t.flags[0].charAt(0).toLowerCase() + t.flags[0].slice(1)
    : tr(lang, "expl_clean");

  return {
    headline: `${t.tokenSymbol}, ${verdict(t.score, lang)} (${t.score}/100)`,
    whatItIs: s1,
    whyMoving: s2,
    biggestRisk: s3,
    card: `${s1} ${s2} ${s3}`,
  };
}
