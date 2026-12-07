"use client";

/** Small pieces shared by the terminal: times, trading phase, perp-implied odds, the fair-value model and resolution facts. */
import { useEffect, useState } from "react";
import type { EventView, MarketView } from "@/lib/data/derive";
import type { EventAccount } from "@/lib/data/types";
import { Term } from "@/components/ui/primitives";
import { useData } from "@/components/data/DataProvider";
import { httpIndexer } from "@/lib/data/indexer";

const ZONE = (() => {
  try {
    return new Intl.DateTimeFormat(undefined, { timeZoneName: "short" }).formatToParts(new Date()).find((p) => p.type === "timeZoneName")?.value ?? "";
  } catch {
    return "";
  }
})();

export function localTime(ts: number, withDate = true): string {
  const d = new Date(ts * 1000);
  const time = d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: false });
  if (!withDate) return `${time}${ZONE ? ` ${ZONE}` : ""}`;
  const date = d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  return `${date}, ${time}${ZONE ? ` ${ZONE}` : ""}`;
}

export function utcTimeFull(ts: number): string {
  const d = new Date(ts * 1000);
  return `${d.toISOString().slice(11, 19)} UTC, ${d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })}`;
}

/** A time in the viewer's local zone, with the exact UTC time on hover or tap. */
export function When({ ts, withDate = true, className = "" }: { ts: number; withDate?: boolean; className?: string }) {
  return (
    <Term tip={utcTimeFull(ts)} className={className}>
      <time dateTime={new Date(ts * 1000).toISOString()} className="num">
        {localTime(ts, withDate)}
      </time>
    </Term>
  );
}

export type Phase = "open" | "closed" | "resolved";

/** open: tradable; closed: past close_ts, waiting to resolve; resolved: resolved or landed. Reality is always open. */
export function phaseOf(ev: EventAccount, now: number): Phase {
  if (ev.kind === "reality") return "open";
  if (ev.status !== "open") return "resolved";
  return now >= ev.closeTs ? "closed" : "open";
}

/** When odds swaps stop (program v2): close_ts, and for oracle events also the last quarter of the pool's life (1 min to 2 h). */
export function swapCutoff(ev: EventAccount): number {
  if (ev.kind !== "oracle" || !ev.pool) return ev.closeTs;
  const life = Math.max(0, ev.resolveTs - ev.pool.t0);
  const lead = Math.min(7200, Math.max(60, Math.floor(life / 4)));
  return Math.min(ev.closeTs, ev.resolveTs - lead);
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
    markets: { m: number; asset: string; spot: number; cYes: number; cNo: number; impactUsd: number; vol: number | null; rho: number | null; expectedMove?: { yes: number; no: number; delta: number } }[];
  };
  live?: { pAmm: number; gapPts: number; pPerp: number | null };
}

const modelCache = new Map<number, { at: number; doc: ModelDoc | null }>();

export function useModel(eventId: number | null): ModelDoc | null {
  const { mode } = useData();
  const [doc, setDoc] = useState<ModelDoc | null>(() => (eventId !== null ? modelCache.get(eventId)?.doc ?? null : null));
  useEffect(() => {
    if (eventId === null || eventId === 0 || mode === "mock") return;
    let stop = false;
    const load = () => {
      const hit = modelCache.get(eventId);
      if (hit && Date.now() - hit.at < 25_000) {
        setDoc(hit.doc);
        return;
      }
      fetch(`/api/indexer/model?event=${eventId}`, { cache: "no-store" })
        .then((r) => (r.ok ? (r.json() as Promise<{ model?: ModelDoc | null }>) : { model: null }))
        .then((j) => {
          const d = j.model && typeof j.model === "object" && j.model.outputs ? j.model : null;
          modelCache.set(eventId, { at: Date.now(), doc: d });
          if (!stop) setDoc(d);
        })
        .catch(() => !stop && setDoc(null));
    };
    load();
    const id = setInterval(load, 30_000);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, [eventId, mode]);
  return eventId !== null && doc?.eventId === eventId ? doc : null;
}

export interface Resolution {
  price: number | null;
  t: number;
  sig: string;
}

/** The resolution transaction of a resolved event, from the indexer's activity. */
export function useResolution(ev: EventAccount): Resolution | null {
  const { mode } = useData();
  const [res, setRes] = useState<Resolution | null>(null);
  const resolved = ev.status !== "open" && ev.kind !== "reality";
  useEffect(() => {
    if (!resolved || mode === "mock") return;
    let stop = false;
    httpIndexer
      .activity({ eventId: ev.id, limit: 200 })
      .then((rows) => {
        const r = rows.find((x) => x.kind === "resolve");
        if (!stop) setRes(r ? { price: r.price, t: r.t, sig: r.sig } : null);
      })
      .catch(() => {});
    return () => {
      stop = true;
    };
  }, [ev.id, resolved, mode]);
  return resolved ? res : null;
}
