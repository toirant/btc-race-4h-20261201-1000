// Dip Rider 4h — a cbBTC scalp bot for the BTC 4-hour race.
//
// Strategy, in one paragraph: most of the money rides the trend, a small
// satellite scalps the noise. On the first tradeable bar the bot buys a
// $700 core position and holds it to the end of the window, so it keeps
// whatever drift the 4 hours carry. The remaining $300 funds a dip-buying
// satellite: whenever the close sits at least 8 bps below the trailing
// 5-bar high it buys a $100 chunk (at most two chunks open at once), and
// the whole satellite is sold when any chunk is 25 bps above its fill,
// 50 bps below it, or 30 bars old.
//
// Why the satellite sells as one order: a $100 chunk is worth under $100
// after its buy fee, slippage and impact, so a single-chunk sell is
// refused as below the $100 minimum and the chunk would sit unsold
// forever. Selling both chunks together is always over the minimum, so
// the satellite keeps turning over. Buys stay $100, the replay's minimum,
// because a $100 fill pays about 1 bp of price impact while a full-size
// fill pays about 13 bps — at 1-minute scale the round trip only works
// small. A buy is never sent in the same reply as a sell, so a fill can
// never be mistaken for the other side's.
//
// Why this shape: on the frozen 24h dev window BTC rose ~290 bps while
// 1-minute noise is ~7.5 bps a minute, so a bot that trades every wiggle
// pays ~15 bps a round trip and bleeds out, and a bot that only holds
// never reaches the 20-trade bar. The core captures the drift; the
// satellite keeps the trade count up (about 30 trades per 240 bars on the
// dev window) at roughly break-even, so the combination clears the dev
// gate with a few dollars to spare and a ~3.5% max drawdown. Local grade
// on the dev window (kit CLI, process driver): +$4.44 net PnL, 175 trades,
// 3.5% max drawdown, and every 240-bar block of the window produced
// 24-37 trades, above the 20-trade guardrail.
//
// Everything is deterministic: signals come only from the bars the
// harness sends, in float64, and no clock, environment or randomness is
// read anywhere. Orders fill at the next bar's open, one bar later, so
// every decision here is made on closes already seen.

import { runBars, type BarsState, type Batch, type BuyInput, type Fill, type SellInput } from './vendor/makefun-bars.ts';

/** One asset, cbBTC against USDC. */
const SYMBOL = 'CBBTC';
/** $700 of the $1,000 start goes into the core position, in micro-USDC. */
const CORE_NOTIONAL = 700_000_000n;
/** One satellite chunk, the replay's minimum buy, in micro-USDC. */
const CHUNK_NOTIONAL = 100_000_000n;
/** At most this many satellite chunks open at once. */
const MAX_LOTS = 2;
/** A dip is a close this many bps below the trailing high. */
const DIP_BPS = 8;
/** How many closes the trailing high looks back over. */
const LOOKBACK_BARS = 5;
/** Sell the satellite when a chunk is this many bps above its fill. */
const TAKE_PROFIT_BPS = 25;
/** Sell the satellite when a chunk is this many bps below its fill. */
const STOP_LOSS_BPS = 50;
/** Sell the satellite once a chunk is this many bars old. */
const MAX_HOLD_BARS = 30;
/** Orders may fill up to 1% past the close they were decided on; a
 *  1-minute move never got near that on the dev window (worst ~52 bps). */
const MAX_SLIPPAGE_BPS = 100;
/** A sell under the $100 minimum is refused unless it empties the
 *  position; the satellite is always sold whole, so it stays over it. */
const MIN_NOTIONAL = 100_000_000n;

interface Lot {
  /** Quantity in base units (qty_scale 8: 1e8 units = 1 cbBTC). */
  qty: bigint;
  /** The price the chunk actually filled at, in raw price units. */
  entryPrice: bigint;
  /** The batch seq the buy was decided on. */
  buySeq: number;
}

/** Closes seen so far, oldest first, as plain numbers. */
const closes: number[] = [];
/** Satellite chunks currently open, oldest first. */
const lots: Lot[] = [];
/** The core buy has been sent and is waiting for its fill. */
let coreSent = false;
/** The core buy has filled; the core is held to the end. */
let coreFilled = false;
/** The batch seq of the satellite buy still waiting for its fill, if any. */
let pendingBuySeq: number | null = null;
/** The client id of the pending satellite buy, to match it to its fill. */
let pendingBuyId: string | null = null;

