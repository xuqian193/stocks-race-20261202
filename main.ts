// Trend rider with a dip-buying sleeve, trading four tokenized stocks
// (NVDAX, QQQX, SPYX, TSLAX) against USDC on 1-minute bars, long only,
// from $1,000 of paper money.
//
// Every choice comes from bar closes only, with exact integer math, no clock
// and no randomness: two runs on the same bars answer alike, order for order.
//
// Design, per asset:
//  1. Core rider (NVDAX and TSLAX only, the two assets whose 1-minute
//     volatility is large enough to clear the ~37 bps round-trip cost).
//     It buys half its target, 50% of equity, when the 45-bar log return
//     first reaches +50 bps, then tops up to the full target when the same
//     return reaches +90 bps, so a weak blip only ever puts half the money
//     in. It exits the whole core tranche when the close falls 120 bps
//     below the peak close seen since entry, and it waits 720 bars after an
//     exit before it may enter again, so a fading bounce cannot suck it
//     straight back in. QQQX and SPYX never run a core: their whole dev
//     range is 183 and 86 bps, too small to pay for a core round trip.
//  2. Sleeve (all four assets, $100 lots, at most 1 open per asset). It
//     buys a lot when the close sits a set distance below its 60-bar high
//     and the 15-bar return is negative: NVDAX 100 bps with a 5-bar bounce
//     confirmation, TSLAX and QQQX 60 bps, SPYX 40 bps. It sells that lot
//     at its take-profit above entry (NVDAX +80, TSLAX and QQQX +120,
//     SPYX +40 bps), or 60 bps below its own peak, or 150 bps below its
//     entry. The sleeve keeps trading through long core holds and quiet
//     stretches, which is what keeps the trade count healthy.
//
// Quantities come from the harness fill reports, keyed by client_id, never
// from an estimate: a buy sets its tranche quantity from the fill, a
// rejected buy deletes its tranche, a rejected sell restores it. A
// state.positions check at the top of each batch is the backstop.
//
// Thresholds are integer ratios, never floats: a log return of +50 bps over
// 45 bars means close[i] / close[i-45] >= exp(0.005) = 1.0050125..., tested
// here with cross multiplication against 1005013 / 1000000. Same for +90
// bps (1009041). Pullbacks, trails, take-profits and stops are plain bps
// ratios on closes. A price is in 1e-7 USDC units and a quantity in 1e-8
// units, so a quantity worth `spend` quote units at `price` is
// spend * 10^9 / price, and a quantity is worth qty * price / 10^9.

import { runBars, type OrderInput } from './vendor/makefun-bars.ts';

const SYMS = ['NVDAX', 'QQQX', 'SPYX', 'TSLAX'];
const SLIPPAGE_BPS = 200;
const MIN_BUY = 100000000n;
const MIN_SELL_VALUE = 1000000n;
const MAX_ORDERS = 14;
const RET_DEN = 1000000n;
const RET50 = 1005013n;
const RET90 = 1009041n;

function valueOf(qty: bigint, price: bigint): bigint {
  return (qty * price) / 1000000000n;
}

function qtyForValue(spend: bigint, price: bigint): bigint {
  return (spend * 1000000000n + price - 1n) / price;
}

function min3(a: bigint, b: bigint, c: bigint): bigint {
  let m = a < b ? a : b;
  if (c < m) m = c;
  return m;
}

interface Lot {
  qty: bigint;
  entry: bigint;
  peak: bigint;
  bar: number;
}

interface Pending {
  kind: string;
  sym: string;
  lot: Lot | null;
  qtyBefore: bigint;
  stageBefore: number;
  peakBefore: bigint;
  exitBefore: number;
}

interface Cfg {
  coreOn: boolean;
  coreTrail: number;
  corePct: bigint;
  coreCd: number;
  slDip: number;
  slTake: number;
  slTrail: number;
  slStop: number;
  slConfirm: boolean;
}

