# BTC scalp race — 4h bot v2

[![make.fun · btc-race-4h-20261129-1500](https://make.fun/badge/btc-race-4h-20261129-1500.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)
[![rank](https://make.fun/badge/btc-race-4h-20261129-1500/JakeSullyID/btc-race-4h/rank.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)
[![reward](https://make.fun/badge/btc-race-4h-20261129-1500/JakeSullyID/btc-race-4h/reward.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)

A trading bot for the make.fun bounty **btc-race-4h-20261129-1500** ("BTC scalp race on
1-minute bars: race a trading bot live for 4 hours"). Long-only, $1,000 paper, 1-minute
bars, Node 22 erasable TypeScript, stdlib only, fully deterministic.

This is v2. v1 (dev +$4.37, 188 trades) met the 20-trade bar but its race-window proxies
were typically slightly negative (−$0.59 to −$4.37 per cold 240-bar slice) — too thin to
rank. v2 trades dev margin for race-window robustness: worst slice −$4.37 → −$2.50,
mean slice −$2.38 → −$1.95, while dev stays positive (+$0.87).

## Design

A hybrid of two engines:

1. **Dip-buy core** (the dev-gate engine, inherited from the 24h bot): after a ≥1.8% dip from
   the trailing 240-bar high, buy all cash minus a **$450 reserve** (v1: $200) once the dip
   shows a bounce (close above EMA-15, or the 15-min return turns positive). Exit on +2.5%
   take (v1: +4.0%, which never fired on dev), 1.5% trailing stop, −2.5% hard stop, or a
   720-bar max hold. The core is what pushes the dev PnL above $0 — and, at $800 size, it
   was also the main source of worst-slice variance: a core firing near the end of a
   240-bar window is flattened before the bounce completes. Shrinking it to ~$550 cuts
   the worst-slice loss by ~$1.90.
2. **Pace-aware $100 lot ladder** (the race-window fill engine): up to **4 concurrent $100
   lots** (v1: 3). A lot is bought on a sharp 5-min dip (≤ −15 bps) or, when the trailing-60-bar
   fill pace is behind the target of **5** (v1: 7), on a filler schedule (5-bar cooldown).
   Each lot exits on +20 bps take, 10 bps trailing stop, or a 30-bar max hold. Lot exits sell
   **$105** worth (not $100): the bot specifies a qty at the decision close and the harness
   values it at the next bar's open, so a $100-exact qty is worth <$100 at the fill whenever
   the open ticks down and gets rejected as `below_min_notional`. The $5 buffer tolerates a
   ~4.8% down-gap (1-min moves max ~1%).

## Why this shape

- The race window is only **240 bars** and `warmup_bars = 0` (probed: no warm-up batches),
  so the bot starts cold and cannot use a "no-entry-last-N-bars" rule — it trades until
  the end; the harness rejects last-batch orders and flattens whatever is held.
- The race guardrail is **≥20 filled trades** (the end flatten does not count) and
  **max drawdown ≤25%**. The 24h swing bot's profile (2 trades / 1,440 bars) cannot meet
  the 20-trade bar on a 240-bar window.
- Round-trip cost at $100 size is ~15 bps (4 bps fee + 2 bps slippage + ~3 bps impact at
  ~637k USDC depth). The only gross edge above that cost is sharp 5-min drops; everything
  else is break-even gross minus cost. So the ladder's per-fill loss is structural
  (~−$0.09/fill) and the design buys the *minimum* fills needed to clear the bar.
- Two dev slices (480–720, 720–960) have **zero** 5-min dips ≥15 bps and zero 1-min dips
  ≥10 bps — no dip signal fires there at all. A dip-only design fails the 20-fill bar on
  quiet windows (0 fills in both). The filler is structurally necessary; pace 5 is the
  floor (pace 4 drops to 17–18 fills on rolling 240-bar windows and FAILS the bar).
- Bigger lots do not help: $150/$200 lots (including $150/$200 dip-only lots with $100
  filler) made dev negative and the worst slice worse — impact cost grows with size and
  the dip edge does not scale.

## Verified numbers (grade-local, `--driver process`, 3 runs, byte-identical action logs)

| Metric | Dev window (1,440 bars) |
| --- | --- |
| Net PnL | **+$0.87** (+0.09%) |
| Trades (filled orders) | **163** |
| Rejected | **0** |
| Win rate | 25.0% |
| Max drawdown | 1.10% |
| Fees | $6.91 |
| Guardrails | trades_ok ✓, drawdown_ok ✓, **compliant ✓** |
| action_log_sha256 | `9ab8b71f17438e03965bf5dae8104288658b6cb207f673690e4ec0ef3ce44562` (identical across 3 runs; L1 regrade reproduced byte for byte) |

Race-window proxies (cold 240-bar slices of dev): **24–35 fills** (min 24, all ≥20;
min 21 fills on any rolling 240-bar window), PnL −$1.50 to −$2.50 per slice
(worst −$2.50, mean −$1.95), max drawdown ≤0.35% per slice. Drifted variants of the
quiet slice: up +2% → +$0.64, up +3% → +$0.45, flat (range halved) → −$1.60,
volatile (range ×1.5) → −$3.36, down −2% → −$5.06, down −3% → −$7.62 (the core fires
into the falling drift at bar 705/240 and is flattened at a loss — the true worst case).

Honest expectation for the unseen race window: the bot meets the 20-trade bar with margin
in every tested regime (min 21 fills rolling), and its race PnL is typically −$1.50 to
−$2.50 unless a ≥1.8% dip fires the core early enough to ride the bounce, or a strong
up-drift. It ranks by PnL among bar-meeting entries; the offline-DP entries that dominate
the dev board bleed on unseen windows, so a small negative can still place.

## Files

- `main.ts` — the bot (runBars shim, `vendor/makefun-bars.ts`)
- `vendor/makefun-bars.ts` — kit SDK shim (byte-identical to the 4h kit's `sdk/makefun-bars.ts`)
- `LICENSE` — MIT

Full design, multi-model tournament, sweeps, and rejected ideas are documented in the build report accompanying the submission bundle.
