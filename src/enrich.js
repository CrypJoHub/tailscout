// Enrichment pass — Analyst-key data layered onto the top-scored tokens:
// token info + holder concentration. Concentration feeds back into the
// score as an adjustment with its own reason/flag, so the explanation
// stays honest: the agent shows exactly what the holder data changed.
import { tokenInfo, topHolders, holderConcentration } from "./coingecko.js";

export async function enrichToken(t) {
  if (!t.tokenAddress) return t;
  const out = { ...t };
  try {
    const [info, holders] = await Promise.all([tokenInfo(t.tokenAddress), topHolders(t.tokenAddress)]);
    if (info) {
      out.tokenName = info.name ?? null;
      out.imageUrl = info.image_url ?? null;
      out.coingeckoCoinId = info.coingecko_coin_id ?? null;
      out.websites = info.websites ?? [];
      out.description = info.description ?? null;
    }
    const conc = holderConcentration(holders, 10);
    if (conc != null) {
      out.top10HolderPct = conc;
      if (conc > 60) {
        out.score = Math.max(0, out.score - 12);
        out.flags = [...out.flags, `Top 10 wallets hold ${conc.toFixed(0)}% of supply, a few holders can crash this at will`];
        out.reasons = [...out.reasons, `Holder concentration: top 10 hold ${conc.toFixed(0)}% (-12)`];
      } else if (conc > 40) {
        out.score = Math.max(0, out.score - 5);
        out.flags = [...out.flags, `Top 10 wallets hold ${conc.toFixed(0)}% of supply, concentrated, watch for dumps`];
        out.reasons = [...out.reasons, `Holder concentration: top 10 hold ${conc.toFixed(0)}% (-5)`];
      } else {
        out.reasons = [...out.reasons, `Holder concentration: top 10 hold only ${conc.toFixed(0)}%, well distributed (+0)`];
      }
    }
  } catch { /* enrichment is additive; never fail the feed over it */ }
  return out;
}

export async function enrichTop(tokens, n = 10, { preserveOrder = false } = {}) {
  const head = tokens.slice(0, n);
  const enriched = await Promise.all(head.map(enrichToken));
  const merged = [...enriched, ...tokens.slice(n)];
  // The web feed is ranked by trending heat, most trending first — callers
  // that pass preserveOrder keep that order; only the CLI re-sorts by score.
  if (!preserveOrder) merged.sort((a, b) => b.score - a.score);
  return merged;
}
