// Branch perp math, mirrored from programs/if_only/src/perp.rs (integer parts are exact).
// Units: USD 6dp, asset size 6dp, prices USD 6dp per whole asset unit.

import { cdf, poolPrice, PoolLike } from "./pmamm";

export const ONE = 1_000_000n;
export const BPS = 10_000n;

const big = (v: any): bigint => (typeof v === "bigint" ? v : BigInt(v.toString()));
const abs = (v: bigint) => (v < 0n ? -v : v);

/** Floor division (toward −∞), as the program's div_floor. */
export function divFloor(a: bigint, b: bigint): bigint {
  const q = a / b;
  return a % b !== 0n && a < 0n !== b < 0n ? q - 1n : q;
}

/** mark = S·(1 + skew/skew_scale) */
export function mark(price: bigint, skew: bigint, skewScale: bigint): bigint {
  return (price * (skewScale + skew)) / skewScale;
}

/** fill = S·(1 + (2·skew + q)/(2·skew_scale)) */
export function fillPrice(price: bigint, skew: bigint, q: bigint, skewScale: bigint): bigint {
  const ss2 = 2n * skewScale;
  return (price * (ss2 + 2n * skew + q)) / ss2;
}

/** skew/skew_scale as a fraction (0.01 = 1%). */
export function premium(skew: bigint, skewScale: bigint): number {
  return Number(skew) / Number(skewScale);
}

export function notional(size: bigint, price: bigint): bigint {
  return (abs(size) * price) / ONE;
}

export type Pos = { size: bigint; entry: bigint };

/** New position and realized pnl after a fill of `q` at `price` (as the program's apply_fill). */
export function applyFill(old: Pos, q: bigint, price: bigint): { pos: Pos; realized: bigint } {
  const newSize = old.size + q;
  if (old.size === 0n || old.size > 0n === q > 0n) {
    const a = abs(old.size) * old.entry + abs(q) * price;
    return { pos: { size: newSize, entry: a / abs(newSize) }, realized: 0n };
  }
  const closed = abs(q) < abs(old.size) ? abs(q) : abs(old.size);
  const dir = old.size > 0n ? 1n : -1n;
  const realized = divFloor(closed * (price - old.entry) * dir, ONE);
  if (newSize === 0n) return { pos: { size: 0n, entry: 0n }, realized };
  if (newSize > 0n === old.size > 0n) return { pos: { size: newSize, entry: old.entry }, realized };
  return { pos: { size: newSize, entry: price }, realized };
}

export function isReducing(oldSize: bigint, newSize: bigint): boolean {
  return newSize === 0n || (newSize > 0n === oldSize > 0n && abs(newSize) <= abs(oldSize));
}

// ---------------------------------------------------------------- shapes (decoded accounts)

export type MarketWorldLike = { skew: any; oiLong: any; oiShort: any; volumeUsd: any; entrySum: any };
export type MarketLike = { assetId: number; skewScale: any; worlds: MarketWorldLike[] };
export type EventLike = PoolLike & {
  kind: number;
  status: number;
  outcome: number;
  nMarkets: number;
  markets: MarketLike[];
  vaultBal: any[];
  /** v4: premium EMA per [world][market] (EMA_SCALE fixed point) and its last update time (0 = not started). */
  emaPrem?: number[][];
  emaTs?: number;
  condAsset?: number;
  condCmp?: number;
  condThreshold?: any;
};
export type AcctLike = { bal: any[]; pos: { size: any; entry: any }[][] };
export type ConfigLike = {
  imBps: number;
  mmBps: number;
  imBpsReality: number;
  mmBpsReality: number;
  takerFeeBps: number;
  maxPremiumBps: number;
  /** v4: time constant of the liquidation premium EMA, seconds (0 = 600). */
  liqEmaSecs?: number;
};

export const KIND_ORACLE = 0;
export const KIND_REALITY = 2;
/** v4: premium EMA fixed point (1e8 = 100%). */
export const EMA_SCALE = 100_000_000n;
export const DEFAULT_LIQ_EMA_SECS = 600;

