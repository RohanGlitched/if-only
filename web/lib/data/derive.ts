import { liquidityAt, priceYes } from "@/lib/math/pmamm";
import { emaSkewAt, impliedFromMarks, mark, premium, worldMargin, FEE_SPLIT, type MarginPos } from "@/lib/math/perp";
import type { EventAccount, Oracle, World, WorldAccount, AssetId } from "./types";

export interface WorldView {
  mark: number;
  premium: number;
  oiLong: number;
  oiShort: number;
  volume: number;
}

export interface MarketView {
  assetId: AssetId;
  symbol: string;
  spot: number;
  worlds: [WorldView, WorldView];
  cYes: number;
  cNo: number;
  /** C_yes - C_no in dollars */
  impact: number;
  /** impact as a fraction of spot */
  impactPct: number;
  pPerp: number | null;
}

export interface EventView {
  event: EventAccount;
  /** L_t now */
  L: number | null;
  pAmm: number | null;
  /** first (headline) market */
  m0: MarketView | null;
  markets: MarketView[];
  /** p_perp - p_amm */
  gap: number | null;
  /** fees so far by world, in dollars */
  feesYes: number;
  feesNo: number;
  /** p * fees_yes + (1 - p) * fees_no: what the protocol + LPs keep in expectation */
  expectedRevenue: number;
  creatorExpected: number;
  volume: number;
  oiUsd: number;
  secondsToResolve: number;
  secondsToClose: number;
  tradable: boolean;
}

export function oracleFor(oracles: Oracle[], assetId: AssetId): Oracle | undefined {
  return oracles.find((o) => o.assetId === assetId);
}

export function deriveEvent(event: EventAccount, oracles: Oracle[], nowSec: number): EventView {
  const markets: MarketView[] = event.markets.map((m) => {
    const o = oracleFor(oracles, m.assetId);
    const spot = o?.price ?? 0;
    const worlds = m.worlds.map((w) => ({
      mark: mark(spot, w.skew, m.skewScale),
      premium: premium(w.skew, m.skewScale),
      oiLong: w.oiLong,
      oiShort: w.oiShort,
      volume: w.volumeUsd,
    })) as [WorldView, WorldView];
    const cYes = worlds[0].mark;
    const cNo = worlds[1].mark;
    return {
      assetId: m.assetId,
      symbol: o?.symbol ?? ["SOL", "BTC", "ETH"][m.assetId],
      spot,
      worlds,
      cYes,
      cNo,
      impact: cYes - cNo,
      impactPct: spot > 0 ? (cYes - cNo) / spot : 0,
      pPerp: event.kind === "reality" ? null : impliedFromMarks(spot, cYes, cNo),
    };
  });

  let L: number | null = null;
  let pAmm: number | null = null;
  if (event.pool && event.status === "open") {
    const p = event.pool;
    L = p.lastL ?? liquidityAt({ l0: p.l0, t0: p.t0, resolveTs: event.resolveTs }, nowSec);
    pAmm = priceYes(p.x, p.y, L);
  } else if (event.status !== "open" && event.outcome !== null) {
    pAmm = event.outcome === 0 ? 1 : 0;
  }

  const m0 = markets[0] ?? null;
  const gap = m0?.pPerp != null && pAmm != null ? m0.pPerp - pAmm : null;
  const [feesYes, feesNo] = event.stats.feesTotal;
  const p = pAmm ?? 0.5;
  const expectedRevenue =
    event.kind === "reality" ? feesYes : event.status !== "open" ? (event.outcome === 0 ? feesYes : feesNo) : p * feesYes + (1 - p) * feesNo;
  const volume = event.markets.reduce((s, m) => s + m.worlds[0].volumeUsd + m.worlds[1].volumeUsd, 0) + (event.pool?.volume ?? event.stats.poolVolume ?? 0);
  const oiUsd = markets.reduce(
    (s, m) => s + m.worlds.reduce((a, w) => a + (w.oiLong + w.oiShort) * w.mark, 0),
    0,
  );

  return {
    event,
    L,
    pAmm,
    m0,
    markets,
    gap,
    feesYes,
    feesNo,
    expectedRevenue,
    creatorExpected: expectedRevenue * FEE_SPLIT.creator,
    volume,
    oiUsd,
    secondsToResolve: event.resolveTs - nowSec,
    secondsToClose: event.closeTs - nowSec,
    tradable: event.kind === "reality" || (event.status === "open" && nowSec < event.closeTs),
  };
}

export interface AccountView {
  equity: [number, number];
  upnl: [number, number];
  im: [number, number];
  mm: [number, number];
  /** free margin per world = equity - IM */
  free: [number, number];
}

export function deriveAccount(
  acct: WorldAccount,
  ev: EventView,
  imBps = 1000,
  mmBps = 500,
  emaSecs?: number,
): AccountView {
  const nowSec = ev.event.resolveTs - ev.secondsToResolve;
  const out: AccountView = { equity: [0, 0], upnl: [0, 0], im: [0, 0], mm: [0, 0], free: [0, 0] };
  // Program v2: equity at the price positions close at; margin on oracle notional; free also nets the closing impact.
  for (const w of [0, 1] as World[]) {
    const positions: MarginPos[] = [];
    acct.pos[w].forEach((p, i) => {
      const m = ev.markets[i];
      const mk = ev.event.markets[i];
      if (!m || !mk || p.size === 0) return;
      const skew = mk.worlds[w].skew;
      positions.push({ size: p.size, entry: p.entry, spot: m.spot, skew, skewScale: mk.skewScale, emaSkew: emaSkewAt(ev.event.emaPrem?.[w]?.[i], ev.event.emaTs, skew, mk.skewScale, nowSec, emaSecs) });
    });
    const r = worldMargin(acct.bal[w], positions, imBps, mmBps);
    out.upnl[w] = r.equity - acct.bal[w];
    out.equity[w] = r.equity;
    out.im[w] = r.im;
    out.mm[w] = r.mm;
    out.free[w] = r.free;
  }
  return out;
}

/** Fees are booked per world; the losing world's fees are void at resolution. */
export function expectedRevenue(p: number, feesYes: number, feesNo: number): number {
  return p * feesYes + (1 - p) * feesNo;
}
