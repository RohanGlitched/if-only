/** The server's data source for the current mode, plus the public Event Impact API shape. */
import { dataMode, type DataSource, type Snapshot } from "@/lib/data/source";
import { mockSource, mockSnapshot } from "@/lib/data/mock";
import { chainSource } from "@/lib/data/chain";
import { deriveEvent, type EventView } from "@/lib/data/derive";
import { listing } from "./listing";
import { closedOddsNote, swapCloseTs } from "@/lib/apiOdds";
import type { MarketExtra, Resolution } from "./apiExtras";

/** Per-event facts that need the indexer or extra RPC reads, looked up by the route. */
export interface ApiExtra {
  pModel?: number | null;
  resolution?: Resolution | null;
  markets?: MarketExtra[] | null;
}

export function serverSource(): DataSource {
  return dataMode() === "chain" ? chainSource : mockSource;
}

/** The listed snapshot: delisted events removed, flagship order attached. */
export async function serverSnapshot(): Promise<Snapshot> {
  if (dataMode() === "mock") return mockSnapshot();
  const snap = await chainSource.snapshot();
  const { flagship, delisted } = listing();
  const hidden = new Set(delisted.filter((id) => id !== 0));
  return { ...snap, events: snap.events.filter((e) => !hidden.has(e.id)), flagship: flagship.filter((id) => !hidden.has(id)) };
}

const r6 = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? null : Math.round(v * 1e6) / 1e6);

/** One event in the public API. Snake case, dollars as numbers, unix seconds. */
export function impactJson(v: EventView, snap: Snapshot, x: ApiExtra = {}) {
  const e = v.event;
  const reality = e.kind === "reality";
  const open = e.status === "open";
  const settled = !reality && !open;
  // once resolved, the world that did not happen is void: its prices, impact and perp odds are not numbers any more
  const voidYes = settled && e.outcome === 1;
  const voidNo = settled && e.outcome === 0;
  const swapClose = reality || !e.pool ? null : swapCloseTs(e);
  const swapsOpen = !reality && open && swapClose !== null && snap.now < swapClose;
  const pModel = reality ? null : (x.pModel ?? null);
  // a timestamp the program uses as "never" (i64::MAX) is not a time
  const ts = (t: number) => (t > 0 && t < 4_102_444_800 ? t : null);
  return {
    id: e.id,
    question: e.question,
    kind: e.kind,
    status: reality ? "reality" : e.status,
    outcome: reality || e.outcome === null ? null : e.outcome === 0 ? "yes" : "no",
    close_ts: reality ? null : ts(e.closeTs),
    resolve_ts: reality ? null : ts(e.resolveTs),
    source_url: e.sourceUrl || null,
    condition: e.cond ? { asset: ["SOL", "BTC", "ETH"][e.cond.assetId], cmp: e.cond.cmp, threshold: r6(e.cond.threshold) } : null,
    odds: reality
      ? null
      : {
          p_amm: r6(v.pAmm),
          // after trading closes the books stop moving, so perp-implied odds and their gap are not readings any more
          p_perp: settled || !v.tradable ? null : r6(v.m0?.pPerp ?? null),
          gap: settled || !v.tradable ? null : r6(v.gap),
          // the published model's fair odds (keeper model, /api/indexer/model?event=ID)
          p_model: open ? r6(pModel) : null,
          swaps_open: swapsOpen,
          swap_close_ts: swapClose,
          // after the swap cutoff the pool price is frozen; this says so in words
          odds_note: open ? closedOddsNote(v.pAmm, pModel, swapsOpen) : null,
        },
    resolution: !settled
      ? null
      : {
          resolved_price: r6(x.resolution?.price ?? e.resolvedPrice ?? null),
          publish_time: x.resolution?.publishTime ?? null,
          resolved_at: x.resolution?.resolvedTs ?? (e.resolvedTs || null),
          resolve_sig: x.resolution?.sig ?? null,
          path: x.resolution?.path ?? null,
          // the program's Resolved.path (v4): 0 Pyth update passed in, 1 stored first update, 2 fallback from history, 3 resolver
          path_code: x.resolution?.pathCode ?? null,
        },
    markets: v.markets.map((m, i) => {
      if (reality) return { symbol: m.symbol, spot: r6(m.spot), mark: r6(m.cYes) };
      const mk = e.markets[i];
      // a world nobody has traded has no price of its own (its mark is spot)
      const tradedYes = !!mk && mk.worlds[0].skew !== 0;
      const tradedNo = !!mk && mk.worlds[1].skew !== 0;
      const traded = tradedYes && tradedNo;
      const flat = Math.abs(m.impactPct) < 0.0005;
      const ex = x.markets?.[i];
      const modelImpact = settled ? null : (ex?.modelImpactUsd ?? null);
      return {
        symbol: m.symbol,
        spot: r6(m.spot),
        c_yes: voidYes || (open && !tradedYes) ? null : r6(m.cYes),
        c_no: voidNo || (open && !tradedNo) ? null : r6(m.cNo),
        // worlds priced the same carry no impact, and neither does a resolved event (one world is void) or an untraded world
        impact_usd: settled || !traded || flat ? null : r6(m.impact),
        impact_pct: settled || !traded || flat ? null : r6(m.impactPct * 100),
        p_perp: settled || !traded || !v.tradable ? null : r6(m.pPerp),
        source: settled ? null : traded ? "traded" : modelImpact !== null ? "model" : null,
        model_impact_usd: r6(modelImpact),
        model_impact_pct: settled ? null : r6(ex?.modelImpactPct ?? null),
        branch_oi_usd: r6(m.worlds.reduce((a, w) => a + (w.oiLong + w.oiShort) * w.mark, 0)),
        trades_24h: settled ? null : (ex?.trades24h ?? null),
      };
    }),
    liquidity: "house market makers quote from a published model (see /api/indexer/model?event=ID)",
    volume_usd: r6(v.volume),
    open_interest_usd: r6(v.oiUsd),
    fees: { yes_world: r6(v.feesYes), no_world: r6(v.feesNo), expected: r6(v.expectedRevenue) },
    data: snap.mode === "chain" ? "live" : "preview",
  };
}

export function deriveAll(snap: Snapshot): EventView[] {
  return snap.events.map((e) => deriveEvent(e, snap.oracles, snap.now));
}

export const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, OPTIONS",
  "access-control-allow-headers": "content-type",
};
