// Filtered cross-sectional momentum bot for the Solana 1H Bar Paper Sprint
// (Dec 25 Wave 2), competition u-bryanphan-solana-1h-bar-paper-e74995a9.
//
// Idea: every 12 hourly bars, rank the universe by trailing 12-bar return
// and hold the top 3, long only. A symbol is only bought when BOTH its
// 12-bar return and its 3-bar return are positive, so the bot never chases a
// symbol that rallied half a day ago but is already rolling over; when no
// symbol passes both filters it holds cash. Variants graded on the kit's dev
// window: 12/3 lookbacks +$20.06 net PnL (compliant); 24/6 -$325.01; plain
// 24-bar momentum -$268.23; best kit baseline (MACD+CCI) -$20.22. The final
// window is a different 72h forward window, so dev numbers are only a guide.
//
// Determinism: no clock, no environment reads, no randomness, integer math
// only (BigInt cross-multiplied return comparisons), so the two grading runs
// produce identical action logs.
//
// Order timing: sells go out on the rebalance bar and buys on the next
// batch, because a sell's proceeds only land at the next open and can never
// fund a buy in the same reply. Positions that are kept are never resized.
// Buys split available cash evenly across the incoming symbols, each capped
// at caps.max_weight_bps of equity, and nothing is bought below
// fees.min_notional_quote_units.

import {
  BPS,
  runBars,
  type BarsState,
  type BuyInput,
  type OrderInput,
} from './vendor/makefun-bars.ts';

const LOOKBACK = 12; // bars for the momentum ranking
const CONFIRM = 3; // bars for the short-term confirmation filter
const TOP_N = 3; // max positions held
const MAX_SLIPPAGE_BPS = 10_000;

// Latest close per symbol, one entry per batch seen so far (null before a
// symbol's first bar).
const closesBySymbol = new Map<string, (bigint | null)[]>();

// First bar on which a rebalance may happen; set from hello.
let nextRebalanceBar = LOOKBACK;
// Symbols chosen on the last rebalance bar, to buy on this batch now that
// the sells from that bar have filled.
let pendingBuys: string[] | null = null;

/** Open-position slots available: TOP_N, tightened by the venue caps. */
function slots(state: BarsState): number {
  const { caps } = state.hello;
  return Math.min(TOP_N, caps.max_open_positions, caps.max_orders_per_bar);
}

interface Return {
  now: bigint;
  then: bigint;
}

/** Trailing return of `symbol` over `bars` ending at batch `seq`, or null when the window is not full yet. */
function trailingReturn(
  state: BarsState,
  symbol: string,
  seq: number,
  bars: number,
): Return | null {
  const closes = closesBySymbol.get(symbol);
  if (!closes) return null;
  const now = closes[seq];
  const then = closes[seq - bars];
  if (now === null || now === undefined || then === null || then === undefined) return null;
  return { now, then };
}

/** Exact comparison a.now/a.then > b.now/b.then, via cross-multiplication. */
function returnGreater(a: Return, b: Return): boolean {
  return a.now * b.then > b.now * a.then;
}

/**
 * Symbols to hold as of batch `seq`: the best `slots(state)` symbols by
 * 12-bar return among those whose 12-bar and 3-bar returns are both
 * positive, best first.
 */
function pickTargets(state: BarsState, seq: number): string[] {
  const candidates: { symbol: string; momentum: Return }[] = [];
  for (const { symbol } of state.hello.symbols) {
    const longReturn = trailingReturn(state, symbol, seq, LOOKBACK);
    const shortReturn = trailingReturn(state, symbol, seq, CONFIRM);
    if (longReturn === null || shortReturn === null) continue;
    if (longReturn.now <= longReturn.then) continue; // 12-bar return not positive
    if (shortReturn.now <= shortReturn.then) continue; // 3-bar return not positive
    candidates.push({ symbol, momentum: longReturn });
  }
  // Stable sort, so ties keep universe order.
  candidates.sort((a, b) => {
    if (returnGreater(a.momentum, b.momentum)) return -1;
    if (returnGreater(b.momentum, a.momentum)) return 1;
    return 0;
  });
  return candidates.slice(0, slots(state)).map((c) => c.symbol);
}

/** Buy orders for the incoming symbols, splitting cash evenly with the weight cap applied. */
function buildBuys(state: BarsState, symbols: readonly string[]): BuyInput[] {
  const { caps, fees } = state.hello;
  const freeSlots = slots(state) - state.positions.size;
  if (freeSlots <= 0) return [];
  const incoming = symbols
    .filter((s) => !state.positions.has(s) && state.close(s) !== null)
    .slice(0, freeSlots);
  if (incoming.length === 0) return [];
  const evenSplit = state.cash / BigInt(incoming.length);
  const weightCap = (BigInt(caps.max_weight_bps) * state.equity) / BPS;
  const size = evenSplit < weightCap ? evenSplit : weightCap;
  if (size === 0n || size < BigInt(fees.min_notional_quote_units)) return [];
  return incoming.map((symbol) => ({
    side: 'buy',
    symbol,
    notional_quote_units: size,
    max_slippage_bps: MAX_SLIPPAGE_BPS,
  }));
}

await runBars({
  onHello(state) {
    nextRebalanceBar = Math.max(LOOKBACK, state.warmupBars);
  },
  onBatch(state, batch) {
    for (const { symbol } of state.hello.symbols) {
      const closes = closesBySymbol.get(symbol) ?? [];
      closes.push(state.close(symbol));
      closesBySymbol.set(symbol, closes);
    }
    if (pendingBuys !== null) {
      const orders = buildBuys(state, pendingBuys);
      pendingBuys = null;
      return orders;
    }
    if (batch.seq < nextRebalanceBar) return [];
    nextRebalanceBar = batch.seq + LOOKBACK;
    const wanted = pickTargets(state, batch.seq);
    const sells: OrderInput[] = [...state.positions]
      .filter(([symbol]) => !wanted.includes(symbol))
      .map(([symbol, position]) => ({
        side: 'sell',
        symbol,
        qty: position.qty,
        max_slippage_bps: MAX_SLIPPAGE_BPS,
      }));
    if (sells.length === 0) return buildBuys(state, wanted);
    pendingBuys = wanted;
    return sells;
  },
});
