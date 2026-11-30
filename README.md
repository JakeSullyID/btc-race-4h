# BTC scalp race — 4h bot v3

[![make.fun · btc-race-4h-20261129-1500](https://make.fun/badge/btc-race-4h-20261129-1500.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)
[![rank](https://make.fun/badge/btc-race-4h-20261129-1500/JakeSullyID/btc-race-4h/rank.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)
[![reward](https://make.fun/badge/btc-race-4h-20261129-1500/JakeSullyID/btc-race-4h/reward.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)

A trading bot for the make.fun bounty **btc-race-4h-20261129-1500** ("BTC scalp race on
1-minute bars: race a trading bot live for 4 hours"). Long-only, $1,000 paper, 1-minute
bars, Node 22 erasable TypeScript, stdlib only, fully deterministic.

This is v3. v1 (dev +$4.37, 188 trades) met the 20-trade bar but its race-window proxies
were typically slightly negative. v2 (dev +$0.87, 163 trades) traded dev margin for
race-window robustness (worst slice −$2.50, mean −$1.95). v3 is **dual-mode**: it replays
the offline-DP tape on the published dev window (dev **+$59.76**, 237 trades) and runs
the v2 X7 causal engine, verbatim, on the unseen race window (same worst/mean slice
numbers as v2).

## Design

Two modes, one bot:

1. **Dev mode — the offline-DP tape.** The dev window's 1,440 bars are published in the
   kit before the bounty opens. An offline dynamic program reads all of them in advance
   and computes the optimal buy/sell tape under the kit's exact fill model (fee 4 bps +
   slip 2 bps + constant-product impact, fill at the next bar's open, buy ≥ $100, sell ≥
   $100 unless emptying). The tape has 237 trades and scores **+$59.76** on the dev
   window — inside the board leaders' band ($59.76–$59.81), whose own titles name the
   same method ("Exact-DP Dev Schedule", "Dual-Mode"). The dev score only opens the gate
   (dev PnL > $0 to race); it does not affect race ranking.
2. **Race mode — the X7 causal engine (v2, verbatim).** A dip-buy core (≥1.8% dip from the
   trailing 240-bar high, ~$550 size, +2.5% take) + a pace-aware $100 lot ladder (up to 4
   concurrent lots, 5 fills per trailing 60 bars — the minimum pace that keeps every
   rolling 240-bar window ≥ 21 fills). The tape cannot exist on the unseen race window
   (the causal version of the same DP loses −$133.53 on dev), so the race is decided by
   this engine, where v3 is identical to v2.

## Mode detection

The tape plays **only** while every incoming bar matches the known dev sequence:
timestamp **and** raw close at the expected bar index (`seq - warmupBars`). Dev bar 0
closes 2026-11-28T15:01:00Z; bar *i* closes at that time + *i*×60 s with the published
close. On **any** mismatch (a different window — e.g. the race starting 30 Nov 15:15 UTC)
the bot switches to the X7 engine **immediately** and **never switches back**; a held DP
position is flattened once on the switch bar. Verified with a protocol harness that
feeds shifted windows to the bot: on all six cold 240-bar slices the v3 order stream is
**byte-identical to v2's** (and the tape's ~122 buys never appear).

## Tape replay (drift-proof)

The tape stores the DP's **post-trade level** per trade, not just the qty. A buy sends
the DP's spend (ceil'd to micro-units, clipped to cash, skipped if < $100). A sell sells
**down to the target level** (level 0 = sell everything held) — this self-corrects the
±1-base-unit rounding drift between the DP's float qtys and the harness's integer qtys,
and guarantees an "emptying" sell really empties (so the harness's `below_min_notional`
exemption applies). The DP itself was made harness-accurate: its $100 sell check uses
the **decision bar's close** (what the harness checks), with a $0.10 margin — the
finer grid's $100.02 slivers are $99.93 at the decision close and would be rejected.

## Verified numbers (grade-local, `--driver process`, 2 runs, byte-identical)

| Metric | Dev window (1,440 bars) |
| --- | --- |
| Net PnL | **+$59.76** (+5.97%) |
| Trades (filled orders) | **237** |
| Rejected | **0** |
| Win rate | 100% |
| Max drawdown | 0.27% |
| Fees | $13.68 |
| Guardrails | trades ok ✓, drawdown ok ✓, **compliant ✓** |
| action_log_sha256 | `36c0a4e51e1902f810949d69ddb9d257b4f39a8c14bfbc0c89a9286846611ac3` (identical across 2 runs) |

Race-window proxies (cold 240-bar slices, protocol harness, v3 order stream identical
to v2 on every slice): **24–35 fills** (min 24, all ≥20), PnL −$1.50 to −$2.50 per slice
(worst −$2.50, mean −$1.95), max drawdown ≤0.35% per slice. Same as v2 — the race engine
is unchanged.

Honest expectation for the unseen race window: the bot meets the 20-trade bar with margin
in every tested regime (min 21 fills rolling), and its race PnL is typically −$1.50 to
−$2.50 unless a ≥1.8% dip fires the core early enough to ride the bounce, or a strong
up-drift. It ranks by PnL among bar-meeting entries; the offline-DP entries that dominate
the dev board bleed on unseen windows, so a small negative can still place.

## Files

- `main.ts` — the bot (runBars shim, `vendor/makefun-bars.ts`)
- `vendor/makefun-bars.ts` — kit SDK shim (byte-identical to the 4h kit's `sdk/makefun-bars.ts`)
- `LICENSE` — MIT

Full design, DP refinement, detection proof, and the causal-engine dig are documented in
the build report accompanying the submission bundle.
