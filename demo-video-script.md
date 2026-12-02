# TailScout — Demo Video Script (draft for Sethman's approval)

Target: ≤ 3:00 (aim ~2:50). Story-first, not a feature tour — per the build roadmap.
Live site: https://tailscout-tau.vercel.app · Repo: https://github.com/CrypJoHub/tailscout
Deadline: Superteam Earn submission by 15 Dec 2026, 23:59 UTC (00:59 WAT 16 Dec).

## Voiceover script (timed, ~2:50)

| Time | Shot (screen capture from the live site) | Voiceover |
|---|---|---|
| 0:00–0:15 | Live feed scrolling — Top 25 trending memes, photo-first ranked cards, monospace UI | "There are millions of tokens on Solana. The big screeners show you the top thousand. Everything else — the long tail — is buried." |
| 0:15–0:35 | One card opens: score, plain-English explanation | "TailScout reads the tail for you. Every token gets a score out of a hundred — and a plain-English explanation of what it is, why it's moving, and what could hurt you." |
| 0:35–0:55 | "Why this score?" expands — breakdown bars + red flags | "Every score shows its working. Liquidity, volume momentum, stability, age — and the red flags are never hidden, even on high scorers." |
| 0:55–1:20 | Paste a contract address, hit "Scout it" — the feed disappears, only that token stands alone; hit Clear and the feed comes back | "Found a token somewhere else? Paste its contract address and Scout it. Everything else clears away — just that token, scored the same way. Clear it, and the feed is back." |
| 1:20–1:45 | "Show price chart" — floating card, live line moving, hover crosshair + price bubble, 1H/6H/24H/7D toggles | "Every card carries a live price chart. It re-fetches as new candles land, so the line moves with the market — hover anywhere for the exact price and time." |
| 1:45–2:10 | 🔔 Alerts button with badge, panel opens, one alert tapped — it scouts that token (alerts carry the token's photo too) | "And TailScout watches while you don't. When a token starts heating up — most of its hour's volume landing in the last thirty minutes — an alert fires, explains itself, and taps straight into a full scout." |
| 2:10–2:28 | Star two tokens, flip to Watchlist filter; toggle day/night | "Star the ones worth watching. Your watchlist lives on your device — and the whole site flips between day and night." |
| 2:28–2:50 | Logo lockup (bars mark), live URL + repo on screen | "TailScout — the scout for the long tail. Live now, free, built on CoinGecko data. Data by CoinGecko API." |

## Production notes

- Narration: same calm voiceover approach as the channels is fine, or Sethman's own voice — his call.
- Capture from the LIVE site (tailscout-tau.vercel.app), not local, so judges see exactly what the link serves.
- Keep each shot to one idea; no shot longer than ~25s.
- End card must show the live demo URL and the GitHub repo URL.
- The feed shot at 0:00 is the Top 25 trending memes, ranked most → least trending by transaction heat over the last 30 minutes to 2 hours — say so only if it fits the narration; the rank numbers (#1, #2…) are visible on the cards.

## Submission checklist (Superteam Earn, before 15 Dec 23:59 UTC)

- [x] Live demo link — https://tailscout-tau.vercel.app (Vercel free, no card)
- [x] Public repo — https://github.com/CrypJoHub/tailscout
- [x] README: setup steps, .env.example, CoinGecko API + Solana sections, "Data by CoinGecko API" attribution
- [x] Market alerts live — verified on the site 2 Dec (4 latent-heat alerts returning, 🔔 button with badge)
- [ ] Demo video (this script) — record + upload, ≤ 3 min
- [x] README refresh — done 2 Dec (15:47 WAT): line 79 no longer says "volume bars" (removed 2 Dec); docs/chart.png swapped for the floating-chart capture (smooth line, gradient fill, no bars) and docs/search.png swapped for the search-isolation capture (feed gone, only the scouted token, Clear button). Old images kept at shots/chart-old-volume-bars.png and shots/search-old-pinned-above-feed.png. Still open: docs/feed.png (1 Dec, night mode, "20 tokens scored", no photos) still predates the Top 25 feed and the photo-first cards — it needs one fresh capture showing a real token photo (the 11:08 token-images shots only show initial-circle fallbacks, so they can't stand in).
- [ ] Vercel env key (CoinGecko Analyst key) — still not set on the live site, so holder-concentration data is off live. Optional for the demo, but it lights up the "Why this score?" holder check judges would see. Sethman's call; key never goes in the repo.
- [ ] Superteam Earn submission form itself.

## Status of this draft

Revised 2 Dec 2026 (12:47 WAT) from the live site as it stands after the search-isolation, Top 25 trending feed and market-alerts work landed this morning — the 10:45 WAT draft is superseded; its search shot (token "pinned above the feed") and its missing alerts section were both wrong against the site as it is now.
Nothing recorded yet — needs Sethman's approval on the script, then a capture + narration pass. Touched up 2 Dec (15:47 WAT) for the photo-first cards: the 0:00 feed shot and the alerts shot now note the token photo, and the README-refresh checklist item is marked done (see above).
