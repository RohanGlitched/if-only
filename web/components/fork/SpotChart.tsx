"use client";

import { useEffect, useRef } from "react";
import type { SpotPoint } from "./types";
import { niceTicks, rgba } from "./geometry";

/** A quiet price line for Reality markets, same craft as the Fork chart. */
export function SpotChart({ history, mark, symbol, className = "" }: { history: SpotPoint[]; mark?: number; symbol: string; className?: string }) {
  const wrap = useRef<HTMLDivElement>(null);
  const cv = useRef<HTMLCanvasElement>(null);
  const hover = useRef<number | null>(null);
  const data = useRef({ history, mark, symbol });
  const redraw = useRef<() => void>(() => {});

  useEffect(() => {
    data.current = { history, mark, symbol };
    redraw.current();
  }, [history, mark, symbol]);

  useEffect(() => {
    const canvas = cv.current;
    const el = wrap.current;
    if (!canvas || !el) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    let w = 0;
    let h = 0;
    let dpr = 1;
    const draw = () => {
      const { history: hist, mark: mk } = data.current;
      const cs = getComputedStyle(document.documentElement);
      const v = (n: string) => cs.getPropertyValue(n).trim();
      const font = getComputedStyle(el).fontFamily;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      if (hist.length < 2) return;
      const padR = 76;
      const x0 = 8;
      const x1 = w - padR;
      const y0 = 20;
      const y1 = h - 28;
      let lo = Infinity;
      let hi = -Infinity;
      for (const p of hist) {
        lo = Math.min(lo, p.p);
        hi = Math.max(hi, p.p);
      }
      const span = Math.max(hi - lo, hi * 0.002);
      lo -= span * 0.12;
      hi += span * 0.12;
      const t0 = hist[0].t;
      const t1 = hist[hist.length - 1].t;
      const X = (t: number) => x0 + ((t - t0) / Math.max(1, t1 - t0)) * (x1 - x0);
      const Y = (p: number) => y1 - ((p - lo) / (hi - lo)) * (y1 - y0);
      ctx.font = `500 12px ${font}`;
      ctx.textBaseline = "middle";
      for (const tv of niceTicks(lo, hi, 5)) {
        const y = Math.round(Y(tv)) + 0.5;
        ctx.strokeStyle = rgba(v("--line"), 0.75);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x0, y);
        ctx.lineTo(x1, y);
        ctx.stroke();
        ctx.fillStyle = v("--ink-3");
        ctx.fillText(`$${tv.toLocaleString("en-US", { maximumFractionDigits: tv > 1000 ? 0 : 2 })}`, x1 + 10, y);
      }
      // area
      const g = ctx.createLinearGradient(0, y0, 0, y1);
      g.addColorStop(0, rgba(v("--ink"), 0.08));
      g.addColorStop(1, rgba(v("--ink"), 0));
      ctx.beginPath();
      hist.forEach((p, i) => (i ? ctx.lineTo(X(p.t), Y(p.p)) : ctx.moveTo(X(p.t), Y(p.p))));
      ctx.lineTo(X(t1), y1);
      ctx.lineTo(X(t0), y1);
      ctx.closePath();
      ctx.fillStyle = g;
      ctx.fill();
      ctx.beginPath();
      hist.forEach((p, i) => (i ? ctx.lineTo(X(p.t), Y(p.p)) : ctx.moveTo(X(p.t), Y(p.p))));
      ctx.lineJoin = "round";
      // Reality's line glows softly: wide faint strokes under a crisp core
      if (document.documentElement.getAttribute("data-theme") !== "light") {
        ctx.strokeStyle = rgba(v("--ink"), 0.06);
        ctx.lineWidth = 9;
        ctx.stroke();
        ctx.strokeStyle = rgba(v("--ink"), 0.12);
        ctx.lineWidth = 4;
        ctx.stroke();
      }
      ctx.strokeStyle = v("--ink");
      ctx.lineWidth = 1.75;
      ctx.stroke();
      const last = hist[hist.length - 1];
      const ly = Y(mk ?? last.p);
      ctx.beginPath();
      ctx.arc(X(t1), Y(last.p), 3.5, 0, Math.PI * 2);
      ctx.fillStyle = v("--ink");
      ctx.fill();
      // last price pill
      const txt = `$${(mk ?? last.p).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
      ctx.font = `600 12px ${font}`;
      const tw = ctx.measureText(txt).width;
      ctx.fillStyle = v("--ink");
      ctx.beginPath();
      ctx.roundRect(x1 + 6, ly - 11, tw + 14, 22, 6);
      ctx.fill();
      ctx.fillStyle = v("--bg");
      ctx.fillText(txt, x1 + 13, ly);
      // time labels
      ctx.font = `500 11px ${font}`;
      ctx.fillStyle = v("--ink-3");
      ctx.textAlign = "center";
      for (let i = 1; i < 5; i++) {
        const t = t0 + (i / 5) * (t1 - t0);
        ctx.fillText(new Date(t * 1000).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: false }), X(t), h - 10);
      }
      ctx.textAlign = "left";
      // hover
      if (hover.current !== null && hover.current >= x0 && hover.current <= x1) {
        const t = t0 + ((hover.current - x0) / (x1 - x0)) * (t1 - t0);
        let best = hist[0];
        for (const p of hist) if (Math.abs(p.t - t) < Math.abs(best.t - t)) best = p;
        const x = Math.round(X(best.t)) + 0.5;
        ctx.strokeStyle = rgba(v("--ink-2"), 0.5);
        ctx.beginPath();
        ctx.moveTo(x, y0);
        ctx.lineTo(x, y1);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(x, Y(best.p), 4, 0, Math.PI * 2);
        ctx.fillStyle = v("--ink");
        ctx.fill();
        const label = `${new Date(best.t * 1000).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: false })}  $${best.p.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
        ctx.font = `600 12px ${font}`;
        const lw = ctx.measureText(label).width + 20;
        const bx = Math.min(x1 - lw, Math.max(x0, x - lw / 2));
        ctx.fillStyle = v("--surface");
        ctx.strokeStyle = v("--line");
        ctx.beginPath();
        ctx.roundRect(bx, 0, lw, 22, 8);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = v("--ink");
        ctx.fillText(label, bx + 10, 11);
      }
    };
    redraw.current = draw;
    const resize = () => {
      const r = el.getBoundingClientRect();
      dpr = Math.min(3, window.devicePixelRatio || 1);
      w = Math.floor(r.width);
      h = Math.floor(r.height);
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      draw();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    const mo = new MutationObserver(draw);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => {
      ro.disconnect();
      mo.disconnect();
    };
  }, []);

  return (
    <div ref={wrap} className={`relative h-full w-full ${className}`}>
      <canvas
        ref={cv}
        role="img"
        aria-label={`${symbol} price history`}
        className="absolute inset-0 block touch-pan-y"
        onPointerMove={(e) => {
          hover.current = e.clientX - e.currentTarget.getBoundingClientRect().left;
          redraw.current();
        }}
        onPointerLeave={() => {
          hover.current = null;
          redraw.current();
        }}
      />
    </div>
  );
}