export function emaTau(cfg: ConfigLike): number {
  return cfg.liqEmaSecs && cfg.liqEmaSecs > 0 ? cfg.liqEmaSecs : DEFAULT_LIQ_EMA_SECS;
}

const i32 = (v: bigint) => (v > 2147483647n ? 2147483647n : v < -2147483648n ? -2147483648n : v);

/** skew/skew_scale in EMA_SCALE fixed point (the program's ema_target). */
export function emaTarget(skew: bigint, skewScale: bigint): bigint {
  return skewScale === 0n ? 0n : i32((skew * EMA_SCALE) / skewScale);
}

/**
 * v4: the time-weighted skew the program will use for market `m` in world `w` if touched at unix time `now`:
 * the stored EMA advanced to `now` with the current skew (perp.rs update_ema + ema_skew).
 */
export function emaSkewAt(event: EventLike, w: number, m: number, now: number, tauSecs = DEFAULT_LIQ_EMA_SECS): bigint {
  const mk = event.markets[m];
  const ss = big(mk.skewScale);
  const skew = big(mk.worlds[w].skew);
  const ts = Number(event.emaTs ?? 0);
  if (!event.emaPrem || ts === 0) return skew;
  let ema = BigInt(event.emaPrem[w][m]);
  const t = Math.floor(now);
  if (t > ts) {
    const dt = BigInt(t - ts);
    const tau = BigInt(Math.max(1, Math.floor(tauSecs)));
    const cur = emaTarget(skew, ss);
    ema = i32(ema + ((cur - ema) * dt) / (dt + tau));
  }
  return (ema * ss) / EMA_SCALE;
}

/** v4: the vault backstop's implicit position in a market-world (skew − Σ size), left by liquidations. */
export function backstopSize(mw: MarketWorldLike): bigint {
  return big(mw.skew) - (big(mw.oiLong) - big(mw.oiShort));
}

/**
 * Old events with a branch market on their own condition asset: while open, fills (and, v4, margin and
 * liquidation values) in that market sit on the world's side of the threshold.
 */
export function clampToCondition(event: EventLike, w: number, m: number, px: bigint): bigint {
  if (event.kind !== KIND_ORACLE || event.status !== 0 || event.condAsset === undefined) return px;
  if (event.markets[m].assetId !== event.condAsset) return px;
  const thr = big(event.condThreshold ?? 0);
  const above = (w === 0) === ((event.condCmp ?? 0) === 0);
  if (above) return px > thr ? px : thr;
  const cap = thr - 1n > 1n ? thr - 1n : 1n;
  return px < cap ? px : cap;
}

export function marginBps(event: { kind: number }, cfg: ConfigLike) {
  return event.kind === KIND_REALITY ? { im: cfg.imBpsReality, mm: cfg.mmBpsReality } : { im: cfg.imBps, mm: cfg.mmBps };
}

/** Oracle prices per event market slot (6dp), e.g. from the Oracle accounts or Hermes. */
export type Prices = bigint[];

export function marketMark(event: EventLike, w: number, m: number, prices: Prices): bigint {
  const mk = event.markets[m];
  return mark(prices[m], big(mk.worlds[w].skew), big(mk.skewScale));
}

export type FillQuote = {
  fill: bigint;
  markBefore: bigint;
  markAfter: bigint;
  notional: bigint;
  fee: bigint;
  /** |fill − mark|/mark in bps; pass at least this as max_slippage_bps. */
  slippageBps: number;
  premiumAfter: number;
  overCap: boolean;
};

/**
 * v3: the worst acceptable fill for trade_v2, from a quoted fill and a tolerance in bps: a buy (q > 0) may fill
 * at most `fill·(1 + bps)`, a sell at least `fill·(1 − bps)`. The tolerance covers oracle moves until the trade
 * lands; a front-run that moves the skew cannot push the fill past it.
 */
