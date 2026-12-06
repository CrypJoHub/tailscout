// Fresh launches — the newest pools on Solana, scored the moment they
// appear. Membership is CoinGecko's new_pools list (pages 1 to 10), one
// entry per token (its deepest pool), ranked by recency, newest first,
// up to 200 tokens so the UI can page 20 at a time through 10 pages of
// progressively older launches (Sethman, 2026-12-05).
// Safety flags come free from the scorer: a pool under 6 hours old picks
// up the young pool flag, thin and one sided pools are flagged too, so a
// brand new launch arrives with its warnings already printed.
import { newSolanaPools, normalisePool, tokensMulti, applyTokenFigures } from "./coingecko.js";
import { scoreToken } from "./score.js";
import { enrichTop } from "./enrich.js";
import { toDisplay } from "./feed.js";
import { tr } from "./i18n.js";

// Localised age label for the card chip: "25m old", "3h old", "2d old"
// in English, the natural short form in every other language.
export function ageText(createdAt, lang = "en") {
  if (!createdAt) return null;
  const mins = Math.floor((Date.now() - new Date(createdAt).getTime()) / 60000);
  if (!isFinite(mins)) return null;
  if (mins < 60) return tr(lang, "ageMinutes", { n: Math.max(mins, 1) });
  if (mins < 1440) return tr(lang, "ageHours", { n: Math.floor(mins / 60) });
  return tr(lang, "ageDays", { n: Math.floor(mins / 1440) });
}

export async function buildFresh(lang = "en") {
  const pages = await Promise.all([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((p) => newSolanaPools(p).catch(() => [])));
  const byToken = new Map();
  const noToken = [];
  for (const p of pages.flat()) {
    const t = normalisePool(p);
    if (!t.poolAddress) continue;
    if (t.tokenAddress) {
      const prev = byToken.get(t.tokenAddress);
      if (!prev || t.liquidityUsd > prev.liquidityUsd) byToken.set(t.tokenAddress, t);
    } else {
      noToken.push(t);
    }
  }
  const all = [...byToken.values(), ...noToken];
  all.sort((a, b) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0));
  const sliced = all.slice(0, 200);
  // Headline price / FDV / market cap from CoinGecko's token-level
  // aggregation (one batch call, the same figures the feed and search
  // use), applied before scoring so every surface agrees on a token's
  // numbers. Pool data still drives liquidity, volume, flow and age.
  const media = await tokensMulti(sliced.map((t) => t.tokenAddress));
  for (const t of sliced) {
    const m = media.get(t.tokenAddress);
    if (m) {
      applyTokenFigures(t, m);
      if (!t.imageUrl) t.imageUrl = m.imageUrl;
      if (!t.tokenName) t.tokenName = m.name;
    }
  }
  const top = sliced.map((t) => ({ ...t, ...scoreToken(t, lang) }));
  const enriched = await enrichTop(top, 8, { preserveOrder: true, lang });
  for (const t of enriched) {
    const m = media.get(t.tokenAddress);
    if (m) {
      if (!t.imageUrl) t.imageUrl = m.imageUrl;
      if (!t.tokenName) t.tokenName = m.name;
    }
  }
  return enriched.map((t) => ({ ...toDisplay(t, lang), ageText: ageText(t.createdAt, lang) }));
}
