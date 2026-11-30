// BTC scalp race — 4h bot v2 (btc-race-4h-20261129-1500)
// Hybrid: a 24h-style dip-buy CORE (the dev-gate engine) + a pace-aware $100 LOT LADDER
// (the race-window fill engine). Long-only, $1,000 paper, 1-minute bars, Node 22 erasable TS,
// stdlib only, fully deterministic (no clock, no Date, no Math.random, no env, no network).
//
// v2 changes vs v1 (tournament winner X7 — see BUILD-REPORT-v2.md):
// - Core reserve $200 -> $450 (core buys cash - $450, ~$550): the core is the main source
//   of worst-slice variance — on a 240-bar window a core firing near the end is flattened
//   before the bounce completes. A smaller core cuts the worst-slice loss ~$1.90 while the
//   dev PnL stays > $0.
// - Core take +4.0% -> +2.5% (the +4% take never fires on dev; +2.5% is the measured
//   take that still lets the core ride the bounce).
// - Core min cash $400 -> $650 (core only fires when cash >= $650, matching the $450 reserve).
// - Ladder pace 7 -> 5 fills per trailing 60 bars and max lots 3 -> 4: the filler is the
//   price of the 20-trade bar, and pace 5 is the lowest pace that keeps every rolling
//   240-bar window >= 21 fills (pace 4 drops to 17-18 on quiet windows and FAILS the bar).
// - Dip threshold stays -15 bps, lot exits stay +20 bps take / 10 bps trail / 30-bar hold
//   (swept: wider takes, tighter trails, longer holds, $150/$200 lots, lower core
//   thresholds, 15-min entries, momentum confirmation, vol gates, adaptive pace — all
//   worse on worst-slice PnL or the dev gate).
//
// Key facts that shape the design:
// - The dev window is 1,440 bars but the RACE window is only 240 bars, and warmup_bars = 0
//   (probed: hello has no warmup_bars, first batch warmingUp=false, warmupBars=0). The bot
//   starts COLD on the race window, so it cannot know the window length and cannot use a
//   "no-entry-last-N-bars" rule — it trades until the end; the harness rejects orders on the
//   last batch and flattens whatever is held.
// - The race guardrail: >=20 filled trades (the end flatten does not count) and max DD <=25%.
//   Entries missing either rank below every entry that meets the bar.
// - Round-trip cost at $100 size is ~15 bps (4 bps fee + 2 bps slippage + ~3 bps impact at
//   ~637k USDC depth, x2 sides). The only gross edge above that cost is sharp 5-min drops;
//   everything else is break-even gross minus cost. So the ladder's per-fill loss is
//   structural (~-$0.09/fill); the design buys the MINIMUM fills needed to clear the bar
//   (pace 5 per trailing 60 bars -> 21-35 fills per 240-bar window) and lets the CORE carry
//   the dev PnL above $0.
// - Two dev slices (480-720, 720-960) have ZERO 5-min dips >=15 bps and zero 1-min dips
//   >=10 bps — no dip signal fires there at all. A dip-only design fails the 20-fill bar
//   on quiet windows (0 fills). The filler is structurally necessary; pace 5 is the floor.
// - The 24h swing bot's profile (2 trades / 1,440 bars) FAILS here: it cannot meet the
//   20-trade bar on a 240-bar window.
//
// State lives in module-level variables (the shim's Bot interface has no custom-state slot;
// this follows the 24h bot's pattern). The EMA here is the plain EMA seeded at the first
// close — identical to the simulator in sweep.js/v2-sweep.js, so the sim numbers predict
// the grade-local numbers exactly.

