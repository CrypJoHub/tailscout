// TailScout explainer — turns a scored token into a plain-English card.
//
// The hackathon's AI Agents lens is "can it explain its own decisions?" — so
// every sentence here is generated FROM the score's reasons and flags. No
// invented facts, no hype. An LLM layer can later rephrase these cards, but
// the facts and verdict always come from this deterministic core, so the
// agent can never hallucinate a number.

const money = (n) => {
  if (n == null || !isFinite(n) || n === 0) return "unknown";
  if (n >= 1e6) return "$" + (n / 1e6).toFixed(2) + "M";
  if (n >= 1e3) return "$" + (n / 1e3).toFixed(1) + "K";
  return "$" + n.toFixed(0);
};

export function verdict(score) {
  if (score >= 75) return "Worth a closer look";
  if (score >= 55) return "Interesting, but flawed";
  if (score >= 35) return "Weak — mostly risk";
  return "Avoid unless you enjoy gambling";
}

export function explainToken(t) {
  const ageDays = t.createdAt ? (Date.now() - t.createdAt.getTime()) / 8.64e7 : null;
  const fdv = t.fdvUsd ?? t.marketCapUsd;

  // Sentence 1 — what it is: a long-tail token with size, liquidity and age.
  const s1 = `${t.tokenSymbol} is a small Solana token trading at ${money(fdv)} fully-diluted value, ` +
    `with ${money(t.liquidityUsd)} of liquidity in its main pool` +
    (ageDays != null ? `, which has been alive for ${ageDays < 1 ? (ageDays * 24).toFixed(0) + " hours" : ageDays.toFixed(0) + " days"}.` : ".");

  // Sentence 2 — why it's moving / what the trading looks like right now.
  let s2;
  const chg = t.change.h24 ?? 0;
  const direction = chg > 3 ? `up ${chg.toFixed(1)}% in 24h` : chg < -3 ? `down ${Math.abs(chg).toFixed(1)}% in 24h` : "roughly flat over 24h";
  const flow = t.buySellRatio >= 0.8 && t.buySellRatio <= 1.6
    ? "buyers and sellers are balanced, so the price is being set by real two-sided trading"
    : t.buySellRatio > 1.6
      ? "buyers heavily outnumber sellers, which pushes the price up but often reverses fast"
      : "sellers outnumber buyers, so holders are heading for the exit";
  s2 = `It is ${direction} on ${money(t.volume.h24)} of daily volume — ${flow}.`;

  // Sentence 3 — the biggest risk, or the strongest point if no flags.
  const s3 = t.flags.length
    ? `Biggest risk: ${t.flags[0].charAt(0).toLowerCase() + t.flags[0].slice(1)}`
    : `No major red flags in the data: liquidity is workable for its size, and nothing in the volume, price action or pool age trips a warning.`;

  return {
    headline: `${t.tokenSymbol} — ${verdict(t.score)} (${t.score}/100)`,
    whatItIs: s1,
    whyMoving: s2,
    biggestRisk: s3,
    card: `${s1} ${s2} ${s3}`,
  };
}
