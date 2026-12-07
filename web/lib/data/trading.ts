/**
 * Pure trading maths and display rules shared by the terminal, the portfolio and any other UI. No React here:
 * every function takes plain data (an EventView from lib/data/derive, a ModelDoc from /api/indexer/model,
 * a WorldAccount from /api/account) and returns plain data.
 */
import type { AccountView, EventView, MarketView } from "@/lib/data/derive";
import type { Config, EventAccount, Oracle, World, WorldAccount } from "@/lib/data/types";
import { exitPrice, liquidationSpot, TAKER_FEE_BPS } from "@/lib/math/perp";
import { worldsTraded } from "@/lib/copy";

export type Phase = "open" | "closed" | "resolved";

/** open: tradable; closed: past close_ts, waiting to resolve; resolved: resolved or landed. Reality is always open. */
export function phaseOf(ev: EventAccount, now: number): Phase {
  if (ev.kind === "reality") return "open";
  if (ev.status !== "open") return "resolved";
  return now >= ev.closeTs ? "closed" : "open";
}

/** The program's floor for the cut-off lead (SWAP_CUTOFF_MIN) and the v3 devnet Config's swap_cutoff_min. */
export const SWAP_CUTOFF_FLOOR_S = 60;
export const SWAP_CUTOFF_MIN_LEAD_S = 300;

/**
 * When odds swaps stop, as the program's Event::swap_cutoff(min_lead): close_ts, and for oracle events also a quarter
 * of the pool's life before resolve_ts (kept between 60 s and 2 h), and never later than `minLead` seconds before it.
 * `minLead` is Config.swapCutoffMin (300 s on devnet since v3); 0 falls back to the program's 60 s floor.
 */
export function swapCutoff(ev: Pick<EventAccount, "kind" | "closeTs" | "resolveTs" | "pool">, minLead: number = SWAP_CUTOFF_MIN_LEAD_S): number {
  if (ev.kind !== "oracle" || !ev.pool) return ev.closeTs;
  const life = Math.max(0, ev.resolveTs - ev.pool.t0);
  const lo = Math.max(SWAP_CUTOFF_FLOOR_S, minLead || 0);
  const lead = Math.max(Math.min(7200, Math.max(SWAP_CUTOFF_FLOOR_S, Math.floor(life / 4))), lo);
  return Math.min(ev.closeTs, ev.resolveTs - lead);
}

/** Seconds after the resolution time when the program may resolve from its sampled price history instead (v3). */
export const RESOLVE_FALLBACK_S = 300;

/**
 * "Resolving": the resolution time has passed and the outcome has not landed on chain yet. Returns the seconds since
 * resolve_ts and when the sampled fallback opens, or null while the event is still before its time (or resolved).
 */
export function resolvingState(ev: EventAccount, now: number): { since: number; fallbackTs: number } | null {
  if (ev.kind === "reality" || ev.status !== "open" || now < ev.resolveTs) return null;
  return { since: Math.max(0, now - ev.resolveTs), fallbackTs: ev.resolveTs + RESOLVE_FALLBACK_S };
}

/** Program v2: only the owner may land in the first LAND_OWNER_WINDOW seconds after the resolve transaction (state.rs). */
export const LAND_OWNER_WINDOW_S = 600;

/** When only the owner may land, and when the keeper may: counted from the resolve transaction, not from resolve_ts. */
export function landWindow(ev: Pick<EventAccount, "resolveTs" | "resolvedTs">): { opensToAll: number } {
  return { opensToAll: (ev.resolvedTs || ev.resolveTs) + LAND_OWNER_WINDOW_S };
}

/**
 * Honest resolution timing for devnet oracle events: the sampled fallback resolves them about RESOLVE_FALLBACK_S after
 * the deadline, then the owner-only landing window runs LAND_OWNER_WINDOW_S before the keeper lands everyone.
 */