export function worstPrice(fill: bigint, q: bigint, toleranceBps: number): bigint {
  const t = BigInt(Math.max(0, Math.round(toleranceBps)));
  if (q > 0n) return (fill * (BPS + t) + BPS - 1n) / BPS;
  const v = (fill * (BPS - (t > BPS ? BPS : t))) / BPS;
  return v > 0n ? v : 0n;
}

/** Quote of `trade(world, m, q)` at oracle price `price`. */
export function quoteFill(event: EventLike, w: number, m: number, q: bigint, price: bigint, cfg: ConfigLike): FillQuote {
  const mk = event.markets[m];
  const ss = big(mk.skewScale);
  const skew = big(mk.worlds[w].skew);
  const newSkew = skew + q;
  const markBefore = mark(price, skew, ss);
  const fill = fillPrice(price, skew, q, ss);
  const n = notional(q, fill);
  const overCap = abs(newSkew) * BPS > BigInt(cfg.maxPremiumBps) * ss && abs(newSkew) > abs(skew);
  return {
    fill,
    markBefore,
    markAfter: mark(price, newSkew, ss),
    notional: n,
    fee: (n * BigInt(cfg.takerFeeBps)) / BPS,
    slippageBps: Number((abs(fill - markBefore) * BPS + markBefore - 1n) / markBefore),
    premiumAfter: premium(newSkew, ss),
    overCap,
  };
}

export type WorldRisk = {
  /** Equity at the price that closes each position now (fill for −size at the current skew): what it can realise. */
  equity: bigint;
  /** Equity at the oracle price (no skew). */
  equityOracle: bigint;
  /** v4: equity on the curve at the time-weighted skew (premium EMA). Liquidation triggers when this < mmEma. */
  equityEma: bigint;
  /** v4: maintenance margin on the EMA-curve notional (the liquidation threshold). */
  mmEma: bigint;
  /** IM and MM on the oracle notional. */
  im: bigint;
  mm: bigint;
  /** Price impact of closing everything from zero skew: Σ notional·|size|/(2·skew_scale). Added to MM. */
  impact: bigint;
  bal: bigint;
  /** equity − bal (exit valuation). */
  upnl: bigint;
  /** Oracle notional. */
  notional: bigint;
  /** notional / equity (0 if flat). */
  leverage: number;
  /** Margin headroom: min(equity − IM, equityOracle − impact − IM, equityEma − IM). Negative = risk-increasing actions fail. */
  free: bigint;
  /** v4: equityEma < mmEma, as the program's liquidate. */
  liquidatable: boolean;
};

/** Exit price of a position of `size` in a market with `skew`: the fill for −size. */
export function exitPrice(price: bigint, skew: bigint, size: bigint, skewScale: bigint): bigint {
  return fillPrice(price, skew, -size, skewScale);
}

/**
 * Equity and margin of an account in world `w`, exactly as the program computes them (perp.rs world_risk,
 * margin_ok, liquidatable). `now` (unix seconds, default the wall clock) advances the premium EMA as the
 * program does on its next touch.
 */
