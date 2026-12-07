"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { StatsPoint } from "@/lib/data/indexer";
import { compactUsd, usd } from "@/lib/format";

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver((es) => setW(Math.floor(es[0].contentRect.width)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return { ref, w };
}

function niceMax(v: number): { max: number; step: number } {
  if (!(v > 0)) return { max: 1, step: 0.25 };
  const raw = v / 4;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const n = raw / mag;
  const step = (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * mag;
  return { max: Math.ceil(v / step) * step, step };
}

function axisLabel(v: number): string {
  if (v >= 10_000) return compactUsd(v).replace(".0K", "K");
  return `$${v.toLocaleString("en-US", { maximumFractionDigits: v < 10 ? 2 : 0 })}`;
}

function bucketLabel(t: number, bucket: "1h" | "1d", long = false): string {
  const d = new Date(t * 1000);
  if (bucket === "1d") return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  return long
    ? d.toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false })
    : d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: false });
}

/** Top-rounded column segment: 4px radius at the data end, square at the baseline side. */
function topRounded(x: number, y: number, w: number, h: number, r = 4): string {
  const rr = Math.min(r, h, w / 2);
  return `M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h}Z`;
}

const SERIES = [
  { key: "feesReality", label: "Reality", color: "var(--ink-2)" },
  { key: "feesYes", label: "YES worlds", color: "var(--yes)" },
  { key: "feesNo", label: "NO worlds", color: "var(--no)" },
] as const;

export function FeesLegend() {
  return (
    <ul className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-ink-2" aria-label="Legend">
      {SERIES.map((s) => (
        <li key={s.key} className="flex items-center gap-2">
          <span className="h-2.5 w-2.5 rounded-[3px]" style={{ background: s.color }} aria-hidden="true" />
          {s.label}
        </li>
      ))}
    </ul>
  );
}