export function resolveTimingLine(): string {
  const r = Math.round(RESOLVE_FALLBACK_S / 60);
  const l = Math.round(LAND_OWNER_WINDOW_S / 60);
  return `Resolves about ${r} minutes after the deadline on devnet, then lands within about ${l} minutes.`;
}

/* ------------------------------------------------------------------ paused markets */

/** Program v2 pauses risk-increasing trades while a market's Pyth feed is older than Config.maxStalenessRisk (default 120 s). */
export function priceStale(oracle: Pick<Oracle, "publishTs"> | undefined, now: number, config?: Pick<Config, "maxStalenessRisk"> | null): boolean {
  const limit = config?.maxStalenessRisk ?? 120;
  return !!oracle && oracle.publishTs > 0 && now - oracle.publishTs > limit;
}

/**
 * A market of this event that can take new positions now: `prefer` when its feed is fresh, otherwise the freshest
 * other one (SOL first, the feed that updates most on devnet). Returns `prefer` when every feed is stale or unknown.
 */
export function tradableMarketIdx(
  view: Pick<EventView, "markets">,
  snap: { now: number; oracles: Pick<Oracle, "assetId" | "publishTs">[]; config?: Pick<Config, "maxStalenessRisk"> | null } | null | undefined,
  prefer: number,
): number {
  if (!snap || !view.markets.length) return prefer;
  const stale = (i: number) => priceStale(snap.oracles.find((o) => o.assetId === view.markets[i]?.assetId), snap.now, snap.config);
  if (!stale(prefer)) return prefer;
  const order = view.markets
    .map((m, i) => ({ i, a: m.assetId as number, age: snap.now - (snap.oracles.find((o) => o.assetId === m.assetId)?.publishTs ?? 0) }))
    .filter((x) => x.i !== prefer && !stale(x.i))
    .sort((a, b) => a.a - b.a || a.age - b.age);
  return order[0]?.i ?? prefer;
}

/** Perp-implied odds are shown only with real two-sided skew: each world ≥ $250 of skew, opposite premia at least 0.15% apart. */
export const PERP_MIN_SKEW_USD = 250;
export const PERP_MIN_SPREAD = 0.0015;

export function perpOdds(ev: EventAccount, view: EventView, mIdx = 0): { p: number | null; thin: boolean } {
  const m: MarketView | undefined = view.markets[mIdx];
  const mk = ev.markets[mIdx];
  if (!m || !mk || ev.kind === "reality") return { p: null, thin: true };
  const [a, b] = [m.worlds[0].premium, m.worlds[1].premium];
  const skewUsd = [Math.abs(mk.worlds[0].skew) * m.spot, Math.abs(mk.worlds[1].skew) * m.spot];
  const thick = skewUsd[0] >= PERP_MIN_SKEW_USD && skewUsd[1] >= PERP_MIN_SKEW_USD && a > 0 !== b > 0 && Math.abs(a - b) >= PERP_MIN_SPREAD;
  const p = m.pPerp;
  if (!thick || p == null || !(p > 0 && p < 1)) return { p: null, thin: true };
  return { p, thin: false };
}

/** Perp-implied odds are trusted only this close to the pool's odds; further apart, the traded book has not caught up. */
export const PERP_MAX_GAP = 0.15;

/**
 * Perp-implied odds the terminal may show: real two-sided skew (perpOdds), the published model also reads the
 * market as priced (its pPerp is not null), and within 15 points of the pool. Otherwise null.
 */
export function trustedPerpOdds(ev: EventAccount, view: EventView, model: ModelDoc | null, mIdx = 0): number | null {
  const perp = perpOdds(ev, view, mIdx);
  if (perp.thin || perp.p == null || view.pAmm == null) return null;
  if (model) {
    const mk = model.outputs.markets.find((x) => x.m === mIdx);
    if (mk && (mk.pPerp === null || mk.pPerp === undefined)) return null;
  }
  return Math.abs(perp.p - view.pAmm) <= PERP_MAX_GAP ? perp.p : null;
}