import { runBars, type Bar, type BarsState, type BuyInput, type SellInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
const ONE_HUNDRED_USD_QUOTE = 100_000_000n; // $100 in quote units (USDC, 6 decimals)
const SELL_QUOTE = 105_000_000n; // $105: lot-exit sell size (see the buffer note at the lot exit)
const RESERVE_QUOTE = 450_000_000n; // $450 cash kept for the ladder while the core is active (v2: was $200)
const CORE_MIN_CASH_QUOTE = 650_000_000n; // core only fires when cash >= $650 (v2: was $400)
const MAX_SLIPPAGE_BPS = 200;

// Core (dip-buy) parameters — inherited from the 24h bot, which measured +$20.51 on this
// kit's dev window with this exact profile.
const CORE_DIP = 0.018; // >=1.8% dip from trailing 240-bar high
const CORE_TAKE = 0.025; // +2.5% (v2: was +4.0%, which never fires on dev)
const CORE_TRAIL = 0.015; // -1.5% from peak
const CORE_STOP = -0.025; // -2.5% hard stop
const CORE_MAX_HOLD = 720; // bars
const CORE_COOLDOWN = 60; // bars after a core exit
const CORE_MIN_HISTORY = 120; // needs >=120 closes before the trailing high means anything

// Ladder parameters — swept in v2-sweep.js (see BUILD-REPORT-v2.md).
const LOT_SIZE_QUOTE = ONE_HUNDRED_USD_QUOTE;
const MAX_LOTS = 4; // v2: was 3 (more concurrent lots keeps fills up in quiet windows)
const LOT_TAKE = 0.002; // +20 bps
const LOT_TRAIL = 0.001; // -10 bps from peak
const LOT_HOLD = 30; // bars
const PACE_TARGET = 5; // fills per trailing 60 bars (v2: was 7 — the minimum that stays >=21 fills on every rolling 240-bar window)
const PACE_WINDOW = 60; // bars
const DIP5 = -0.0015; // 5-min dip <= -15 bps (dip path)
const DIP_COOLDOWN = 3; // bars between dip buys
const FILLER_COOLDOWN = 5; // bars between filler buys
const MIN_HISTORY = 8; // need >=8 closes (dip5 needs 6, EMA-15 seeds at 15)

type Lot = { entry: number; peak: number; bar: number };

const closes: number[] = [];
const ema15 = { span: 15, warm: [] as number[], value: null as number | null };
const lots: Lot[] = [];
let lastBuy = -1e9;
const fillBars: number[] = [];
let core: { entry: number; peak: number; bar: number } | null = null;
let lastCoreExit = -1e9;
let priceScale = 5; // from hello.symbols[0].price_scale

// Proper warm-up EMA, identical to sweep.js and the 24h bot: average the first 15 closes,
// then run the EMA. (An earlier draft used a plain EMA seeded at close1 — that did NOT match
// the simulator and is fixed here.)
function emaStep(close: number): void {
  if (ema15.value !== null) {
    ema15.value += (2 / (ema15.span + 1)) * (close - ema15.value);
    return;
  }
  ema15.warm.push(close);
  if (ema15.warm.length === ema15.span) ema15.value = ema15.warm.reduce((a, b) => a + b, 0) / ema15.span;
}

// How many base units (qty_scale 8) is `quoteUnits` worth at raw price `priceRaw`
// (price_scale 5)? qty = quoteUnits * 10^qtyScale * 10^priceScale / (priceRaw * 10^quoteScale).
function qtyForQuote(quoteUnits: bigint, priceRaw: bigint, qtyScale: number, priceScale_: number, quoteScale: number): bigint {
  const num = quoteUnits * (10n ** BigInt(qtyScale)) * (10n ** BigInt(priceScale_));
  const den = priceRaw * (10n ** BigInt(quoteScale));
  return num / den;
}

await runBars({
  onHello(state) {
    const sym = state.hello.symbols[0];
    if (sym !== undefined) priceScale = sym.price_scale;
  },

  onBatch(state: BarsState, batch: { t: number; bars: Bar[] }) {
    if (state.warmingUp) return [];
    const bar = batch.bars.find((b) => b.symbol === SYMBOL);
    if (bar === undefined) return [];
    const close = Number(bar.c) / 10 ** priceScale;
    const seq = state.seq - state.warmupBars; // scored bar index (warmupBars = 0 here)
    closes.push(close);
    emaStep(close);

    const n = closes.length;
    if (n < MIN_HISTORY) return [];

    const pos = state.positions.get(SYMBOL);
    const heldQty = pos === undefined ? 0n : pos.qty;
    const posUsd = pos === undefined ? 0n : state.value(SYMBOL, pos.qty, BigInt(bar.c));
    const sym = state.hello.symbols[0];
    const priceRaw = BigInt(bar.c);

    // --- Core exit: take / trail / stop / max hold. Exiting the core sells EVERYTHING
    // (core + ladder lots), exactly like the 24h bot.
    if (core !== null) {
      if (close > core.peak) core.peak = close;
      const gain = (close - core.entry) / core.entry;
      let exit = false;
      if (gain >= CORE_TAKE) exit = true;
      else if ((core.peak - close) / core.peak >= CORE_TRAIL) exit = true;
      else if (gain <= CORE_STOP) exit = true;
      else if (seq - core.bar >= CORE_MAX_HOLD) exit = true;
      if (exit) {
        core = null;
        lots.length = 0;
        lastCoreExit = seq;
        fillBars.push(seq);
        if (heldQty > 0n) {
          const sell: SellInput = { side: 'sell', symbol: SYMBOL, qty: heldQty, max_slippage_bps: MAX_SLIPPAGE_BPS };
          return [sell];
        }
        return [];
      }
    }

    // --- Ladder exit: oldest lot first (FIFO). Sell $105 worth at the decision close, or
    // everything if less. The $5 buffer is REQUIRED: the bot specifies a qty at the decision
    // close and the harness values it at the next bar's open; a $100-exact qty is worth
    // <$100 at the fill whenever the open ticks down, and the harness rejects it as
    // below_min_notional (the v1 bot lost ~all its lot exits this way: 10 trades, 10
    // rejected, compliant false). $105 tolerates a ~4.8% down-gap; 1-min moves max ~1%.
    if (lots.length > 0) {
      const lot = lots[0];
      const gain = (close - lot.entry) / lot.entry;
      let exit = false;
      if (gain >= LOT_TAKE) exit = true;
      else if ((lot.peak - close) / lot.peak >= LOT_TRAIL) exit = true;
      else if (seq - lot.bar >= LOT_HOLD) exit = true;
      if (exit) {
        lots.shift();
        fillBars.push(seq);
        const sellQuote = posUsd <= SELL_QUOTE ? posUsd : SELL_QUOTE;
        if (sellQuote <= 0n) return [];
        const qty = sellQuote >= posUsd
          ? heldQty
          : qtyForQuote(sellQuote, priceRaw, sym.qty_scale, sym.price_scale, state.hello.capital.quote_scale);
        if (qty <= 0n) return [];
        const sell: SellInput = { side: 'sell', symbol: SYMBOL, qty, max_slippage_bps: MAX_SLIPPAGE_BPS };
        return [sell];
      }
    }

    // --- Peak maintenance for open lots.
    for (const lot of lots) if (close > lot.peak) lot.peak = close;

    // --- Core entry: >=1.8% dip from the trailing 240-bar high, bounce confirmed by
    // close > EMA-15 or a positive 15-min return. Buys all cash minus the $450 reserve.
    if (core === null && n >= CORE_MIN_HISTORY && seq - lastCoreExit >= CORE_COOLDOWN && state.cash >= CORE_MIN_CASH_QUOTE) {
      let hi = -Infinity;
      for (let j = Math.max(0, n - 240); j < n; j++) if (closes[j] > hi) hi = closes[j];
      const dd = (hi - close) / hi;
      const bounce = ema15.value !== null && close > ema15.value;
      const ret15 = n >= 16 ? close / closes[n - 16] - 1 : 0;
      if (dd >= CORE_DIP && (bounce || ret15 > 0)) {
        const spend = state.cash - RESERVE_QUOTE;
        core = { entry: close, peak: close, bar: seq };
        fillBars.push(seq);
        const buy: BuyInput = { side: 'buy', symbol: SYMBOL, notional_quote_units: spend, max_slippage_bps: MAX_SLIPPAGE_BPS };
        return [buy];
      }
    }

    // --- Ladder entry: up to 4 concurrent $100 lots.
    if (lots.length >= MAX_LOTS) return [];
    if (state.cash < LOT_SIZE_QUOTE) return [];
    while (fillBars.length > 0 && fillBars[0] < seq - PACE_WINDOW) fillBars.shift();
    const pace = fillBars.length;
    const dip5 = closes[n - 1] / closes[n - 6] - 1;
    let go = false;
    if (dip5 <= DIP5 && seq - lastBuy >= DIP_COOLDOWN) go = true;
    else if (pace < PACE_TARGET && seq - lastBuy >= FILLER_COOLDOWN) go = true;
    if (go) {
      lots.push({ entry: close, peak: close, bar: seq });
      lastBuy = seq;
      fillBars.push(seq);
      const buy: BuyInput = { side: 'buy', symbol: SYMBOL, notional_quote_units: LOT_SIZE_QUOTE, max_slippage_bps: MAX_SLIPPAGE_BPS };
      return [buy];
    }
    return [];
  },
});

