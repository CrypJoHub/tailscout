# TailScout

<img src="public/logo-day.png" alt="TailScout" width="420">

An AI agent that scouts the **long tail of Solana tokens**, the thousands of
small tokens the big screeners bury, scores each one, and explains it in
plain English: what it is, why it's moving, and what could hurt you.

Built for the **Long Tail** hackathon (CoinGecko API × Superteam), 1, 15 Dec 2026.
Track: **AI Agents** (with Analytics as the data backbone).

The platform is available in 25 languages, selectable from the language button in the top bar, covering the interface, the score explanations, the reasons and flags, and the market alerts. On a first visit it opens in the visitor's own browser language; a saved choice always wins after that.

**Guardian mode** watches the tokens you star. Star a token and TailScout remembers its score, its liquidity and its holder concentration, rechecks it every minute, and warns you in the alerts panel, with a browser notification if you allow it, when the score falls away, the liquidity starts draining, or the top holders pile in, the three moves that usually come before a rug.

**Ask TailScout** takes plain words instead of filter sliders. Type what you want, safe tokens under $1M, high volume, not a pump, fresh tokens with deep liquidity, and it scans the wider Solana meme ecosystem, the top pools across Solana DEXs, scores every token it finds, and answers with the safest matches first, 20 to a page, up to 100 matches, with the criteria it understood printed as chips, plus a why it matched line on every card it returns. When nothing matches exactly, it explains why, shows the closest tokens with the criterion each one misses, and offers one-tap relaxations with real match counts instead of a dead end.

The **Fresh tab** lists the newest Solana pools from CoinGecko's new pools feed, newest first, each one scored on arrival with its age printed on the card, so a launch that is minutes old arrives with its young pool, thin liquidity and one sided trading flags already showing.