/** Stacked columns of fees per bucket: Reality at the base, then YES worlds, then NO worlds. */
export function FeesChart({ points, bucket, height = 280 }: { points: StatsPoint[]; bucket: "1h" | "1d"; height?: number }) {
  const { ref, w } = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const padL = 56;
  const padR = 8;
  const padT = 12;
  const padB = 28;
  const innerW = Math.max(0, w - padL - padR);
  const innerH = height - padT - padB;
  const totals = points.map((p) => p.feesReality + p.feesYes + p.feesNo);
  const { max, step } = niceMax(Math.max(0, ...totals));
  const band = points.length ? innerW / points.length : 0;
  const colW = Math.max(2, Math.min(24, band * 0.62));
  const y = (v: number) => padT + innerH - (v / max) * innerH;
  const ticks: number[] = [];
  for (let v = 0; v <= max + 1e-9; v += step) ticks.push(v);
  const labelEvery = Math.max(1, Math.ceil(points.length / Math.max(2, Math.floor(innerW / 72))));

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - r.left - padL;
    const i = Math.floor(x / band);
    setHover(i >= 0 && i < points.length ? i : null);
  };

  const hp = hover != null ? points[hover] : null;
  const tipLeft = hover != null ? padL + band * (hover + 0.5) : 0;

  return (
    <div ref={ref} className="relative w-full" style={{ height }}>
      {w > 0 && (
        <svg
          width={w}
          height={height}
          role="img"
          aria-label={`Fees per ${bucket === "1h" ? "hour" : "day"}, stacked by world`}
          onPointerMove={onMove}
          onPointerLeave={() => setHover(null)}
          className="block touch-pan-y"
        >
          {ticks.map((t) => (
            <g key={t}>
              <line x1={padL} x2={w - padR} y1={Math.round(y(t)) + 0.5} y2={Math.round(y(t)) + 0.5} stroke="var(--line)" strokeWidth={1} />
              <text x={padL - 10} y={y(t)} dy="0.32em" textAnchor="end" className="num fill-[color:var(--ink-3)] text-[11px]">
                {axisLabel(t)}
              </text>
            </g>
          ))}
          {points.map((p, i) => {
            const cx = padL + band * (i + 0.5);
            const x = cx - colW / 2;
            let base = 0;
            const segs: { y0: number; y1: number; color: string; top: boolean }[] = [];
            const vals = [p.feesReality, p.feesYes, p.feesNo];
            const lastNonZero = vals.reduce((a, v, k) => (v > 0 ? k : a), -1);
            vals.forEach((v, k) => {
              if (v <= 0) return;
              segs.push({ y0: y(base), y1: y(base + v), color: SERIES[k].color, top: k === lastNonZero });
              base += v;
            });
            const dim = hover != null && hover !== i;
            return (
              <g key={p.t} opacity={dim ? 0.45 : 1}>
                {segs.map((s, k) => {
                  // 2px surface gap between stacked segments: each upper segment gives up 2px at its base
                  const h = Math.max(0, s.y0 - s.y1 - (k > 0 ? 2 : 0));
                  return s.top ? (
                    <path key={k} d={topRounded(x, s.y1, colW, h)} fill={s.color} />
                  ) : (
                    <rect key={k} x={x} y={s.y1} width={colW} height={h} fill={s.color} />
                  );
                })}
              </g>
            );
          })}
          {points.map((p, i) =>
            i % labelEvery === 0 ? (
              <text key={`l${p.t}`} x={padL + band * (i + 0.5)} y={height - 8} textAnchor="middle" className="num fill-[color:var(--ink-3)] text-[11px]">
                {bucketLabel(p.t, bucket)}
              </text>
            ) : null,
          )}
          <line x1={padL} x2={w - padR} y1={padT + innerH + 0.5} y2={padT + innerH + 0.5} stroke="var(--line-2)" strokeWidth={1} />
        </svg>
      )}
      {hp && (
        <div
          role="tooltip"
          className="pointer-events-none absolute top-2 z-10 w-[200px] rounded-[8px] border border-line bg-surface px-3 py-2.5 shadow-[var(--popover-shadow)]"
          style={{ left: Math.min(Math.max(0, tipLeft - 100), Math.max(0, w - 200)) }}
        >
          <div className="text-xs font-semibold text-ink">{bucketLabel(hp.t, bucket, true)}</div>
          <dl className="num mt-1.5 flex flex-col gap-1 text-xs">
            {[...SERIES].reverse().map((s) => (
              <div key={s.key} className="flex items-center justify-between gap-3">
                <dt className="flex items-center gap-2 text-ink-2">
                  <span className="h-2 w-2 rounded-[2px]" style={{ background: s.color }} aria-hidden="true" />
                  {s.label}
                </dt>
                <dd className="text-ink">{usd(hp[s.key], 2)}</dd>
              </div>
            ))}
            <div className="mt-1 flex justify-between gap-3 border-t border-line pt-1.5">
              <dt className="text-ink-2">Total</dt>
              <dd className="font-semibold text-ink">{usd(hp.feesReality + hp.feesYes + hp.feesNo, 2)}</dd>
            </div>
          </dl>
        </div>
      )}
    </div>
  );
}

