/** The server's data source for the current mode, plus the public Event Impact API shape. */
import { dataMode, type DataSource, type Snapshot } from "@/lib/data/source";
import { mockSource, mockSnapshot } from "@/lib/data/mock";
import { chainSource } from "@/lib/data/chain";
import { deriveEvent, type EventView } from "@/lib/data/derive";
import { listing } from "./listing";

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
export function impactJson(v: EventView, snap: Snapshot) {
  const e = v.event;
  return {
    id: e.id,
    question: e.question,
    kind: e.kind,
    status: e.status,
    outcome: e.outcome === null ? null : e.outcome === 0 ? "yes" : "no",
    close_ts: e.closeTs || null,
    resolve_ts: e.resolveTs || null,
    source_url: e.sourceUrl || null,
    condition: e.cond ? { asset: ["SOL", "BTC", "ETH"][e.cond.assetId], cmp: e.cond.cmp, threshold: r6(e.cond.threshold) } : null,
    odds: {
      p_amm: r6(v.pAmm),
      p_perp: r6(v.m0?.pPerp ?? null),
      gap: r6(v.gap),
    },
    markets: v.markets.map((m) => ({
      symbol: m.symbol,
      spot: r6(m.spot),
      c_yes: r6(m.cYes),
      c_no: r6(m.cNo),
      impact_usd: r6(m.impact),
      impact_pct: r6(m.impactPct * 100),
      p_perp: r6(m.pPerp),
    })),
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