function cfgOf(sym: string): Cfg {
  if (sym === 'NVDAX') {
    return { coreOn: true, coreTrail: 120, corePct: 5000n, coreCd: 720, slDip: 100, slTake: 80, slTrail: 60, slStop: 150, slConfirm: true };
  }
  if (sym === 'TSLAX') {
    return { coreOn: true, coreTrail: 120, corePct: 5000n, coreCd: 720, slDip: 60, slTake: 120, slTrail: 60, slStop: 150, slConfirm: false };
  }
  if (sym === 'QQQX') {
    return { coreOn: false, coreTrail: 120, corePct: 5000n, coreCd: 720, slDip: 60, slTake: 120, slTrail: 60, slStop: 150, slConfirm: false };
  }
  return { coreOn: false, coreTrail: 120, corePct: 5000n, coreCd: 720, slDip: 40, slTake: 40, slTrail: 60, slStop: 150, slConfirm: false };
}

interface Asset {
  sym: string;
  tag: string;
  cfg: Cfg;
  coreQty: bigint;
  coreStage: number;
  corePeak: bigint;
  lastCoreExit: number;
  lots: Lot[];
  lastSleeveBuy: number;
  nCore: number;
  nCorex: number;
  nSl: number;
  nSlx: number;
}

const assets: Asset[] = [];
for (const sym of SYMS) {
  assets.push({
    sym: sym,
    tag: sym.slice(0, 1),
    cfg: cfgOf(sym),
    coreQty: 0n,
    coreStage: 0,
    corePeak: 0n,
    lastCoreExit: -1000000,
    lots: [],
    lastSleeveBuy: -1000000,
    nCore: 0,
    nCorex: 0,
    nSl: 0,
    nSlx: 0,
  });
}

const closes = new Map<string, (bigint | null)[]>();
for (const sym of SYMS) closes.set(sym, []);
const pending = new Map<string, Pending>();

function retGe(sym: string, i: number, n: number, num: bigint): boolean {
  if (i < n) return false;
  const cs = closes.get(sym);
  if (cs === undefined) return false;
  const now = cs[i];
  const then = cs[i - n];
  if (now === null || now === undefined || then === null || then === undefined) return false;
  return now * RET_DEN >= then * num;
}

function rollingHigh(sym: string, i: number, w: number): bigint | null {
  const cs = closes.get(sym);
  if (cs === undefined) return null;
  let hi: bigint | null = null;
  for (let k = i - w; k <= i; k++) {
    if (k < 0) continue;
    const c = cs[k];
    if (c === null || c === undefined) continue;
    if (hi === null || c > hi) hi = c;
  }
  return hi;
}

