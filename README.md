[![make.fun · btc-race-4h-20261201-1000](https://make.fun/badge/btc-race-4h-20261201-1000.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)
[![rank](https://make.fun/badge/btc-race-4h-20261201-1000/toirant/btc-race-4h-20261201-1000/rank.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)
[![reward](https://make.fun/badge/btc-race-4h-20261201-1000/toirant/btc-race-4h-20261201-1000/reward.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)

# Dip Rider 4h — a cbBTC core-plus-scalp bot for the BTC 4-hour race

[Race a BTC trading bot live for 4 hours](https://make.fun/bounty/btc-race-4h-20261201-1000) — $100 prize pool, top 50 net PnLs share it (1st $20). Entries close Tue Dec 2 2026 10:00 UTC, race runs 10:15–14:15 UTC.

## Strategy

Most of the money rides the trend, a small satellite scalps the noise:

- **Core ($700):** buys on the first tradeable bar and holds to the end of the window, keeping whatever drift the 4 hours carry.
- **Satellite ($300):** buys a $100 chunk whenever the close sits at least 8 bps below the trailing 5-bar high (at most two chunks open). The whole satellite sells when any chunk is 25 bps above its fill, 50 bps below it, or 30 bars old — sold as one order, because a single $100 chunk is worth under the $100 minimum after its buy costs and could never be sold alone.

Buys are $100 — the replay's minimum — because a $100 fill pays about 1 bp of price impact while a full-size fill pays about 13 bps. At 1-minute scale the round trip only works small.

## Why this shape

On the frozen 24h dev window BTC rose ~290 bps while 1-minute noise is ~7.5 bps a minute, so a bot that trades every wiggle pays ~15 bps a round trip and bleeds out, and a bot that only holds never reaches the 20-trade bar. The core captures the drift; the satellite keeps the trade count up at roughly break-even.

## Local dev grade

Graded with the kit CLI (`node cli/makefun.mjs grade-local --kit <kit> --bot <repo> --driver process`) on the frozen 24h dev window (1,440 1-minute bars):

- **Net PnL: +$4.44 USDC**
- **Trades: 175**
- **Max drawdown: 3.5%**

Every 240-bar block of the dev window produced 24–37 trades, comfortably above the 20-trade guardrail. The core is the main driver of the score, so the race result rides the race window's drift.

## Files

- `main.ts` — the bot (Node 22, `agent-fun/bars-replay/v1`, standard library only)
- `vendor/makefun-bars.ts` — byte-identical copy of the kit's SDK shim
- `LICENSE` — MIT
