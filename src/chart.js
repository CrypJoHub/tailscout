// Chart data for one pool — powers the per-card price chart.
// Ranges map to candle sizes that keep each chart at 24–60 points.
import { poolOhlcv } from "./coingecko.js";

export const RANGES = {
  "1h": { timeframe: "minute", aggregate: 1, limit: 60 },
  "6h": { timeframe: "minute", aggregate: 15, limit: 24 },
  "24h": { timeframe: "hour", aggregate: 1, limit: 24 },
  "7d": { timeframe: "hour", aggregate: 4, limit: 42 },
};

const POOL_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export async function getPoolChart(poolAddress, range = "24h") {
  if (!POOL_RE.test(poolAddress ?? "")) {
    const err = new Error("Invalid pool address.");
    err.code = "BAD_POOL";
    throw err;
  }
  const spec = RANGES[range];
  if (!spec) {
    const err = new Error("Unknown chart range.");
    err.code = "BAD_RANGE";
    throw err;
  }
  const raw = await poolOhlcv(poolAddress, spec.timeframe, spec.aggregate, spec.limit);
  // API returns newest first — flip to chronological.
  const points = raw
    .map(([t, o, h, l, c, v]) => ({ t, open: o, high: h, low: l, close: c, volume: v }))
    .sort((a, b) => a.t - b.t);
  if (!points.length) {
    const err = new Error("No chart data for this pool yet.");
    err.code = "NO_DATA";
    throw err;
  }
  const closes = points.map((p) => p.close);
  const high = Math.max(...points.map((p) => p.high));
  const low = Math.min(...points.map((p) => p.low));
  const first = closes[0], last = closes[closes.length - 1];
  return {
    poolAddress, range, points, high, low,
    changePct: first > 0 ? ((last - first) / first) * 100 : 0,
  };
}
