// TailScout scoring model v0 — deliberately simple and explainable.
// Every point can be traced to a reason string, because the agent's job is to
// EXPLAIN the score, not just print it. 0-100 total.
//
//   Liquidity health  0-30   can you actually get in and out?
//   Volume momentum   0-25   is interest rising, and is it two-sided?
//   Stability         0-20   has it survived its first pumps without dying?
//   Age / survival    0-15   brand-new is the riskiest thing on Solana
//   Market size fit   0-10   long-tail sweet spot: real, but not yet crowded
//
// Red flags are reported separately — a token can score well and still carry
// a flag, and the UI must never hide that.

import { tr } from "./i18n.js";

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export function scoreToken(t, lang = "en") {
  const reasons = [];
  const flags = [];
  let score = 0;

  // --- Liquidity health (0-30)
  const liq = t.liquidityUsd;
  let liqPts = 0;
  if (liq >= 250_000) liqPts = 30;
  else if (liq >= 100_000) liqPts = 25;
  else if (liq >= 50_000) liqPts = 19;
  else if (liq >= 20_000) liqPts = 12;
  else if (liq >= 5_000) liqPts = 6;
  score += liqPts;
  reasons.push(tr(lang, "liq_reason", { amt: fmt(liq), pts: liqPts }));
  if (liq < 20_000) flags.push(tr(lang, "thin_flag"));

  // --- Volume momentum (0-25)
  const v24 = t.volume.h24;
  const turnover = liq > 0 ? v24 / liq : 0; // volume relative to pool size
  let volPts = clamp(Math.round(turnover * 6), 0, 15);
  if (t.buySellRatio >= 0.8 && t.buySellRatio <= 1.6) {
    volPts += 10;
    reasons.push(tr(lang, "two_sided", { ratio: t.buySellRatio.toFixed(2) }));
  } else if (t.buySellRatio > 2.5) {
    volPts += 2;
    flags.push(tr(lang, "pump_flag"));
  } else if (t.buySellRatio < 0.5 && t.buys24 + t.sells24 > 50) {
    volPts += 2;
    flags.push(tr(lang, "sellers_flag"));
  } else {
    volPts += 5;
  }
  score += volPts;
  reasons.push(tr(lang, "vol_reason", { amt: fmt(v24), x: turnover.toFixed(1), pts: volPts }));

  // --- Stability (0-20)
  let stabPts = 10;
  const h24 = Math.abs(t.change.h24 ?? 0);
  const h1 = Math.abs(t.change.h1 ?? 0);
  if (h24 > 300) { stabPts = 0; flags.push(tr(lang, "parabolic_flag", { chg: "+" + t.change.h24.toFixed(0) })); }
  else if (h24 > 120) stabPts = 4;
  else if (h24 > 60) stabPts = 7;
  else if (h24 >= 5) stabPts = 14;
  else if (h24 >= 1) stabPts = 17;
  if (h1 > 50) { stabPts = Math.min(stabPts, 5); flags.push(tr(lang, "hour_flag")); }
  if ((t.change.h24 ?? 0) < -70) { stabPts = Math.min(stabPts, 3); flags.push(tr(lang, "down_flag")); }
  score += stabPts;
  reasons.push(tr(lang, "stab_reason", { p24: fmtPct(t.change.h24), p1: fmtPct(t.change.h1), pts: stabPts }));

  // --- Age / survival (0-15)
  let agePts = 0;
  if (t.createdAt) {
    const ageH = (Date.now() - t.createdAt.getTime()) / 3.6e6;
    if (ageH >= 24 * 14) agePts = 15;
    else if (ageH >= 24 * 7) agePts = 13;
    else if (ageH >= 24 * 3) agePts = 10;
    else if (ageH >= 24) agePts = 7;
    else if (ageH >= 6) agePts = 4;
    else { agePts = 1; flags.push(tr(lang, "young_flag", { h: ageH.toFixed(1) })); }
    reasons.push(tr(lang, "age_reason", { days: (ageH / 24).toFixed(1), pts: agePts }));
  }
  score += agePts;

  // --- Market size fit (0-10): the long-tail sweet spot
  const fdv = t.fdvUsd ?? t.marketCapUsd ?? 0;
  let fitPts = 0;
  if (fdv >= 100_000 && fdv <= 10_000_000) fitPts = 10;
  else if (fdv > 10_000_000 && fdv <= 50_000_000) fitPts = 6;
  else if (fdv >= 25_000 && fdv < 100_000) fitPts = 5;
  else if (fdv > 0) fitPts = 2;
  score += fitPts;
  reasons.push(tr(lang, "fdv_reason", { amt: fmt(fdv), pts: fitPts }));

  return { score: clamp(Math.round(score), 0, 100), reasons, flags };
}

function fmt(n) {
  if (!isFinite(n)) return "0";
  if (n >= 1e6) return (n / 1e6).toFixed(2) + "M";
  if (n >= 1e3) return (n / 1e3).toFixed(1) + "K";
  return n.toFixed(0);
}
function fmtPct(n) {
  if (n == null || !isFinite(n)) return "n/a";
  return (n >= 0 ? "+" : "") + n.toFixed(1) + "%";
}