export interface OddsReading {
  /** the pool's odds of YES */
  pool: number | null;
  /** the published model's odds of YES */
  model: number | null;
  /** swaps have stopped: the pool's odds no longer move */
  frozen: boolean;
  cutoff: number;
  /** what to lead with: the pool while it trades, the model once the pool has closed */
  lead: number | null;
  leadSource: "pool" | "model";
}

export function oddsReading(view: EventView, model: ModelDoc | null, now: number, minLead?: number): OddsReading {
  const ev = view.event;
  const cutoff = swapCutoff(ev, minLead);
  const frozen = ev.kind !== "reality" && ev.status === "open" && now >= cutoff;
  const m = model && ev.status === "open" ? model.outputs.pFair : null;
  // past the resolution time the live model only tracks the price that decides it: show where the pool closed instead
  const pastDeadline = ev.kind !== "reality" && now >= ev.resolveTs;
  const useModel = frozen && m !== null && !pastDeadline;
  return { pool: view.pAmm, model: m, frozen, cutoff, lead: useModel ? m : view.pAmm, leadSource: useModel ? "model" : "pool" };
}

export interface ImpactReading {
  symbol: string;
  /** the YES-world price minus the NO-world price on chain, as traded */
  traded: { usd: number; pct: number } | null;
  /** the same from the published model */
  model: { usd: number; pct: number } | null;
  /** the traded book is where the model says (same sign, within about a third, or both tiny) */
  agree: boolean;
  /** the two worlds' traded prices and spot: what the market expects the asset to be at resolution in each world */
  prices: { yes: number; no: number; spot: number } | null;
}

export function impactReading(view: EventView, model: ModelDoc | null, mIdx = 0): ImpactReading {
  const m = view.markets[mIdx] ?? view.m0;
  const symbol = m?.symbol ?? "";
  // no traded impact while either world is untraded (it would compare a traded world with spot)
  const traded = m && Math.abs(m.impactPct) >= 0.0005 && worldsTraded(m) ? { usd: m.impact, pct: m.impactPct } : null;
  const mk = model?.outputs.markets.find((x) => x.m === mIdx);
  const modelImp = mk && mk.spot > 0 ? { usd: mk.impactUsd, pct: mk.impactUsd / mk.spot } : null;
  let agree = true;
  if (modelImp) {
    const t = traded?.pct ?? 0;
    const mp = modelImp.pct;
    const small = Math.abs(mp) < 0.0015 && Math.abs(t) < 0.0015;
    agree = small || (Math.sign(t) === Math.sign(mp) && Math.abs(t - mp) <= Math.max(0.35 * Math.abs(mp), 0.0015));
  }
  const prices = traded && m ? { yes: m.worlds[0].mark, no: m.worlds[1].mark, spot: m.spot } : null;
  return { symbol, traded, model: modelImp, agree, prices };
}

/** The keeper's fair-value model for an event (iff_model); null when there is none. */
export interface ModelDoc {
  eventId: number;
  kind: "oracle" | "macro";
  model: string;
  status: string;
  updatedAt: number;
  inputs: {
    spot: Record<string, number>;
    spotSource: string;
    timeLeftS: number;
    condition?: { asset: string; cmp: string; threshold: number; d2: number; sigmaSqrtT: number };
    vol?: { window: string; annualised: Record<string, number>; corr: Record<string, number>; source: string };
    reference?: { pYes: number; venues?: { venue: string; page?: string; question?: string; pYes: number }[] };
    historical?: unknown;
  };
  outputs: {
    pFair: number;
    markets: {
      m: number;
      asset: string;
      spot: number;
      cYes: number;
      cNo: number;
      impactUsd: number;
      vol: number | null;
      rho: number | null;
      expectedMove?: { yes: number; no: number; delta: number };
      /** the model's own reading of perp-implied odds; null when the book is too thin or off the model */
      pPerp?: number | null;
    }[];
  };
  live?: { pAmm: number; gapPts: number; pPerp: number | null };
}


