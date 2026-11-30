# BTC scalp race — 4h bot

[![make.fun · btc-race-4h-20261129-1500](https://make.fun/badge/btc-race-4h-20261129-1500.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)
[![rank](https://make.fun/badge/btc-race-4h-20261129-1500/JakeSullyID/btc-race-4h/rank.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)
[![reward](https://make.fun/badge/btc-race-4h-20261129-1500/JakeSullyID/btc-race-4h/reward.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)

A trading bot for the make.fun bounty **btc-race-4h-20261129-1500** ("BTC scalp race on
1-minute bars: race a trading bot live for 4 hours"). Long-only, $1,000 paper, 1-minute
bars, Node 22 erasable TypeScript, stdlib only, fully deterministic.

## Design

A hybrid of two engines:

1. **Dip-buy core** (the dev-gate engine, inherited from the 24h bot): after a ≥1.8% dip from
   the trailing 240-bar high, buy all cash minus a $200 reserve once the dip shows a bounce
   (close above EMA-15, or the 15-min return turns positive). Exit on +4.0% take, 1.5%
   trailing stop, −2.5% hard stop, or a 720-bar max hold. The core is what pushes the dev
   PnL above $0.
2. **Pace-aware $100 lot ladder** (the race-window fill engine): up to 3 concurrent $100
   lots. A lot is bought on a sharp 5-min dip (≤ −15 bps) or, when the trailing-60-bar fill
   pace is behind the target of 7, on a filler schedule (5-bar cooldown). Each lot exits on
   +20 bps take, 10 bps trailing stop, or a 30-bar max hold. Lot exits sell **$105** worth
   (not $100): the bot specifies a qty at the decision close and the harness values it at
   the next bar's open, so a $100-exact qty is worth <$100 at the fill whenever the open
   ticks down and gets rejected as `below_min_notional`. The $5 buffer tolerates a ~4.8%
   down-gap (1-min moves max ~1%).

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
  (~−$0.05/fill) and the design buys the *minimum* fills needed to clear the bar.

## Verified numbers (grade-local, `--driver process`, 3 runs, byte-identical action logs)

| Metric | Dev window (1,440 bars) |
| --- | --- |
| Net PnL | **+$4.37** (+0.44%) |
| Trades (filled orders) | **188** |
| Rejected | **0** |
| Win rate | 27.3% |
| Max drawdown | 1.40% |
| Fees | $8.15 |
| Guardrails | trades_ok ✓, drawdown_ok ✓, **compliant ✓** |
| action_log_sha256 | `926b1e9bd8aa52f1…` (identical across 3 runs) |

Race-window proxies (cold 240-bar slices of dev): **28–39 fills** (min 28, all ≥20),
PnL −$0.59 to −$4.37 per slice, max drawdown ≤0.51%. Drifted variants: up +2% → +$0.59,
down −2% → −$6.90, flat (range halved) → −$2.16, volatile (range ×1.5) → −$3.46.
Max drawdown ≤0.69% in every tested regime — far below the 25% guardrail.

Honest expectation for the unseen race window: the bot meets the 20-trade bar with margin
in every tested regime, and its race PnL is typically slightly negative (−$1 to −$4.50)
unless a ≥1.8% dip fires the core (+$10–20 upside) or a strong up-drift. It ranks by PnL
among bar-meeting entries; the offline-DP entries that dominate the dev board bleed on
unseen windows, so a small negative can still place.

## Files

- `main.ts` — the bot (runBars shim, `vendor/makefun-bars.ts`)
- `vendor/makefun-bars.ts` — kit SDK shim (byte-identical to the 4h kit's `sdk/makefun-bars.ts`,
  sha256 `9677370b0ab7e759c486a929afc95a11fb0fb32c7ec37053d3ebabd426aec5c8`)
- `LICENSE` — MIT

Full design, sweeps, and rejected ideas: see `../BUILD-REPORT.md`.
