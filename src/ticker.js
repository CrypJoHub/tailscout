// Trending ticker — the belt under the top bar.
// Membership: CoinGecko's top 50 trending Solana tokens, exactly as the
// GeckoTerminal trending list returns them (that list ranks on roughly the
// last 30 minutes to 1 hour of activity). One entry per token, its
// highest-ranked pool. NOT the scored feed's 25, and on its own refresh
// cycle (5 minutes, set by the API cache and the page's ticker timer).
// Slim items only: symbol, price, 24h change, photo, address.
import { trendingSolanaPools, normalisePool, tokensMulti } from "./coingecko.js";

export async function buildTicker() {
  const pages = await Promise.all(
    [1, 2, 3, 4, 5].map((p) => trendingSolanaPools(p).catch(() => []))
  );
  const seen = new Set();
  const out = [];
  for (const pool of pages.flat()) {
    const t = normalisePool(pool);
    if (!t.tokenAddress || seen.has(t.tokenAddress)) continue;
    seen.add(t.tokenAddress);
    out.push(t);
    if (out.length >= 50) break;
  }
  const meta = new Map();
  const addrs = out.map((t) => t.tokenAddress);
  for (let i = 0; i < addrs.length; i += 30) {
    const batch = await tokensMulti(addrs.slice(i, i + 30)).catch(() => new Map());
    for (const [k, v] of batch) meta.set(k, v);
  }
  return out.map((t) => ({
    symbol: t.tokenSymbol,
    tokenAddress: t.tokenAddress,
    priceUsd: t.priceUsd,
    change24: t.change.h24,
    imageUrl: meta.get(t.tokenAddress)?.imageUrl ?? null,
  }));
}