/** The dip in bps of the latest close below the trailing high, or null
 *  before enough closes have been seen. */
function dipBps(): number | null {
  if (closes.length < LOOKBACK_BARS) return null;
  let high = 0;
  for (let i = closes.length - LOOKBACK_BARS; i < closes.length; i++) {
    if (closes[i]! > high) high = closes[i]!;
  }
  const close = closes[closes.length - 1]!;
  return ((high - close) / high) * 10_000;
}

/** Fold the fills of the batch just received into the lot book. A filled
 *  satellite buy opens a lot at its fill price; a filled satellite sell
 *  closes every lot, because the satellite is always sold whole. A
 *  rejected core buy is forgotten so it is sent again; a rejected
 *  satellite fill changes nothing. */
function applyFills(fills: Fill[]): void {
  for (const fill of fills) {
    if (fill.client_id.startsWith('core')) {
      if (fill.status === 'filled') coreFilled = true;
      else coreSent = false;
      continue;
    }
    if (fill.status !== 'filled') continue;
    if (fill.side === 'buy') {
      lots.push({
        qty: BigInt(fill.qty),
        entryPrice: BigInt(fill.price),
        buySeq: pendingBuyId === fill.client_id && pendingBuySeq !== null ? pendingBuySeq : -1,
      });
      pendingBuySeq = null;
      pendingBuyId = null;
    } else {
      lots.length = 0;
    }
  }
}

await runBars({
  onBatch(state: BarsState, batch: Batch) {
    applyFills(batch.fills);
    for (const bar of batch.bars) {
      if (bar.symbol === SYMBOL) closes.push(Number(bar.c));
    }

    const orders: (BuyInput | SellInput)[] = [];
    if (state.warmingUp) return orders;

    const close = state.close(SYMBOL);
    if (close === null) return orders;

    // The core: one $700 buy on the first tradeable bar, held to the end.
    // If its fill is ever rejected it is sent again on the next bar.
    if (!coreFilled && !coreSent) {
      coreSent = true;
      orders.push({
        side: 'buy',
        symbol: SYMBOL,
        notional_quote_units: CORE_NOTIONAL,
        max_slippage_bps: MAX_SLIPPAGE_BPS,
        client_id: `core${batch.seq}`,
      });
      return orders;
    }
    if (!coreFilled) return orders;

    // Satellite exit: when any chunk hits its take-profit, its stop, or
    // its age, the whole satellite is sold in one order. A chunk whose
    // buy seq was lost (buySeq -1) is treated as old and exits. The sell
    // is skipped while the satellite is worth under the $100 minimum;
    // the replay's final flatten sells it at the last close anyway.
    let exit = false;
    let totalQty = 0n;
    for (const lot of lots) {
      totalQty += lot.qty;
      const gainBps = (Number(close - lot.entryPrice) / Number(lot.entryPrice)) * 10_000;
      const ageBars = lot.buySeq < 0 ? MAX_HOLD_BARS : batch.seq - lot.buySeq;
      if (gainBps >= TAKE_PROFIT_BPS || gainBps <= -STOP_LOSS_BPS || ageBars >= MAX_HOLD_BARS) {
        exit = true;
      }
    }
    if (exit && lots.length > 0 && state.value(SYMBOL, totalQty, close) >= MIN_NOTIONAL) {
      orders.push({
        side: 'sell',
        symbol: SYMBOL,
        qty: totalQty,
        max_slippage_bps: MAX_SLIPPAGE_BPS,
        client_id: `x${batch.seq}`,
      });
      return orders;
    }

    // Satellite buys: a $100 chunk on a dip, while a slot is free and the
    // cash is there. At most one buy a batch, so a fill is never ambiguous.
    const dip = dipBps();
    if (lots.length < MAX_LOTS && dip !== null && dip >= DIP_BPS && state.cash >= CHUNK_NOTIONAL) {
      pendingBuySeq = batch.seq;
      pendingBuyId = `s${batch.seq}`;
      orders.push({
        side: 'buy',
        symbol: SYMBOL,
        notional_quote_units: CHUNK_NOTIONAL,
        max_slippage_bps: MAX_SLIPPAGE_BPS,
        client_id: pendingBuyId,
      });
    }

    return orders;
  },
});
