// Contract-address lookup — the search bar's backend.
// Given a Solana token mint address, find its deepest pool, score it,
// enrich it (identity + holder concentration) and explain it, in exactly
// the display shape the feed uses, so the UI renders it identically.
import { tokenPools, normalisePool } from "./coingecko.js";
import { scoreToken } from "./score.js";
import { enrichToken } from "./enrich.js";
import { toDisplay } from "./feed.js";

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function isValidAddress(a) {
  return typeof a === "string" && BASE58.test(a.trim());
}

export async function lookupToken(address) {
  const addr = address.trim();
  if (!isValidAddress(addr)) {
    const err = new Error("That doesn't look like a Solana contract address.");
    err.code = "BAD_ADDRESS";
    throw err;
  }
  const pools = await tokenPools(addr);
  if (!pools.length) {
    const err = new Error("No Solana DEX pools found for that contract address.");
    err.code = "NOT_FOUND";
    throw err;
  }
  const normalised = pools.map(normalisePool).filter((t) => t.poolAddress);
  normalised.sort((a, b) => b.liquidityUsd - a.liquidityUsd);
  const best = normalised[0];
  const scored = { ...best, ...scoreToken(best) };
  const enriched = await enrichToken(scored);
  return toDisplay(enriched);
}