export function worldRisk(event: EventLike, acct: AcctLike, w: number, prices: Prices, cfg: ConfigLike, now = Date.now() / 1000): WorldRisk {
  const { im: imBps, mm: mmBps } = marginBps(event, cfg);
  const tau = emaTau(cfg);
  const bal = big(acct.bal[w]);
  let upExit = 0n;
  let upOr = 0n;
  let upEma = 0n;
  let imOr = 0n;
  let mmOr = 0n;
  let mmEma = 0n;
  let impact = 0n;
  let tot = 0n;
  for (let m = 0; m < event.nMarkets; m++) {
    const size = big(acct.pos[w][m].size);
    if (size === 0n) continue;
    const entry = big(acct.pos[w][m].entry);
    const mk = event.markets[m];
    const ss = big(mk.skewScale);
    const S = prices[m];
    const ex = clampToCondition(event, w, m, exitPrice(S, big(mk.worlds[w].skew), size, ss));
    const so = clampToCondition(event, w, m, S);
    const em = clampToCondition(event, w, m, exitPrice(S, emaSkewAt(event, w, m, now, tau), size, ss));
    upExit += divFloor(size * (ex - entry), ONE);
    upOr += divFloor(size * (so - entry), ONE);
    upEma += divFloor(size * (em - entry), ONE);
    const nOr = notional(size, so);
    tot += nOr;
    imOr += (nOr * BigInt(imBps)) / BPS;
    mmOr += (nOr * BigInt(mmBps)) / BPS;
    mmEma += (notional(size, em) * BigInt(mmBps)) / BPS;
    impact += (nOr * abs(size)) / (2n * ss);
  }
  const equity = bal + upExit;
  const equityOracle = bal + upOr;
  const equityEma = bal + upEma;
  const hasPos = tot > 0n;
  const a = equity - imOr;
  const b = equityOracle - impact - imOr;
  const c = equityEma - imOr;
  const lo = a < b ? (a < c ? a : c) : b < c ? b : c;
  return {
    equity,
    equityOracle,
    equityEma,
    mmEma,
    im: imOr,
    mm: mmOr,
    impact,
    bal,
    upnl: upExit,
    notional: tot,
    leverage: hasPos && equity > 0n ? Number(tot) / Number(equity) : 0,
    free: hasPos ? lo : bal,
    liquidatable: hasPos && equityEma < mmEma,
  };
}

/** True if a risk-increasing action leaves world `w` within initial margin (the program's margin_ok). */
export function marginOk(event: EventLike, acct: AcctLike, w: number, prices: Prices, cfg: ConfigLike, now = Date.now() / 1000): boolean {
  const r = worldRisk(event, acct, w, prices, cfg, now);
  return r.notional === 0n || r.free >= 0n;
}

/**
 * Oracle price of market `m` at which the account's world-`w` position becomes liquidatable, holding the
 * other markets' prices and every skew fixed. v4: liquidation values positions on the curve at the
 * time-weighted skew, so the answer includes the premium (it is the oracle price, not the branch mark).
 * Null if flat or no positive solution.
 */
export function liquidationPrice(event: EventLike, acct: AcctLike, w: number, m: number, prices: Prices, cfg: ConfigLike, now = Date.now() / 1000): number | null {
  const size = Number(big(acct.pos[w][m].size));
  if (size === 0) return null;
  const { mm: mmBps } = marginBps(event, cfg);
  const mmr = mmBps / 10_000;
  const tau = emaTau(cfg);
  // Exit price at the EMA skew as a multiple of S: k = 1 + (2·e − size)/(2·ss).
  const kOf = (k: number) => {
    const s = Number(big(acct.pos[w][k].size));
    const ss = Number(big(event.markets[k].skewScale));
    const e = Number(emaSkewAt(event, w, k, now, tau));
    return 1 + (2 * e - s) / (2 * ss);
  };
  let other = 0;
  let otherReq = 0;
  for (let k = 0; k < event.nMarkets; k++) {
    if (k === m) continue;
    const s = Number(big(acct.pos[w][k].size));
    if (s === 0) continue;
    const px = Number(prices[k]) * kOf(k);
    other += (s * (px - Number(big(acct.pos[w][k].entry)))) / 1e6;
    otherReq += ((Math.abs(s) * px) / 1e6) * mmr;
  }
  const bal = Number(big(acct.bal[w]));
  const entry = Number(big(acct.pos[w][m].entry));
  const k = kOf(m);
  // bal + other + size(S·k − entry)/1e6 = otherReq + |size|·S·k·mmr/1e6, solved for S.
  const denom = (k * (size - Math.abs(size) * mmr)) / 1e6;
  if (denom === 0) return null;
  const S = (otherReq - bal - other + (size * entry) / 1e6) / denom;
  return S > 0 ? S : null;
}

