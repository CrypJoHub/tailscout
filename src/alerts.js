// Market alerts — "latent heat" detection. A token qualifies when it is
// heating up BEFORE it tops the trending list: an outsized share of its
// last hour's volume landed in the last 30 minutes (acceleration), the
// volume is real money (not dust), liquidity can support entries, and the
// price has not already gone parabolic (latent, not topped).
import { trendingSolanaPools, newSolanaPools, normalisePool, tokensMulti, solanaMarket } from "./coingecko.js";
import { scoreToken } from "./score.js";

const NOT_MEMES = new Set([
  "SOL", "WSOL", "USDC", "USDT", "PYUSD", "DAI", "USDH", "USDS", "USD1",
  "ETH", "WETH", "BTC", "WBTC", "CBBTC", "MSOL", "JITOSOL", "STSOL", "BSOL", "ZEC",
]);

const money = (n) => n >= 1e6 ? "$" + (n / 1e6).toFixed(2) + "M" : n >= 1e3 ? "$" + (n / 1e3).toFixed(1) + "K" : "$" + n.toFixed(0);

export function latentHeat(t) {
  const volH1 = t.volume?.h1 ?? 0;
  const volM30 = t.volume?.m30 ?? 0;
  if (volH1 < 40_000) return null;              // volume must be real
  if ((t.liquidityUsd ?? 0) < 25_000) return null; // entries must be possible
  const surge = volM30 / Math.max(volH1, 1);    // share of the hour in the last 30m
  if (surge < 0.55) return null;                // not accelerating
  if ((t.change?.h1 ?? 0) > 120) return null;   // already mooned this hour — not latent
  if ((t.change?.h24 ?? 0) > 400) return null;  // topped on the day
  const strength = surge * Math.log10(volH1);
  const reason =
    `${money(volM30)} traded in the last 30 min, ${Math.round(surge * 100)}% of its last hour's ` +
    `${money(volH1)} volume, with price ${(t.change.h1 >= 0 ? "+" : "") + t.change.h1.toFixed(1)}% in 1h ` +
    `and ${money(t.liquidityUsd)} liquidity. Heating up before it trends.`;
  return { surge, strength, reason };
}

const priceFmt = (n) => n == null ? "—" : "$" + (n >= 100 ? n.toFixed(2) : n.toPrecision(3));
const signed = (n) => n == null ? "—" : (n >= 0 ? "+" : "") + n.toFixed(1) + "%";

// SOL price action: when Solana itself moves hard in any window, the
// whole meme market usually follows, so it belongs in the alerts feed
// next to the latent heat tokens. The id is hour bucketed, so a move
// notifies at most once an hour instead of on every poll.
export async function solanaAlert() {
  const m = await solanaMarket();
  if (!m || m.change1h == null) return null;
  const windows = [
    { label: "in the last hour", v: m.change1h, min: 2 },
    { label: "in the last 24 hours", v: m.change24h, min: 5 },
    { label: "in the last 7 days", v: m.change7d, min: 10 },
  ].filter((w) => w.v != null && Math.abs(w.v) >= w.min);
  if (!windows.length) return null;
  const w = windows[0];
  const reason =
    `SOL is ${w.v >= 0 ? "up" : "down"} ${signed(w.v)} ${w.label} at ${priceFmt(m.price)}, ` +
    `${signed(m.change24h)} in 24h on ${money(m.volume24 ?? 0)} volume. When SOL moves like this, ` +
    `Solana tokens usually follow, worth a look at the feed.`;
  return {
    id: "sol-" + Math.floor(Date.now() / 3600000),
    kind: "sol",
    symbol: "SOL", name: "Solana",
    poolAddress: null, tokenAddress: "So11111111111111111111111111111111111111112",
    priceUsd: m.price, change1h: m.change1h, change24: m.change24h,
    volumeH1: null, volumeM30: null, liquidityUsd: null,
    surgePct: null, strength: Infinity,
    score: null, reason,
    poolUrl: "https://www.coingecko.com/en/coins/solana",
    detectedAt: new Date().toISOString(),
    imageUrl: null,
  };
}

export async function buildAlerts() {
  const [t1, t2, fresh, sol] = await Promise.all([
    trendingSolanaPools(1), trendingSolanaPools(2), newSolanaPools(1), solanaAlert(),
  ]);
  const seen = new Set();
  const seenTokens = new Set();
  const alerts = [];
  for (const p of [...t1, ...t2, ...fresh]) {
    const t = normalisePool(p);
    if (!t.poolAddress || seen.has(t.poolAddress)) continue;
    seen.add(t.poolAddress);
    if (NOT_MEMES.has((t.tokenSymbol ?? "").toUpperCase())) continue;
    if (t.tokenAddress) {
      if (seenTokens.has(t.tokenAddress)) continue;
      seenTokens.add(t.tokenAddress);
    }
    const heat = latentHeat(t);
    if (!heat) continue;
    const s = scoreToken(t);
    alerts.push({
      id: t.poolAddress,
      symbol: t.tokenSymbol, name: t.name,
      poolAddress: t.poolAddress, tokenAddress: t.tokenAddress,
      priceUsd: t.priceUsd, change1h: t.change.h1, change24: t.change.h24,
      volumeH1: t.volume.h1, volumeM30: t.volume.m30, liquidityUsd: t.liquidityUsd,
      surgePct: Math.round(heat.surge * 100), strength: Math.round(heat.strength * 100) / 100,
      score: s.score, reason: heat.reason,
      poolUrl: `https://www.geckoterminal.com/solana/pools/${t.poolAddress}`,
      detectedAt: new Date().toISOString(),
    });
  }
  alerts.sort((a, b) => b.strength - a.strength);
  const top = alerts.slice(0, 8);
  const media = await tokensMulti([...top.map((a) => a.tokenAddress), ...(sol ? [sol.tokenAddress] : [])]);
  for (const a of top) a.imageUrl = media.get(a.tokenAddress)?.imageUrl ?? null;
  if (sol) sol.imageUrl = media.get(sol.tokenAddress)?.imageUrl ?? null;
  return sol ? [sol, ...top] : top;
}
