"use client";

import { useEffect, useRef, useState } from "react";
import { useData } from "@/components/data/DataProvider";
import type { Impact } from "./Meniscus";
import { slowmo } from "./slowmo";

export interface WorldSignals {
  /** pm-AMM p now minus p one hour ago (0 when unknown) */
  drift: number;
  /** realised vol of each world's mark over the last hour, normalised 0..1 */
  vol: [number, number];
  /** recent fills, newest last */
  impacts: Impact[];
}

function hash01(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return ((h >>> 0) % 10000) / 10000;
}

/** Annualised vol of a 1-minute series, normalised so 150% a year reads as 1. */
function vol(series: number[]): number | null {
  if (series.length < 8) return null;
  const r: number[] = [];
  for (let i = 1; i < series.length; i++) if (series[i - 1] > 0 && series[i] > 0) r.push(Math.log(series[i] / series[i - 1]));
  if (r.length < 6) return null;
  const mu = r.reduce((s, x) => s + x, 0) / r.length;
  const sd = Math.sqrt(r.reduce((s, x) => s + (x - mu) * (x - mu), 0) / (r.length - 1));
  return Math.min(1, (sd * Math.sqrt(525600)) / 1.5);
}

/**
 * The live signals that drive the Meniscus: the 1 h drift of p and each world's realised vol (indexer premium series),
 * and real fills as ripples (indexer activity). The latest fill lands a couple of seconds after load; new ones live.
 */
export function useWorldSignals(eventId: number | null): WorldSignals {
  const { mode } = useData();
  const [sig, setSig] = useState<WorldSignals>({ drift: 0, vol: [0.45, 0.45], impacts: [] });
  const seen = useRef<Set<string>>(new Set());
  const first = useRef(true);

  useEffect(() => {
    if (eventId === null || mode !== "chain") return;
    let stop = false;
    seen.current = new Set();
    first.current = true;
    const now = () => Math.floor(Date.now() / 1000);
    const loadSeries = () =>
      fetch(`/api/indexer/premium?event=${eventId}&from=${now() - 3600}&to=${now()}`, { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : { points: [] }))
        .then((j: { points?: { t: number; cYes: number; cNo: number; pAmm: number }[] }) => {
          if (stop) return;
          const pts = (j.points ?? []).filter((x) => x.pAmm > 0);
          if (pts.length < 2) return;
          const drift = pts[pts.length - 1].pAmm - pts[0].pAmm;
          const vy = vol(pts.map((x) => x.cYes));
          const vn = vol(pts.map((x) => x.cNo));
          setSig((s) => ({ ...s, drift, vol: [vy ?? s.vol[0], vn ?? s.vol[1]] }));
        })
        .catch(() => {});
    const loadFills = () =>
      fetch(`/api/indexer/activity?event=${eventId}&limit=20`, { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : { rows: [] }))
        .then((j: { rows?: { sig: string; kind: string; world: 0 | 1 | null; notional: number; t: number }[] }) => {
          if (stop) return;
          const trades = (j.rows ?? []).filter((r) => (r.kind === "trade" || r.kind === "swap") && r.world !== null);
          const fresh = trades.filter((r) => !seen.current.has(r.sig));
          fresh.forEach((r) => seen.current.add(r.sig));
          // on first load only the latest fill lands (after the entrance); later, every new fill does
          const take = first.current ? fresh.slice(0, 1) : fresh;
          const delay = first.current ? 2200 * slowmo() : 0;
          first.current = false;
          if (!take.length) return;
          const ims: Impact[] = take.map((r) => ({
            key: r.sig,
            // a swap that buys YES odds sells NO$: world says which side was sold, so it lands on the other side
            side: (r.kind === "swap" ? (r.world === 0 ? 1 : -1) : r.world === 0 ? -1 : 1) as -1 | 1,
            b: 0.18 + 0.64 * hash01(r.sig),
            amp: Math.min(1, 0.25 + Math.log10(1 + Math.max(0, r.notional)) / 4),
          }));
          setTimeout(() => !stop && setSig((s) => ({ ...s, impacts: [...s.impacts, ...ims].slice(-16) })), delay);
        })
        .catch(() => {});
    loadSeries();
    loadFills();
    const a = setInterval(loadSeries, 60_000);
    const b = setInterval(loadFills, 8_000);
    return () => {
      stop = true;
      clearInterval(a);
      clearInterval(b);
    };
  }, [eventId, mode]);

  return sig;
}