/**
 * Aggregate trader uPnL in world `w` at the price that closes the whole net trader position (Σ size =
 * oi_long − oi_short) from the current skew (positive = owed by the world vault). v4: the skew can also hold
 * the vault backstop's implicit position.
 */
export function tradersUpnl(event: EventLike, w: number, prices: Prices): bigint {
  let total = 0n;
  for (let m = 0; m < event.nMarkets; m++) {
    const mk = event.markets[m];
    const mw = mk.worlds[w];
    const skew = big(mw.skew);
    const net = big(mw.oiLong) - big(mw.oiShort);
    const es = big(mw.entrySum);
    if (net === 0n && es === 0n) continue;
    const px = clampToCondition(event, w, m, fillPrice(prices[m], skew, -net, big(mk.skewScale)));
    total += divFloor(net * px - es, ONE);
  }
  return total;
}

/**
 * v4: the price a liquidation of a position of `size` would fill at now: the worse, for the account, of the
 * live curve exit and the EMA curve exit (clamped like every fill).
 */
export function liquidationFill(event: EventLike, w: number, m: number, size: bigint, price: bigint, cfg: ConfigLike, now = Date.now() / 1000): bigint {
  const mk = event.markets[m];
  const ss = big(mk.skewScale);
  const live = clampToCondition(event, w, m, exitPrice(price, big(mk.worlds[w].skew), size, ss));
  const ema = clampToCondition(event, w, m, exitPrice(price, emaSkewAt(event, w, m, now, emaTau(cfg)), size, ss));
  return size > 0n ? (live < ema ? live : ema) : live > ema ? live : ema;
}

// ---------------------------------------------------------------- implied odds and event impact

export type Odds = {
  /** P(YES) from the pm-AMM pool. */
  pAmm: number;
  /** P(YES) implied by branch premia: −π_no/(π_yes − π_no). Null when the premia share a sign. */
  pPerp: number | null;
  /** pPerp − pAmm (an arbitrage signal). */
  gap: number | null;
};

/** Implied odds for market slot `m`. */
export function impliedOdds(event: EventLike, m: number): Odds {
  const mk = event.markets[m];
  const ss = big(mk.skewScale);
  const piYes = premium(big(mk.worlds[0].skew), ss);
  const piNo = premium(big(mk.worlds[1].skew), ss);
  const pAmm = event.kind === KIND_REALITY ? 1 : poolPrice(event);
  let pPerp: number | null = null;
  if (piYes !== piNo && (piYes > 0) !== (piNo > 0) && piYes !== 0 && piNo !== 0) {
    pPerp = -piNo / (piYes - piNo);
  }
  return { pAmm, pPerp, gap: pPerp === null ? null : pPerp - pAmm };
}

/** Same as impliedOdds' pPerp, written with the branch marks: (S − C_no)/(C_yes − C_no). */
export function impliedFromMarks(spot: number, cYes: number, cNo: number): number | null {
  if (cYes === cNo) return null;
  const p = (spot - cNo) / (cYes - cNo);
  return p > 0 && p < 1 ? p : null;
}

export type EventImpact = {
  cYes: bigint;
  cNo: bigint;
  /** C_yes − C_no in USD 6dp. */
  usd: bigint;
  /** (C_yes − C_no)/S. */
  pct: number;
};

/** What the event is worth to the asset: C_yes − C_no, in dollars and as a share of spot. */
export function eventImpact(event: EventLike, m: number, spot: bigint): EventImpact {
  const cYes = marketMark(event, 0, m, Array(3).fill(spot));
  const cNo = marketMark(event, 1, m, Array(3).fill(spot));
  return { cYes, cNo, usd: cYes - cNo, pct: Number(cYes - cNo) / Number(spot) };
}

/** Margin efficiency in a chosen world after swapping the other world's dollars: 1/p. */
export function marginEfficiency(p: number): number {
  return p > 0 ? 1 / p : Infinity;
}

export { cdf };