/** Single-series line with a 10% area wash, crosshair and tooltip. */
export function VolumeChart({ points, bucket, height = 220 }: { points: StatsPoint[]; bucket: "1h" | "1d"; height?: number }) {
  const { ref, w } = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const padL = 56;
  const padR = 12;
  const padT = 12;
  const padB = 28;
  const innerW = Math.max(0, w - padL - padR);
  const innerH = height - padT - padB;
  const { max, step } = niceMax(Math.max(0, ...points.map((p) => p.volume)));
  const x = (i: number) => padL + (points.length > 1 ? (i / (points.length - 1)) * innerW : innerW / 2);
  const y = (v: number) => padT + innerH - (v / max) * innerH;
  const ticks: number[] = [];
  for (let v = 0; v <= max + 1e-9; v += step) ticks.push(v);

  const { line, area } = useMemo(() => {
    if (!points.length || !w) return { line: "", area: "" };
    const l = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.volume).toFixed(1)}`).join("");
    const a = `${l}L${x(points.length - 1).toFixed(1)},${padT + innerH}L${x(0).toFixed(1)},${padT + innerH}Z`;
    return { line: l, area: a };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [points, w, max]);

  const labelEvery = Math.max(1, Math.ceil(points.length / Math.max(2, Math.floor(innerW / 72))));
  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (points.length < 2) return;
    const r = e.currentTarget.getBoundingClientRect();
    const i = Math.round(((e.clientX - r.left - padL) / innerW) * (points.length - 1));
    setHover(i >= 0 && i < points.length ? i : null);
  };
  const hp = hover != null ? points[hover] : null;

  return (
    <div ref={ref} className="relative w-full" style={{ height }}>
      {w > 0 && (
        <svg width={w} height={height} role="img" aria-label={`Trading volume per ${bucket === "1h" ? "hour" : "day"}`} onPointerMove={onMove} onPointerLeave={() => setHover(null)} className="block touch-pan-y">
          {ticks.map((t) => (
            <g key={t}>
              <line x1={padL} x2={w - padR} y1={Math.round(y(t)) + 0.5} y2={Math.round(y(t)) + 0.5} stroke="var(--line)" strokeWidth={1} />
              <text x={padL - 10} y={y(t)} dy="0.32em" textAnchor="end" className="num fill-[color:var(--ink-3)] text-[11px]">
                {axisLabel(t)}
              </text>
            </g>
          ))}
          <path d={area} fill="var(--ink)" opacity={0.07} />
          <path d={line} fill="none" stroke="var(--ink)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          {points.map((p, i) =>
            i % labelEvery === 0 && x(i) < w - padR - 24 ? (
              <text key={p.t} x={x(i)} y={height - 8} textAnchor={i === 0 ? "start" : "middle"} className="num fill-[color:var(--ink-3)] text-[11px]">
                {bucketLabel(p.t, bucket)}
              </text>
            ) : null,
          )}
          {hp && hover != null && (
            <g>
              <line x1={x(hover)} x2={x(hover)} y1={padT} y2={padT + innerH} stroke="var(--ink-3)" strokeWidth={1} />
              <circle cx={x(hover)} cy={y(hp.volume)} r={6} fill="var(--surface)" />
              <circle cx={x(hover)} cy={y(hp.volume)} r={4} fill="var(--ink)" />
            </g>
          )}
          {points.length > 0 && hover == null && (
            <g>
              <circle cx={x(points.length - 1)} cy={y(points[points.length - 1].volume)} r={6} fill="var(--surface)" />
              <circle cx={x(points.length - 1)} cy={y(points[points.length - 1].volume)} r={4} fill="var(--ink)" />
            </g>
          )}
        </svg>
      )}
      {hp && hover != null && (
        <div
          role="tooltip"
          className="pointer-events-none absolute top-2 z-10 w-[190px] rounded-[8px] border border-line bg-surface px-3 py-2.5 shadow-[var(--popover-shadow)]"
          style={{ left: Math.min(Math.max(0, x(hover) - 95), Math.max(0, w - 190)) }}
        >
          <div className="text-xs font-semibold text-ink">{bucketLabel(hp.t, bucket, true)}</div>
          <dl className="num mt-1.5 flex flex-col gap-1 text-xs">
            <div className="flex justify-between gap-3">
              <dt className="text-ink-2">Volume</dt>
              <dd className="text-ink">{usd(hp.volume, 0)}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-ink-2">Trades</dt>
              <dd className="text-ink">{hp.trades.toLocaleString("en-US")}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-ink-2">Active wallets</dt>
              <dd className="text-ink">{hp.wallets.toLocaleString("en-US")}</dd>
            </div>
          </dl>
        </div>
      )}
    </div>
  );
}