/* ------------------------------------------------------------------ activity */

export type FillKind = "open-long" | "open-short" | "close-long" | "close-short";

/**
 * Close or open, from a Traded fill. A fill that realized P&L (pnl not null) reduced an existing position, so its
 * size has the opposite sign of that position: −8.04 with P&L is "Closed long 8.04", never "Short 8.04".
 */
export function classifyFill(r: { size: number; pnl: number | null }): FillKind {
  const closes = r.pnl !== null && r.pnl !== undefined;
  if (closes) return r.size < 0 ? "close-long" : "close-short";
  return r.size > 0 ? "open-long" : "open-short";
}

/* ------------------------------------------------------------------ buy odds */

export interface BuyOddsQuote {
  /** price of one YES$ and one NO$ at the pool's odds now, in dollars (0.98 = 98¢) */
  priceYes: number;
  priceNo: number;
  /** what the paid YES$ or NO$ are worth at today's odds */
  payValue: number;
  /** what the received ones are worth at today's odds */
  getValue: number;
  /** what they pay if the bet wins: one dollar each */
  payoutIfWin: number;
  /** dollar price per share bought, fee and impact included, as if you split dollars and swapped the other half */
  avgPrice: number | null;
}

/** Per-share maths for "Buy odds": pay `amountIn` of the other world's dollars, get `out` of `buy`'s dollars. */
export function buyOddsQuote(pYes: number, buy: World, amountIn: number, out: number): BuyOddsQuote {
  const priceYes = Math.min(1, Math.max(0, pYes));
  const priceNo = 1 - priceYes;
  const pay = buy === 0 ? priceNo : priceYes;
  const get = buy === 0 ? priceYes : priceNo;
  return {
    priceYes,
    priceNo,
    payValue: amountIn * pay,
    getValue: out * get,
    payoutIfWin: out,
    avgPrice: out > 0 && amountIn > 0 ? amountIn / (amountIn + out) : null,
  };
}

/* ------------------------------------------------------------------ margin */

export interface MarginSplit {
  /** margin the world's open positions already need */
  existing: number;
  /** margin this trade adds */
  thisTrade: number;
  /** margin the whole world needs after the trade */
  worldTotal: number;
}

/**
 * The one definition of "margin in use" for the ticket, the balance strip and the portfolio. Margin is cross-margined
 * per world, so a balance must cover every position there; `freeBefore`/`freeAfter` are worldMargin().free before and
 * after the fill. In use is the part of the balance that is not free (initial margin at the exit price, the closing
 * impact and any unrealized loss at the oracle), so In use + Free always adds up to the balance.
 */
export function marginSplit(balance: number, freeBefore: number, freeAfter: number): MarginSplit {
  const bal = Math.max(0, balance);
  const existing = Math.min(bal, Math.max(0, bal - freeBefore));
  const worldTotal = Math.max(0, bal - freeAfter);
  return { existing, thisTrade: Math.max(0, worldTotal - existing), worldTotal };
}

/** A world balance as the UI shows it: In use + Free = balance, from marginSplit. */
export function marginUse(balance: number, free: number): { inUse: number; free: number } {
  const inUse = marginSplit(balance, free, free).existing;
  return { inUse, free: Math.max(0, Math.max(0, balance) - inUse) };
}

/**
 * Oracle price of one position's market at which program v4 liquidates the world (lib/math/perp liquidationSpot).
 * `mmBps` 500 in event worlds, 250 in Reality.
 */
export const liquidationPrice = liquidationSpot;

/* ------------------------------------------------------------------ closing */

export interface CloseQuote {
  /** price the whole position closes at, with its price impact */
  exit: number;
  fee: number;
  /** P&L at the exit price */
  pnl: number;
  /** what closing pays: pnl − fee (the close toast's "net") */
  net: number;
}