**TailScout on Telegram** brings the scout to where Solana traders already are. The bot, [@tailscout_scout_bot](https://t.me/tailscout_scout_bot), scouts any contract address you send it, tracks trending and fresh tokens, and watches your starred tokens with Guardian alerts. Add it to a group or lounge and it auto-scans contract addresses shared in the chat, replying with the full scout card. The channel, [t.me/tailscout](https://t.me/tailscout), posts a card for every token entering the trending belt and for volume spikes, each linking straight to that token's scout page on the site. Group admins can also set their token with `/settoken` and get buy-alert cards for every qualifying buy — amount, SOL spent, market cap, and optionally the TailScout score with its top red flag (`/setscore off` hides it). The channel also runs a whale watch: $1M+ SOL buys, sells, and exchange inflows/outflows post as cards with each wallet's 24-hour accumulation total.

**Live demo: https://tailscout-tau.vercel.app**, deployed on Vercel (free tier) from this repo; the feed at `/api/feed` runs the same pipeline as the local server.

## Why it's essential

- The product *is* the hackathon theme: long, tail discovery.
- Deep CoinGecko usage: GeckoTerminal DEX API (pools, trending, new launches)
  + CoinGecko API coin metadata.
- The agent is the demo: judges watch it read the tail and explain tokens live.

## Status, live product (working, live data)

- `src/coingecko.js`, data layer. GeckoTerminal API (free, no key):
  trending pools, new pools, top pools on Solana + normalisation.
  Optional `COINGECKO_API_KEY` env var unlocks coin, level metadata.
- `src/score.js`, scoring model v0 (0, 100, fully explainable):
  liquidity health (30) + volume momentum (25) + stability (20)
  + age/survival (15) + long, tail size fit (10), plus explicit red flags
  (thin liquidity, buy, only pump pattern, parabolic move, hours, old pool…).

- `src/scout.js`, CLI: merges trending + new pools, filters dust
  (default min liquidity $10K), scores, prints ranked cards.

Run it:

```sh
npm run scout            # top 15 cards in the terminal
npm run scout:json       # machine-readable, for the agent/UI layer
node src/scout.js --min-liq 50000 --limit 10
```

## How CoinGecko API is used

TailScout's data backbone is CoinGecko:

- **GeckoTerminal API** (CoinGecko's onchain DEX data network, `networks/solana`):
  `trending_pools` and `new_pools` feed the scout, this is where the long tail
  lives (51M+ onchain tokens). Pool attributes used: price, FDV, reserve
  (liquidity), volume (m5, h24), price change (m5, h24), transactions
  (buys/sells), pool creation time.
- **CoinGecko API** (with the builder Analyst key, `COINGECKO_API_KEY`):
  coin, level metadata enrichment, descriptions, categories, market rank, 
  for tokens that also exist as listed coins.

All data shown in the product is attributed in the footer, "Powered by CoinGecko", with the CoinGecko logo linking to coingecko.com.

## How Solana is used

- Every pool, token and transaction count the product reasons about is a
  **Solana** pool (network id `solana`), Raydium, Orca, Meteora, Pump.fun
  and the rest of the Solana DEX ecosystem, via CoinGecko's onchain coverage.
- The scoring model is tuned to Solana's reality: most new Solana tokens die
  within a day, so pool age/survival and liquidity depth are first, class
  signals, and every card links out to the live Solana pool.

## Screenshots

The live feed, CoinGecko's top 25 trending Solana tokens, ranked by trending heat over the last 30 minutes to 2 hours, each scored 0, 100 with a plain, English explanation:

![TailScout feed](docs/feed.png)

Every score shows its working, open "Why this score?" for the full audit trail, including the holder, concentration check:

![Why this score](docs/why-score.png)

Star tokens into a personal watchlist and filter the feed to just them:

![Watchlist](docs/watchlist.png)

Every card carries a live price chart (1H / 6H / 24H / 7D), a smooth line with a gradient fill, low/high/range stats and a pulsing Live badge, re, fetching every 30 seconds, drawn from the pool's OHLCV history:

![Price chart](docs/chart.png)

Or paste any Solana contract address into the search bar and get that token scored, enriched and explained on the spot:

![Contract search](docs/search.png)

## Setup

```sh
git clone <this repo> && cd tailscout
cp .env.example .env   # optional: add COINGECKO_API_KEY for metadata enrichment
npm start              # web UI + API at http://localhost:4173
npm run scout          # or just the agent's ranked feed in your terminal
```

No dependencies to install, Node 18+ built, ins only.

## Roadmap (14 days)

- [x] Days 1, 2: data layer + scoring v0  ← *done early*
- [x] Days 3, 5: explainer agent, 3, sentence plain, English card per token
      (what it is / why it's moving / biggest risk), driven by score reasons + flags
- [x] Days 6, 9: web UI, scored feed with "Why this score?" breakdowns, watchlist (local storage); zero, dependency Node server (`npm start`, port 4173), 60s feed cache
- [x] Days 10, 12: scoring v1.1, Analyst, key enrichment: token identity
      (real names, CoinGecko coin IDs) + holder concentration from top, holder
      data (LP wallet excluded), feeding score adjustments with printed reasons
- [x] Watchlist re, checks + score, change alerts, shipped as Guardian mode, plus Ask TailScout plain language scouting and the Fresh launches tab
- [x] Telegram bot + channel: scout/trending/fresh/watch commands, group auto-scan of shared contract addresses, trending-belt and volume-spike cards deep-linking to token scout pages
- [x] Group buy alerts (`/settoken`, custom GIF, optional score) and $1M+ SOL whale-movement cards (buys/sells, exchange flows, 24h accumulation) on the channel
- [x] 25 languages with browser-language auto-detect on first visit; Ask smart fallback for zero/one-match queries
- [ ] Days 13, 14: demo video (scripted like a story, not a feature tour) + submission

## Rules of the build

- MVP only. No trading, no native app, no accounts backend.
- Every score must be explainable in one line, the explanation IS the product.
- Red flags are never hidden, even on high scorers.