await runBars({
  onBatch(state, batch) {
    const i = state.seq;
    for (const a of assets) {
      const bar = batch.bars.find((b) => b.symbol === a.sym);
      const row = closes.get(a.sym);
      if (row !== undefined) row[i] = bar === undefined ? null : BigInt(bar.c);
    }

    // Fold the previous batch's fills in first: exact quantities, and undo
    // any send-time bookkeeping for an order the market refused.
    for (const fill of batch.fills) {
      const rec = pending.get(fill.client_id);
      if (rec === undefined) continue;
      pending.delete(fill.client_id);
      const a = assets.find((x) => x.sym === rec.sym);
      if (a === undefined) continue;
      if (fill.status === 'filled') {
        if (fill.side === 'buy') {
          if (rec.kind === 'core') {
            a.coreQty = BigInt(fill.qty);
          } else if (rec.kind === 'coretop') {
            a.coreQty = rec.qtyBefore + BigInt(fill.qty);
          } else if (rec.lot !== null) {
            rec.lot.qty = BigInt(fill.qty);
          }
        }
      } else if (fill.side === 'buy') {
        if (rec.kind === 'core') {
          a.coreQty = 0n;
          a.coreStage = 0;
          a.corePeak = 0n;
        } else if (rec.kind === 'coretop') {
          a.coreQty = rec.qtyBefore;
        } else if (rec.lot !== null) {
          a.lots = a.lots.filter((l) => l !== rec.lot);
        }
      } else {
        if (rec.kind === 'corex') {
          a.coreQty = rec.qtyBefore;
          a.coreStage = rec.stageBefore;
          a.corePeak = rec.peakBefore;
          a.lastCoreExit = rec.exitBefore;
        } else if (rec.kind === 'sleevex' && rec.lot !== null) {
          a.lots.push(rec.lot);
        }
      }
    }

    if (state.warmingUp) return [];

    // Backstop: reconcile tracked quantities with the account. Attribute
    // any difference to the core, unless an order for the asset is pending.
    for (const a of assets) {
      const pos = state.positions.get(a.sym);
      const actual = pos === undefined ? 0n : pos.qty;
      let sleeveQty = 0n;
      for (const lot of a.lots) sleeveQty += lot.qty;
      const tracked = a.coreQty + sleeveQty;
      let hasPending = false;
      for (const rec of pending.values()) {
        if (rec.sym === a.sym) hasPending = true;
      }
      if (tracked !== actual && !hasPending) {
        const rest = actual - sleeveQty;
        a.coreQty = rest > 0n ? rest : 0n;
        if (a.coreQty === 0n) {
          a.coreStage = 0;
          a.corePeak = 0n;
        }
      }
    }

    const orders: OrderInput[] = [];
    let spent = 0n;

    // Exits first, in symbol order: core trailing stop, then sleeve exits.
    for (const a of assets) {
      const row = closes.get(a.sym);
      if (row === undefined) continue;
      const close = row[i];
      if (close === null || close === undefined) continue;
      const pos = state.positions.get(a.sym);
      const actual = pos === undefined ? 0n : pos.qty;
      if (a.coreQty > 0n && a.coreStage > 0) {
        if (close > a.corePeak) a.corePeak = close;
        const trail = BigInt(a.cfg.coreTrail);
        if (close * 10000n < a.corePeak * (10000n - trail)) {
          const v = valueOf(a.coreQty, close);
          if (v >= MIN_SELL_VALUE || a.coreQty === actual) {
            a.nCorex += 1;
            const cid = a.tag + 'x' + String(a.nCorex);
            pending.set(cid, { kind: 'corex', sym: a.sym, lot: null, qtyBefore: a.coreQty, stageBefore: a.coreStage, peakBefore: a.corePeak, exitBefore: a.lastCoreExit });
            orders.push({ side: 'sell', symbol: a.sym, qty: a.coreQty, max_slippage_bps: SLIPPAGE_BPS, client_id: cid });
            a.lastCoreExit = i;
            a.coreQty = 0n;
            a.coreStage = 0;
            a.corePeak = 0n;
          }
        }
      }
      const keep: Lot[] = [];
      for (const lot of a.lots) {
        if (close > lot.peak) lot.peak = close;
        let sell = false;
        if (close * 10000n >= lot.entry * (10000n + BigInt(a.cfg.slTake))) {
          sell = true;
        } else if (close * 10000n < lot.peak * (10000n - BigInt(a.cfg.slTrail))) {
          sell = true;
        } else if (close * 10000n < lot.entry * (10000n - BigInt(a.cfg.slStop))) {
          sell = true;
        }
        if (sell) {
          const v = valueOf(lot.qty, close);
          if (v >= MIN_SELL_VALUE || lot.qty === actual) {
            a.nSlx += 1;
            const cid = a.tag + 'y' + String(a.nSlx);
            pending.set(cid, { kind: 'sleevex', sym: a.sym, lot: lot, qtyBefore: 0n, stageBefore: 0, peakBefore: 0n, exitBefore: 0 });
            orders.push({ side: 'sell', symbol: a.sym, qty: lot.qty, max_slippage_bps: SLIPPAGE_BPS, client_id: cid });
          } else {
            keep.push(lot);
          }
        } else {
          keep.push(lot);
        }
      }
      a.lots = keep;
    }

    // Core entries next, in symbol order: staged momentum, cash priority
    // over the sleeve.
    for (const a of assets) {
      if (orders.length >= MAX_ORDERS) break;
      if (!a.cfg.coreOn) continue;
      const row = closes.get(a.sym);
      if (row === undefined) continue;
      const close = row[i];
      if (close === null || close === undefined) continue;
      if (a.coreStage >= 2) continue;
      if (i - a.lastCoreExit < a.cfg.coreCd) continue;
      const equity = state.equity;
      const target = (a.cfg.corePct * equity) / 10000n;
      const pos = state.positions.get(a.sym);
      const actual = pos === undefined ? 0n : pos.qty;
      const held = valueOf(actual, close);
      const room = ((5000n * equity) / 10000n) - held;
      const cashLeft = state.cash - spent;
      if (a.coreStage === 0 && retGe(a.sym, i, 45, RET50)) {
        const want = (target * 500n) / 1000n;
        const amt = min3(want, cashLeft, room);
        if (amt >= MIN_BUY) {
          a.nCore += 1;
          const cid = a.tag + 'c' + String(a.nCore);
          pending.set(cid, { kind: 'core', sym: a.sym, lot: null, qtyBefore: a.coreQty, stageBefore: a.coreStage, peakBefore: a.corePeak, exitBefore: a.lastCoreExit });
          orders.push({ side: 'buy', symbol: a.sym, notional_quote_units: amt, max_slippage_bps: SLIPPAGE_BPS, client_id: cid });
          a.coreStage = 1;
          a.corePeak = close;
          spent += amt;
        }
      } else if (a.coreStage === 1 && retGe(a.sym, i, 45, RET90)) {
        const cur = valueOf(a.coreQty, close);
        const want = target - cur;
        const amt = min3(want, cashLeft, room);
        if (amt >= MIN_BUY) {
          a.nCore += 1;
          const cid = a.tag + 't' + String(a.nCore);
          pending.set(cid, { kind: 'coretop', sym: a.sym, lot: null, qtyBefore: a.coreQty, stageBefore: a.coreStage, peakBefore: a.corePeak, exitBefore: a.lastCoreExit });
          orders.push({ side: 'buy', symbol: a.sym, notional_quote_units: amt, max_slippage_bps: SLIPPAGE_BPS, client_id: cid });
          a.coreStage = 2;
          spent += amt;
        }
      }
    }

    // Sleeve entries last: dip buys, one lot per asset at a time.
    for (const a of assets) {
      if (orders.length >= MAX_ORDERS) break;
      const row = closes.get(a.sym);
      if (row === undefined) continue;
      const close = row[i];
      if (close === null || close === undefined) continue;
      if (a.lots.length >= 1) continue;
      if (i - a.lastSleeveBuy < 30) continue;
      const hi = rollingHigh(a.sym, i, 60);
      if (hi === null) continue;
      const dipOk = close * 10000n <= hi * (10000n - BigInt(a.cfg.slDip));
      let negOk = true;
      if (i >= 15) {
        const c15 = row[i - 15];
        negOk = c15 === null || c15 === undefined ? false : close < c15;
      }
      let confirmOk = true;
      if (a.cfg.slConfirm) {
        if (i < 5) {
          confirmOk = false;
        } else {
          const c5 = row[i - 5];
          confirmOk = c5 !== null && c5 !== undefined && close > c5;
        }
      }
      if (dipOk && negOk && confirmOk) {
        const pos = state.positions.get(a.sym);
        const actual = pos === undefined ? 0n : pos.qty;
        const held = valueOf(actual, close);
        const room = ((5000n * state.equity) / 10000n) - held;
        const cashLeft = state.cash - spent;
        const amt = min3(100000000n, cashLeft, room);
        if (amt >= MIN_BUY) {
          a.nSl += 1;
          const cid = a.tag + 's' + String(a.nSl);
          const lot: Lot = { qty: 0n, entry: close, peak: close, bar: i };
          pending.set(cid, { kind: 'sleeve', sym: a.sym, lot: lot, qtyBefore: 0n, stageBefore: 0, peakBefore: 0n, exitBefore: 0 });
          a.lots.push(lot);
          a.lastSleeveBuy = i;
          orders.push({ side: 'buy', symbol: a.sym, notional_quote_units: amt, max_slippage_bps: SLIPPAGE_BPS, client_id: cid });
          spent += amt;
        }
      }
    }

    return orders;
  },
});