/** "If you close now": closing `size` against the world's current skew pays size·(exit − entry) minus the taker fee. */
export function closeQuote(size: number, entry: number, spot: number, skew: number, skewScale: number, feeBps = TAKER_FEE_BPS): CloseQuote {
  const exit = exitPrice(spot, skew, skewScale, size);
  const fee = (Math.abs(size) * exit * feeBps) / 10_000;
  const pnl = size * (exit - entry);
  return { exit, fee, pnl, net: pnl - fee };
}

/* ------------------------------------------------------------------ total value */

export interface TotalValue {
  total: number;
  usdc: number;
  /** odds-weighted equity in open events, plus the winning world of resolved ones not yet landed */
  inEvents: number;
  /** equity in Reality: deposits and landed positions */
  inReality: number;
}

/**
 * What a wallet is worth today: USDC, plus each open event at p × YES-world equity + (1 − p) × NO-world equity,
 * plus Reality equity. A split moves dollars into an event; it does not lose them.
 */
export function totalValue(
  usdc: number,
  accounts: WorldAccount[],
  views: EventView[],
  derive: (a: WorldAccount, v: EventView, imBps: number, mmBps: number) => AccountView,
  imBps = 1000,
  mmBps = 500,
): TotalValue {
  let inEvents = 0;
  let inReality = 0;
  for (const a of accounts) {
    const v = views.find((x) => x.event.id === a.eventId);
    if (!v) continue;
    if (a.eventId === 0) {
      inReality += derive(a, v, 500, 250).equity[0];
      continue;
    }
    if (a.landed) continue;
    const av = derive(a, v, imBps, mmBps);
    const p = v.event.status === "open" ? (v.pAmm ?? 0.5) : v.event.outcome === 0 ? 1 : 0;
    inEvents += p * av.equity[0] + (1 - p) * av.equity[1];
  }
  return { total: usdc + inEvents + inReality, usdc, inEvents, inReality };
}

/* ------------------------------------------------------------------ doomed-action guard */

export type PrimaryAction =
  | { kind: "connect" }
  /** the wallet holds less USDC than the action moves: offer the faucet instead */
  | { kind: "get-usdc"; need: number; have: number }
  /** the first transaction in an event opens an account whose rent the owner pays (program v1): offer rent */
  | { kind: "get-rent"; needLamports: number; haveLamports: number }
  | { kind: "go" };

/**
 * What the primary button should be, so the UI never opens a wallet for a transaction that must fail.
 * `lamports` null means unknown (counts as enough, so a slow read never blocks a trade).
 */
export function primaryAction(o: {
  connected: boolean;
  usdc: number;
  /** USDC the action moves out of the wallet (a split or deposit); 0 for trades and swaps */
  usdNeeded: number;
  /** the owner has no account in this event yet */
  needsAccount: boolean;
  lamports: number | null;
  rentLamports: number;
  /** open_account_v2 is live: the relayer pays the rent */
  relayerPaysRent: boolean;
}): PrimaryAction {
  if (!o.connected) return { kind: "connect" };
  if (o.usdNeeded > 0 && o.usdc + 1e-9 < o.usdNeeded) return { kind: "get-usdc", need: o.usdNeeded, have: o.usdc };
  if (o.needsAccount && !o.relayerPaysRent && o.lamports !== null && o.lamports < o.rentLamports)
    return { kind: "get-rent", needLamports: o.rentLamports, haveLamports: o.lamports };
  return { kind: "go" };
}

/* ------------------------------------------------------------------ Phoenix */

/** Reality's mark minus Phoenix's live mainnet mark, as a share of Phoenix's: positive when Reality trades higher. */
export function realityVsPhoenix(realityMark: number, phoenixMark: number | null | undefined): number | null {
  if (!phoenixMark || !(phoenixMark > 0) || !(realityMark > 0)) return null;
  return (realityMark - phoenixMark) / phoenixMark;
}
