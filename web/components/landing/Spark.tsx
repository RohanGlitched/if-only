"use client";

import { useEffect, useState } from "react";

export interface Pt {
  t: number;
  p: number;
}

const memo = new Map<string, { at: number; pts: Pt[] }>();

/** 24 hours of spot at 15-minute closes (Binance, proxied by /api/klines). */
export function useDaySeries(binance: string): Pt[] | null {
  const [pts, setPts] = useState<Pt[] | null>(() => memo.get(binance)?.pts ?? null);
  useEffect(() => {
    let stop = false;
    const run = () => {
      const hit = memo.get(binance);
      if (hit && Date.now() - hit.at < 60_000) return setPts(hit.pts);
      fetch(`/api/klines?symbol=${binance}&interval=15m&limit=96`)
        .then((r) => (r.ok ? r.json() : { points: [] }))
        .then((j: { points?: Pt[] }) => {
          const p = j.points ?? [];
          memo.set(binance, { at: Date.now(), pts: p });
          if (!stop) setPts(p);
        })
        .catch(() => !stop && setPts([]));
    };
    run();
    const id = setInterval(run, 60_000);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, [binance]);
  return pts;
}

/** A 96×28 line, coloured by direction, no axes. Decorative: the figures next to it carry the meaning. */
export function Sparkline({ pts, last, w = 96, h = 28, className = "" }: { pts: Pt[]; last?: number; w?: number; h?: number; className?: string }) {
  if (pts.length < 2) return <span className={`block ${className}`} style={{ width: w, height: h }} aria-hidden="true" />;
  const series = last ? [...pts.slice(0, -1), { t: pts[pts.length - 1].t, p: last }] : pts;
  let lo = Infinity;
  let hi = -Infinity;
  for (const q of series) {
    lo = Math.min(lo, q.p);
    hi = Math.max(hi, q.p);
  }
  const span = hi - lo || 1;
  const x = (i: number) => (i / (series.length - 1)) * (w - 2) + 1;
  const y = (v: number) => h - 2 - ((v - lo) / span) * (h - 4);
  const d = series.map((q, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(q.p).toFixed(1)}`).join(" ");
  const up = series[series.length - 1].p >= series[0].p;
  const col = up ? "var(--up)" : "var(--down)";
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true" className={`block ${className}`}>
      <path d={`${d} L${x(series.length - 1)} ${h} L1 ${h} Z`} fill={col} opacity={0.08} />
      <path d={d} fill="none" stroke={col} strokeWidth={1.25} strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}
