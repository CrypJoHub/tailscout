// Contract-address lookup — the search bar's backend.
// Given a Solana token mint address, find its deepest pool, score it,
// enrich it (identity + holder concentration) and explain it, in exactly
// the display shape the feed uses, so the UI renders it identically.
import { tokenPools, normalisePool, tokensMulti } from "./coingecko.js";
import { scoreToken } from "./score.js";
import { enrichToken } from "./enrich.js";
import { toDisplay } from "./feed.js";
import { tr } from "./i18n.js";

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function isValidAddress(a) {
  return typeof a === "string" && BASE58.test(a.trim());
}

export async function lookupToken(address, lang = "en") {
  const addr = address.trim();
  if (!isValidAddress(addr)) {
    const err = new Error(tr(lang, "err_bad"));
    err.code = "BAD_ADDRESS";
    throw err;
  }
  const pools = await tokenPools(addr);
  if (!pools.length) {
    const err = new Error(tr(lang, "err_notfound"));
    err.code = "NOT_FOUND";
    throw err;
  }
  const normalised = pools.map(normalisePool).filter((t) => t.poolAddress);
  normalised.sort((a, b) => b.liquidityUsd - a.liquidityUsd);
  // normalisePool reads the pool's BASE token. When the searched token is
  // the quote instead (e.g. wrapped SOL in "XMR / SOL"), the deepest pool
  // would describe the wrong token — so prefer the deepest pool where the
  // searched token actually is the base, and only fall back if none exist.
  const best = normalised.find((t) => t.tokenAddress === addr) ?? normalised[0];
  const scored = { ...best, ...scoreToken(best, lang) };
  const enriched = await enrichToken(scored, lang);
  if (!enriched.imageUrl) {
    const media = await tokensMulti([addr]);
    const m = media.get(addr);
    if (m) { enriched.imageUrl = m.imageUrl; if (!enriched.tokenName) enriched.tokenName = m.name; }
  }
  return toDisplay(enriched, lang);
}
