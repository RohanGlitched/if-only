"use client";

/**
 * The Fork chart, v2. Canvas 2D, high-DPI, 60 fps while visible, paused off-screen.
 * Reality's spot line arrives from the left; at "now" it forks into the YES and NO worlds, each a luminous branch whose
 * weight follows its probability, running to the resolution time. The crosshair reads both worlds and your P&L in each.
 * The If-Only Lens (terminal): around the cursor, a soft refractive lens shows the other world at that spot.
 * Shift locks it; long-press opens it on touch. On resolution the losing branch loses bit depth and folds into the winner.
 */
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef } from "react";
import type { ForkChartHandle, ForkChartProps, SpotPoint } from "./types";
import { niceTicks, rgba, bezier, solveBezierX, easeOutCubic, easeInOutCubic } from "./geometry";
import { countdown, priceDp } from "@/lib/format";
import { slowmo } from "@/components/hero/slowmo";

type Phase = { kind: "open" } | { kind: "resolving"; winner: 0 | 1; start: number } | { kind: "resolved"; winner: 0 | 1 };

interface Colors {
  bg: string;
  surface: string;
  raised: string;
  line: string;
  line2: string;
  ink: string;
  ink2: string;
  ink3: string;
  yes: string;
  no: string;
  yesInk: string;
  noInk: string;
  up: string;
  down: string;
  font: string;
  light: boolean;
}

const RESOLVE_MS = 1100;
const FLOW_PERIOD = 3.2;
const REVEAL_MS = 900;
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

function readColors(el: HTMLElement): Colors {
  const cs = getComputedStyle(document.documentElement);
  const v = (n: string, f: string) => cs.getPropertyValue(n).trim() || f;
  return {
    bg: v("--bg", "#0a0f22"),
    surface: v("--surface", "#10172e"),
    raised: v("--raised", "#161e3a"),
    line: v("--line", "#1e2747"),
    line2: v("--line-2", "#2c3763"),
    ink: v("--ink", "#eaf0ff"),
    ink2: v("--ink-2", "#8e9ac2"),
    ink3: v("--ink-3", "#7581aa"),
    yes: v("--yes", "#6e8bff"),
    no: v("--no", "#f5b544"),
    yesInk: v("--yes-ink", "#8fa6ff"),
    noInk: v("--no-ink", "#f5b544"),
    up: v("--up", "#3ddc97"),
    down: v("--down", "#ff5c6c"),
    font: getComputedStyle(el).fontFamily || "system-ui, sans-serif",
    light: document.documentElement.getAttribute("data-theme") === "light",
  };
}

function lowerBound<T>(arr: T[], key: (x: T) => number, v: number): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (key(arr[mid]) < v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function valueAt(hist: SpotPoint[], t: number): number {
  const i = lowerBound(hist, (x) => x.t, t);
  if (i <= 0) return hist[0].p;
  if (i >= hist.length) return hist[hist.length - 1].p;
  const a = hist[i - 1];
  const b = hist[i];
  const k = (t - a.t) / Math.max(1, b.t - a.t);
  return a.p + (b.p - a.p) * k;
}

function money(v: number): string {
  const d = priceDp(v);
  return `$${v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })}`;
}
function signedMoney(v: number): string {
  const a = Math.abs(v);
  const d = a >= 1000 ? 0 : 2;
  return `${v >= 0 ? "+" : "−"}$${a.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })}`;
}
function tickLabel(v: number, span: number): string {
  const d = span < 0.5 ? 3 : span < 5 ? 2 : span < 50 ? 1 : 0;
  return `$${v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })}`;
}
function clockLabel(t: number, spanSec: number): string {
  const d = new Date(t * 1000);
  if (spanSec > 2 * 86400) return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  return d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: false });
}
function dateLabel(t: number): string {
  return new Date(t * 1000).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
}
function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.min(r, h / 2, w / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

interface Geom {
  w: number;
  h: number;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  xNow: number;
  tMin: number;
  tNow: number;
  tEnd: number;
  lo: number;
  hi: number;
  hist: SpotPoint[];
  spotNow: number;
  yNow: number;
  yesCurve: [number, number][];
  noCurve: [number, number][];
  xOfT: (t: number) => number;
  tOfX: (x: number) => number;
  yOf: (v: number) => number;
  vOfY: (y: number) => number;
  hero: boolean;
  compact: boolean;
}

export const ForkChart = forwardRef<ForkChartHandle, ForkChartProps>(
  function ForkChart(props, ref) {
    const wrapRef = useRef<HTMLDivElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const propsRef = useRef(props);
    const phaseRef = useRef<Phase>(props.status.kind === "resolved" ? { kind: "resolved", winner: props.status.winner } : { kind: "open" });
    const hoverRef = useRef<{ x: number; y: number } | null>(null);
    const lensRef = useRef<{ on: boolean; locked: boolean; x: number; y: number; r: number }>({ on: false, locked: false, x: 0, y: 0, r: 0 });
    const sizeRef = useRef({ w: 0, h: 0, dpr: 1 });
    const colorsRef = useRef<Colors | null>(null);
    const reducedRef = useRef(false);
    const visibleRef = useRef(true);
    const dirtyRef = useRef(true);
    const lastStatusRef = useRef(props.status);
    const revealRef = useRef<number | null>(null);
    const offRef = useRef<HTMLCanvasElement | null>(null);
    const geomRef = useRef<Geom | null>(null);

    useEffect(() => {
      propsRef.current = props;
      dirtyRef.current = true;
    });

    const startResolve = useCallback((winner: 0 | 1) => {
      phaseRef.current = { kind: "resolving", winner, start: performance.now() };
      dirtyRef.current = true;
    }, []);

    useImperativeHandle(ref, () => ({
      resolve: (w) => startResolve(w),
      reset: () => {
        phaseRef.current = { kind: "open" };
        dirtyRef.current = true;
      },
    }));

    useEffect(() => {
      const prev = lastStatusRef.current;
      const next = props.status;
      lastStatusRef.current = next;
      if (next.kind === "resolved" && prev.kind === "open") startResolve(next.winner);
      else if (next.kind === "open" && phaseRef.current.kind !== "open") {
        phaseRef.current = { kind: "open" };
        dirtyRef.current = true;
      } else if (next.kind === "resolved" && phaseRef.current.kind === "open") {
        phaseRef.current = { kind: "resolved", winner: next.winner };
        dirtyRef.current = true;
      }
    }, [props.status, startResolve]);

    useEffect(() => {
      const canvas = canvasRef.current;
      const wrap = wrapRef.current;
      if (!canvas || !wrap) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
      reducedRef.current = mq.matches;
      const onMq = () => {
        reducedRef.current = mq.matches;
        dirtyRef.current = true;
      };
      mq.addEventListener("change", onMq);
      colorsRef.current = readColors(wrap);
      const mo = new MutationObserver(() => {
        colorsRef.current = readColors(wrap);
        dirtyRef.current = true;
      });
      mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "class"] });
      const resize = () => {
        const r = wrap.getBoundingClientRect();
        const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
        const w = Math.max(10, Math.floor(r.width));
        const h = Math.max(10, Math.floor(r.height));
        sizeRef.current = { w, h, dpr };
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
        canvas.style.width = `${w}px`;
        canvas.style.height = `${h}px`;
        dirtyRef.current = true;
      };
      resize();
      const ro = new ResizeObserver(resize);
      ro.observe(wrap);
      const io = new IntersectionObserver((entries) => {
        visibleRef.current = entries.some((e) => e.isIntersecting);
        dirtyRef.current = true;
      });
      io.observe(wrap);
      document.fonts?.ready.then(() => {
        colorsRef.current = readColors(wrap);
        dirtyRef.current = true;
      });
      const onKey = (e: KeyboardEvent) => {
        if (e.key !== "Shift" || !propsRef.current.lens) return;
        const L = lensRef.current;
        if (e.type === "keydown" && L.on && !e.repeat) {
          L.locked = !L.locked;
          dirtyRef.current = true;
        }
      };
      window.addEventListener("keydown", onKey);

      let raf = 0;
      let lastSec = -1;
      const loop = () => {
        raf = requestAnimationFrame(loop);
        if (!visibleRef.current || document.hidden) return;
        const ph = phaseRef.current;
        const revealMs = propsRef.current.revealMs ?? REVEAL_MS;
        const revealing = !reducedRef.current && (revealRef.current === null || performance.now() - revealRef.current < revealMs + (propsRef.current.heroRevealDelayMs ?? 0) + 60);
        const L = lensRef.current;
        const lensAnim = propsRef.current.lens && ((L.on && L.r < 1) || (!L.on && L.r > 0));
        const animating = revealing || ph.kind === "resolving" || lensAnim || (!reducedRef.current && ph.kind === "open");
        const sec = Math.floor(Date.now() / 1000);
        if (sec !== lastSec) {
          lastSec = sec;
          dirtyRef.current = true;
        }
        if (!animating && !dirtyRef.current) return;
        dirtyRef.current = false;
        draw(ctx);
      };
      raf = requestAnimationFrame(loop);
      return () => {
        cancelAnimationFrame(raf);
        ro.disconnect();
        io.disconnect();
        mo.disconnect();
        mq.removeEventListener("change", onMq);
        window.removeEventListener("keydown", onKey);
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    function geometry(p: typeof props, w: number, h: number): Geom | null {
      const hero = p.variant === "hero";
      const compact = !!p.compact || p.variant === "card" || w < 520;
      const padL = hero ? 0 : compact ? 4 : 8;
      const padR = hero ? 28 : compact ? 64 : 84;
      const padT = hero ? 18 : compact ? 22 : 30;
      const padB = hero ? 26 : compact ? 22 : 28;
      const x0 = padL;
      const x1 = w - padR;
      const y0 = padT;
      const y1 = h - padB;
      const split = p.splitAt ?? (hero ? (w < 700 ? 0.5 : 0.56) : compact ? 0.56 : 0.62);
      const xNow = x0 + (x1 - x0) * split;
      let hist = p.history.filter((pt) => pt.t <= p.now);
      if (hist.length < 2) return null;
      if (hero && hist.length > 12) {
        // the hero band is a calm line: a 7-point moving average, keeping the last price exact
        const k = 3;
        hist = hist.map((pt, i) => {
          if (i >= hist.length - 1) return pt;
          let s = 0;
          let n = 0;
          for (let j = Math.max(0, i - k); j <= Math.min(hist.length - 1, i + k); j++) {
            s += hist[j].p;
            n++;
          }
          return { t: pt.t, p: s / n };
        });
      }
      const tMin = hist[0].t;
      const tNow = p.now;
      const tEnd = Math.max(p.resolveTs, tNow + 60);
      const spotNow = hist[hist.length - 1].p;
      const xOfT = (t: number) => (t <= tNow ? x0 + ((t - tMin) / Math.max(1, tNow - tMin)) * (xNow - x0) : xNow + ((t - tNow) / (tEnd - tNow)) * (x1 - xNow));
      const tOfX = (x: number) => (x <= xNow ? tMin + ((x - x0) / (xNow - x0)) * (tNow - tMin) : tNow + ((x - xNow) / (x1 - xNow)) * (tEnd - tNow));
      let lo = Infinity;
      let hi = -Infinity;
      for (const pt of hist) {
        lo = Math.min(lo, pt.p);
        hi = Math.max(hi, pt.p);
      }
      lo = Math.min(lo, p.cYes, p.cNo);
      hi = Math.max(hi, p.cYes, p.cNo);
      if (p.threshold && p.threshold > lo * 0.9 && p.threshold < hi * 1.1) {
        lo = Math.min(lo, p.threshold);
        hi = Math.max(hi, p.threshold);
      }
      const span = Math.max(hi - lo, spotNow * 0.004);
      lo -= span * (hero ? 0.08 : 0.12);
      hi += span * (hero ? 0.08 : 0.12);
      const yOf = (v: number) => y1 - ((v - lo) / (hi - lo)) * (y1 - y0);
      const vOfY = (y: number) => lo + ((y1 - y) / (y1 - y0)) * (hi - lo);
      const yNow = yOf(spotNow);
      const fw = x1 - xNow;
      const mk = (yEnd: number): [number, number][] => [
        [xNow, yNow],
        [xNow + fw * 0.34, yNow],
        [xNow + fw * 0.5, yEnd],
        [x1, yEnd],
      ];
      return { w, h, x0, x1, y0, y1, xNow, tMin, tNow, tEnd, lo, hi, hist, spotNow, yNow, yesCurve: mk(yOf(p.cYes)), noCurve: mk(yOf(p.cNo)), xOfT, tOfX, yOf, vOfY, hero, compact };
    }

    /** Draws the scene with one world emphasised. `lensWorld` draws the counterfactual layer for the lens. */
    function scene(ctx: CanvasRenderingContext2D, g: Geom, c: Colors, focus: 0 | 1 | null, opts: { rt: number; winner: 0 | 1 | null; rv: number; time: number; lens?: boolean }) {
      const p = propsRef.current;
      const { x0, x1, y0, y1, xNow, yNow, hero, compact } = g;
      const font = (size: number, weight = 500) => `${weight} ${size}px ${c.font}`;
      const reduced = reducedRef.current;
      const pY = Math.min(1, Math.max(0, p.pAmm));
      const resolvedish = opts.winner !== null;
      const rt = opts.rt;

      // ---- future veil: a faint field for the part of the chart that hasn't happened ----
      if (!hero) {
        const grad = ctx.createLinearGradient(xNow, 0, x1, 0);
        grad.addColorStop(0, rgba(c.raised, 0));
        grad.addColorStop(1, rgba(c.raised, c.light ? 0.55 : 0.45));
        ctx.fillStyle = grad;
        ctx.fillRect(xNow, y0 - 10, x1 - xNow, y1 - y0 + 20);
      }

      // ---- grid + price axis ----
      if (!hero) {
        const ticks = niceTicks(g.lo, g.hi, compact ? 4 : 6);
        ctx.font = font(compact ? 11 : 11.5);
        ctx.textBaseline = "middle";
        ctx.textAlign = "left";
        const avoid = [g.yesCurve[3][1], g.noCurve[3][1]];
        for (const tv of ticks) {
          const y = Math.round(g.yOf(tv)) + 0.5;
          if (y < y0 - 4 || y > y1 + 4) continue;
          ctx.strokeStyle = rgba(c.line, c.light ? 0.9 : 0.8);
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(x0, y);
          ctx.lineTo(x1, y);
          ctx.stroke();
          if (avoid.some((py) => Math.abs(py - y) < 20)) continue;
          ctx.fillStyle = c.ink3;
          ctx.fillText(tickLabel(tv, g.hi - g.lo), x1 + 10, y);
        }
      }

      // reveal clip
      ctx.save();
      if (opts.rv < 1) {
        ctx.beginPath();
        ctx.rect(0, 0, x0 + (x1 - x0 + 6) * easeInOutCubic(opts.rv), g.h);
        ctx.clip();
      }

      // ---- condition line ----
      if (p.threshold) {
        const y = Math.round(g.yOf(p.threshold)) + 0.5;
        if (y > y0 && y < y1) {
          ctx.save();
          ctx.setLineDash([2, 4]);
          ctx.strokeStyle = rgba(c.ink2, hero ? 0.35 : 0.55);
          ctx.beginPath();
          ctx.moveTo(x0, y);
          ctx.lineTo(x1, y);
          ctx.stroke();
          ctx.restore();
          if (!compact && !hero && p.thresholdLabel) {
            ctx.font = font(11);
            const tw = ctx.measureText(p.thresholdLabel).width;
            const ly = y - 12 < y0 ? y + 12 : y - 12;
            ctx.fillStyle = rgba(c.bg, 0.8);
            roundRect(ctx, x0 + 6, ly - 9, tw + 14, 18, 9);
            ctx.fill();
            ctx.fillStyle = c.ink2;
            ctx.textAlign = "left";
            ctx.textBaseline = "middle";
            ctx.fillText(p.thresholdLabel, x0 + 13, ly);
          }
        }
      }

      // ---- history: Reality's line, with a soft area under it ----
      const H = g.hist;
      ctx.beginPath();
      for (let i = 0; i < H.length; i++) {
        const x = g.xOfT(H[i].t);
        const y = g.yOf(H[i].p);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.lineTo(xNow, yNow);
      const area = new Path2D();
      area.moveTo(g.xOfT(H[0].t), y1);
      for (let i = 0; i < H.length; i++) area.lineTo(g.xOfT(H[i].t), g.yOf(H[i].p));
      area.lineTo(xNow, yNow);
      area.lineTo(xNow, y1);
      area.closePath();
      const ag = ctx.createLinearGradient(0, y0, 0, y1);
      ag.addColorStop(0, rgba(c.ink, c.light ? 0.07 : 0.07));
      ag.addColorStop(1, rgba(c.ink, 0));
      if (!hero) {
        ctx.save();
        ctx.fillStyle = ag;
        ctx.fill(area);
        ctx.restore();
      }
      ctx.save();
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      if (!c.light) {
        ctx.strokeStyle = rgba(c.ink, 0.08);
        ctx.lineWidth = hero ? 6 : 4.5;
        ctx.stroke();
      }
      ctx.strokeStyle = rgba(c.ink, hero ? 0.9 : 0.92);
      ctx.lineWidth = hero ? 1.6 : 1.5;
      ctx.stroke();
      ctx.restore();

      // ---- the two worlds ----
      const branches: { w: 0 | 1; curve: [number, number][]; prob: number; col: string }[] = [
        { w: 0, curve: g.yesCurve, prob: pY, col: c.yes },
        { w: 1, curve: g.noCurve, prob: 1 - pY, col: c.no },
      ];
      // band between them
      if (!resolvedish || rt < 1) {
        const band = new Path2D();
        const N = 28;
        for (let i = 0; i <= N; i++) {
          const [x, y] = bezier(g.yesCurve, i / N);
          if (i === 0) band.moveTo(x, y);
          else band.lineTo(x, y);
        }
        for (let i = N; i >= 0; i--) {
          const [x, y] = bezier(g.noCurve, i / N);
          band.lineTo(x, y);
        }
        band.closePath();
        const yy = g.yesCurve[3][1];
        const yn = g.noCurve[3][1];
        const bg2 = ctx.createLinearGradient(0, yy, 0, yn === yy ? yy + 1 : yn);
        const a = (hero ? 0.16 : 0.12) * (resolvedish ? 1 - rt : 1);
        bg2.addColorStop(0, rgba(c.yes, a));
        bg2.addColorStop(1, rgba(c.no, a));
        ctx.fillStyle = bg2;
        ctx.fill(band);
      }

      for (const b of branches) {
        const isWinner = resolvedish && opts.winner === b.w;
        const isLoser = resolvedish && opts.winner !== b.w;
        const emph = focus === null ? 1 : focus === b.w ? 1 : 0.4;
        const boost = focus !== null && focus === b.w ? 1.3 : 1;
        let curve = b.curve;
        if (isLoser && rt > 0.41) {
          // drain: the loser folds into the winner's path
          const k = easeInOutCubic(Math.min(1, (rt - 0.41) / 0.32));
          const other = b.w === 0 ? g.noCurve : g.yesCurve;
          curve = curve.map((pt, i) => [pt[0], pt[1] + (other[i][1] - pt[1]) * k]) as [number, number][];
        }
        const lw = ((hero ? 1.6 : 1.25) + (hero ? 2.6 : 2.0) * b.prob) * boost;
        const alpha = (0.5 + 0.5 * b.prob) * emph * (isLoser ? 1 - easeOutCubic(Math.max(0, (rt - 0.41) / 0.59)) : 1);
        ctx.save();
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(curve[0][0], curve[0][1]);
        ctx.bezierCurveTo(curve[1][0], curve[1][1], curve[2][0], curve[2][1], curve[3][0], curve[3][1]);
        if (isLoser && rt > 0) {
          // bit depth falls: the stroke breaks into an ever sparser ordered pattern
          const lv = Math.max(2, Math.round(16 * Math.pow(2 / 16, Math.min(1, rt / 0.41))));
          const dash = 2 + (16 / lv) * 2;
          ctx.setLineDash([2, dash]);
        }
        // glow: wide, faint strokes under the core (no shadowBlur: cheaper and identical on every GPU)
        if (!c.light) {
          ctx.strokeStyle = rgba(b.col, 0.05 * alpha * boost);
          ctx.lineWidth = lw * (hero ? 12 : 10);
          ctx.stroke();
          ctx.strokeStyle = rgba(b.col, 0.09 * alpha * boost);
          ctx.lineWidth = lw * (hero ? 6 : 5);
          ctx.stroke();
          ctx.strokeStyle = rgba(b.col, 0.2 * alpha * boost);
          ctx.lineWidth = lw * 2.4;
          ctx.stroke();
        }
        ctx.strokeStyle = rgba(b.col, alpha);
        ctx.lineWidth = lw * (isWinner ? 1 + 0.4 * rt : 1);
        ctx.stroke();
        ctx.restore();

        // light travelling along the branch, from now toward resolution
        if (!reduced && !resolvedish && emph > 0.5) {
          const n = hero ? 3 : 2;
          for (let i = 0; i < n; i++) {
            const u = ((opts.time / FLOW_PERIOD + i / n + b.w * 0.17) % 1 + 1) % 1;
            const [fx, fy] = bezier(curve, u);
            const r = (hero ? 2.4 : 1.9) * (0.7 + b.prob);
            const fade = Math.sin(Math.PI * u);
            const rg = ctx.createRadialGradient(fx, fy, 0, fx, fy, r * 5);
            rg.addColorStop(0, rgba(c.light ? b.col : "#ffffff", 0.85 * fade * alpha));
            rg.addColorStop(0.25, rgba(b.col, 0.5 * fade * alpha));
            rg.addColorStop(1, rgba(b.col, 0));
            ctx.fillStyle = rg;
            ctx.beginPath();
            ctx.arc(fx, fy, r * 5, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
      ctx.restore(); // reveal clip

      // ---- now marker ----
      const labelA = reducedRef.current ? 1 : Math.max(0, Math.min(1, (opts.rv - 0.7) / 0.3));
      ctx.save();
      ctx.globalAlpha = labelA;
      if (!hero) {
        ctx.strokeStyle = rgba(c.ink2, 0.35);
        ctx.setLineDash([2, 3]);
        ctx.beginPath();
        ctx.moveTo(Math.round(xNow) + 0.5, y0 - 6);
        ctx.lineTo(Math.round(xNow) + 0.5, y1);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      // the fork point breathes
      const pulse = reduced ? 0 : (Math.sin(opts.time * 2.2) + 1) / 2;
      ctx.fillStyle = rgba(c.ink, 0.14 + 0.1 * pulse);
      ctx.beginPath();
      ctx.arc(xNow, yNow, 7 + 3 * pulse, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = c.ink;
      ctx.beginPath();
      ctx.arc(xNow, yNow, 3.2, 0, Math.PI * 2);
      ctx.fill();

      // ---- time axis ----
      ctx.font = font(compact || hero ? 11 : 11.5);
      ctx.textBaseline = "alphabetic";
      ctx.fillStyle = c.ink3;
      const ty = g.h - (hero ? 8 : 9);
      if (!hero) {
        const histSpan = g.tNow - g.tMin;
        const nT = compact ? 2 : 3;
        ctx.textAlign = "center";
        for (let i = 0; i < nT; i++) {
          const t = g.tMin + (histSpan * (i + 0.5)) / nT;
          const x = g.xOfT(t);
          // keep clear of the "Now" / "Resolved 17:05" label under the fork point
          const nowHalf = ctx.measureText(p.nowLabel ?? "Now").width / 2;
          if (x + ctx.measureText(clockLabel(t, histSpan)).width / 2 > xNow - nowHalf - 10) continue;
          ctx.fillText(clockLabel(t, histSpan), x, ty);
        }
      }
      ctx.textAlign = "center";
      ctx.fillStyle = c.ink2;
      ctx.fillText(p.nowLabel ?? "Now", xNow, ty);
      ctx.textAlign = "right";
      ctx.fillStyle = c.ink3;
      ctx.fillText(p.endLabel ?? (hero ? `Resolves ${dateLabel(p.resolveTs)}` : dateLabel(p.resolveTs)), x1 - (hero ? 0 : 2), ty);

      // ---- branch end labels ----
      if (!opts.lens) {
        const ends: { w: 0 | 1; y: number; v: number; prob: number }[] = [
          { w: 0, y: g.yesCurve[3][1], v: p.cYes, prob: pY },
          { w: 1, y: g.noCurve[3][1], v: p.cNo, prob: 1 - pY },
        ];
        // keep pills apart
        const gap = compact ? 22 : 26;
        if (Math.abs(ends[0].y - ends[1].y) < gap) {
          const mid = (ends[0].y + ends[1].y) / 2;
          const up = ends[0].y <= ends[1].y ? 0 : 1;
          ends[up].y = mid - gap / 2;
          ends[1 - up].y = mid + gap / 2;
        }
        for (const e of ends) {
          if (resolvedish && opts.winner !== e.w && rt > 0.5) continue;
          const col = e.w === 0 ? c.yes : c.no;
          const name = p.worldLabels ? (e.w === 0 ? p.worldLabels.yes : p.worldLabels.no) : e.w === 0 ? "YES" : "NO";
          const txt = money(e.v);
          if (hero) {
            ctx.font = font(12, 600);
            ctx.textAlign = "right";
            ctx.textBaseline = "middle";
            // the tag sits on the outer side of its own line (above the upper world, below the lower one), and flips
            // to the inner side when the plot edge has no room, so the line never strikes through it
            const lineY = e.w === 0 ? g.yesCurve[3][1] : g.noCurve[3][1];
            const otherY = e.w === 0 ? g.noCurve[3][1] : g.yesCurve[3][1];
            const upper = lineY < otherY || (lineY === otherY && e.w === 0);
            const off = 13;
            let ly = upper ? lineY - off : lineY + off;
            if (ly < y0 + 6 || ly > y1 - 6) ly = upper ? lineY + off : lineY - off;
            ly = Math.max(y0 + 6, Math.min(y1 - 6, ly));
            ctx.fillStyle = e.w === 0 ? c.yesInk : c.noInk;
            ctx.fillText(`If ${name.replace(/^If /, "")}  ${txt}`, x1 - 4, ly);
            continue;
          }
          ctx.font = font(12, 600);
          const tw = ctx.measureText(txt).width;
          const px = x1 + 6;
          const ph = 20;
          ctx.fillStyle = col;
          roundRect(ctx, px, e.y - ph / 2, Math.max(tw + 14, padRFill(g) - 10), ph, 6);
          ctx.fill();
          ctx.fillStyle = c.light ? (e.w === 0 ? "#ffffff" : "#0d1430") : "#0a0f22";
          ctx.textAlign = "left";
          ctx.textBaseline = "middle";
          ctx.fillText(txt, px + 7, e.y + 0.5);
          if (!compact) {
            ctx.font = font(11, 500);
            ctx.fillStyle = e.w === 0 ? c.yesInk : c.noInk;
            ctx.textAlign = "right";
            const lab = `${name}  ${Math.round(e.prob * 100)}%`;
            ctx.fillText(resolvedish ? (opts.winner === e.w ? (p.resolvedLabel ? p.resolvedLabel(e.w) : "Happened") : "Void") : lab, x1 - 8, e.y + (e.y <= Math.min(ends[0].y, ends[1].y) ? -13 : 13));
          }
        }
      }

      // ---- status, top right ----
      if (!hero && !opts.lens) {
        const secs = p.resolveTs - Date.now() / 1000;
        const label = p.statusLabel && !resolvedish
          ? p.statusLabel
          : resolvedish
          ? p.resolvedLabel
            ? p.resolvedLabel(opts.winner as 0 | 1)
            : opts.winner === 0
              ? "Resolved YES"
              : "Resolved NO"
          : secs > 0
            ? `Resolves in ${countdown(secs)}`
            : "Resolving";
        ctx.font = font(11.5);
        ctx.textAlign = "right";
        ctx.textBaseline = "middle";
        ctx.fillStyle = c.ink2;
        ctx.fillText(label, x1 - 2, y0 - 16);
        if (p.symbol) {
          ctx.textAlign = "left";
          ctx.fillStyle = c.ink3;
          ctx.fillText(`${p.symbol} spot${p.timeNote ? `, ${p.timeNote}` : ""}`, x0 + 2, y0 - 16);
        }
      }
      ctx.restore();
    }

    function padRFill(g: Geom): number {
      return g.w - g.x1;
    }

    function draw(ctx: CanvasRenderingContext2D) {
      const p = propsRef.current;
      const { w, h, dpr } = sizeRef.current;
      const c = colorsRef.current;
      if (!c || w < 20 || h < 20) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const g = geometry(p, w, h);
      geomRef.current = g;
      if (!g) {
        ctx.fillStyle = c.ink3;
        ctx.font = `500 13px ${c.font}`;
        ctx.textAlign = "center";
        ctx.fillText("Waiting for price history", w / 2, h / 2);
        return;
      }
      const now = performance.now();
      const ph = phaseRef.current;
      let rt = 0;
      let winner: 0 | 1 | null = null;
      if (ph.kind === "resolving") {
        rt = reducedRef.current ? 1 : Math.min(1, (now - ph.start) / RESOLVE_MS);
        winner = ph.winner;
        if (rt >= 1) {
          phaseRef.current = { kind: "resolved", winner: ph.winner };
          p.onResolved?.(ph.winner);
        }
      } else if (ph.kind === "resolved") {
        rt = 1;
        winner = ph.winner;
      }
      const delay = p.heroRevealDelayMs ?? 0;
      const sm = p.variant === "hero" ? slowmo() : 1;
      if (revealRef.current === null) revealRef.current = now + delay * sm;
      const rv = reducedRef.current ? 1 : Math.max(0, Math.min(1, (now - revealRef.current) / ((p.revealMs ?? REVEAL_MS) * sm)));
      const time = now / 1000;
      const focus = p.world ?? null;
      scene(ctx, g, c, focus, { rt, winner, rv, time });

      const hov = hoverRef.current;
      const L = lensRef.current;
      const lensOn = !!p.lens && !g.hero && winner === null && (L.on || L.r > 0.01);
      // lens radius springs in and out
      if (p.lens) {
        const target = L.on ? 1 : 0;
        L.r += (target - L.r) * (reducedRef.current ? 1 : 0.22);
        if (Math.abs(target - L.r) < 0.01) L.r = target;
      }
      if (lensOn && focus !== null) drawLens(ctx, g, c, focus, time);
      else if (hov && !L.locked) drawCrosshair(ctx, g, c, hov.x, hov.y, focus);
    }

    function pnlFor(w: 0 | 1, price: number): number | null {
      const my = propsRef.current.myPosition;
      const pos = w === 0 ? my?.yes : my?.no;
      if (!pos || !pos.size) return null;
      return pos.size * (price - pos.entry);
    }

    function branchYAt(g: Geom, w: 0 | 1, x: number): number {
      const curve = w === 0 ? g.yesCurve : g.noCurve;
      return bezier(curve, solveBezierX(curve, x))[1];
    }

    function drawCrosshair(ctx: CanvasRenderingContext2D, g: Geom, c: Colors, hx: number, _hy: number, focus: 0 | 1 | null) {
      const p = propsRef.current;
      if (g.hero) return;
      const x = Math.max(g.x0, Math.min(g.x1, hx));
      const t = g.tOfX(x);
      ctx.save();
      ctx.strokeStyle = rgba(c.ink2, 0.5);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(Math.round(x) + 0.5, g.y0 - 4);
      ctx.lineTo(Math.round(x) + 0.5, g.y1);
      ctx.stroke();
      const rows: { col: string; label: string; value: string; sub?: string; subCol?: string }[] = [];
      const font = (s: number, wgt = 500) => `${wgt} ${s}px ${c.font}`;
      if (x <= g.xNow) {
        const v = valueAt(g.hist, t);
        const y = g.yOf(v);
        dot(ctx, x, y, c.ink, c);
        rows.push({ col: c.ink, label: p.symbol ? `${p.symbol} spot` : "Spot", value: money(v) });
      } else {
        for (const w of [0, 1] as (0 | 1)[]) {
          const y = branchYAt(g, w, x);
          const v = g.vOfY(y);
          const col = w === 0 ? c.yes : c.no;
          dot(ctx, x, y, col, c);
          const pnl = pnlFor(w, v);
          rows.push({
            col,
            label: `If ${w === 0 ? "YES" : "NO"}`,
            value: money(v),
            sub: pnl !== null ? `Your P&L ${signedMoney(pnl)}` : undefined,
            subCol: pnl !== null ? (pnl >= 0 ? c.up : c.down) : undefined,
          });
        }
        if (focus !== null) rows.sort((a, b) => (a.col === (focus === 0 ? c.yes : c.no) ? -1 : b.col === (focus === 0 ? c.yes : c.no) ? 1 : 0));
      }
      // readout card
      const when = dateLabel(t);
      ctx.font = font(12, 600);
      const lineH = 18;
      const wCard = Math.max(160, ...rows.map((r) => ctx.measureText(`${r.label}  ${r.value}`).width + 28), ...rows.map((r) => (r.sub ? ctx.measureText(r.sub).width + 28 : 0)));
      const hCard = 30 + rows.reduce((s, r) => s + lineH + (r.sub ? 16 : 0), 0);
      let cx = x + 14;
      if (cx + wCard > g.w - 4) cx = x - 14 - wCard;
      const cy = g.y0 + 4;
      ctx.fillStyle = c.light ? "rgba(255,255,255,0.96)" : rgba(c.surface, 0.94);
      ctx.strokeStyle = c.line2;
      roundRect(ctx, cx, cy, wCard, hCard, 10);
      ctx.fill();
      ctx.stroke();
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.font = font(11);
      ctx.fillStyle = c.ink3;
      ctx.fillText(x > g.xNow ? `${when}, projected` : when, cx + 12, cy + 15);
      let yy = cy + 15 + lineH;
      for (const r of rows) {
        ctx.fillStyle = r.col;
        ctx.beginPath();
        ctx.arc(cx + 15, yy, 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.font = font(12, 500);
        ctx.fillStyle = c.ink2;
        ctx.fillText(r.label, cx + 24, yy);
        ctx.font = font(12, 600);
        ctx.fillStyle = c.ink;
        ctx.textAlign = "right";
        ctx.fillText(r.value, cx + wCard - 12, yy);
        ctx.textAlign = "left";
        if (r.sub) {
          yy += 16;
          ctx.font = font(11, 500);
          ctx.fillStyle = r.subCol ?? c.ink2;
          ctx.fillText(r.sub, cx + 24, yy);
        }
        yy += lineH;
      }
      ctx.restore();
    }

    function dot(ctx: CanvasRenderingContext2D, x: number, y: number, col: string, c: Colors) {
      ctx.fillStyle = rgba(col, 0.22);
      ctx.beginPath();
      ctx.arc(x, y, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = col;
      ctx.strokeStyle = c.light ? "#ffffff" : c.bg;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(x, y, 3.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    /** The If-Only Lens: the other world, refracted, at the cursor. */
    function drawLens(ctx: CanvasRenderingContext2D, g: Geom, c: Colors, focus: 0 | 1, time: number) {
      const p = propsRef.current;
      const L = lensRef.current;
      const other: 0 | 1 = focus === 0 ? 1 : 0;
      const pOther = other === 0 ? p.pAmm : 1 - p.pAmm;
      // the lens stays inside the plot: radius capped by the plot, centre clamped so it never covers the axes or end tags
      const maxR = Math.max(8, Math.min((g.x1 - g.x0) / 2, (g.y1 - g.y0) / 2) - 2);
      const R = Math.min(maxR, (54 + 46 * Math.max(0, Math.min(1, pOther))) * easeOutCubic(L.r));
      if (R < 2) return;
      const cx = Math.max(g.x0 + R, Math.min(g.x1 - R, L.x));
      const cy = Math.max(g.y0 + R, Math.min(g.y1 - R, L.y));
      const { w, h, dpr } = sizeRef.current;
      // offscreen: the same chart, lit by the other world
      let off = offRef.current;
      if (!off) off = offRef.current = document.createElement("canvas");
      if (off.width !== Math.round(w * dpr) || off.height !== Math.round(h * dpr)) {
        off.width = Math.round(w * dpr);
        off.height = Math.round(h * dpr);
      }
      const o = off.getContext("2d");
      if (!o) return;
      o.setTransform(dpr, 0, 0, dpr, 0, 0);
      o.clearRect(0, 0, w, h);
      const col = other === 0 ? c.yes : c.no;
      // the other world's ambient light fills the lens
      o.fillStyle = c.light ? "#ffffff" : c.bg;
      o.fillRect(0, 0, w, h);
      const rg = o.createRadialGradient(cx, cy, 0, cx, cy, R * 1.4);
      rg.addColorStop(0, rgba(col, c.light ? 0.14 : 0.22));
      rg.addColorStop(1, rgba(col, c.light ? 0.04 : 0.06));
      o.fillStyle = rg;
      o.fillRect(0, 0, w, h);
      scene(o, g, c, other, { rt: 0, winner: null, rv: 1, time, lens: true });

      // composite through a circular mask, magnified slightly about the centre (refraction)
      const mag = 1.14;
      ctx.save();
      ctx.beginPath();
      ctx.rect(g.x0, g.y0, g.x1 - g.x0, g.y1 - g.y0);
      ctx.clip();
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.clip();
      ctx.setTransform(dpr * mag, 0, 0, dpr * mag, dpr * cx * (1 - mag), dpr * cy * (1 - mag));
      ctx.drawImage(off, 0, 0, w, h);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      // inner edge shading: the lens has thickness
      const edge = ctx.createRadialGradient(cx, cy, R * 0.7, cx, cy, R);
      edge.addColorStop(0, "rgba(0,0,0,0)");
      edge.addColorStop(1, c.light ? "rgba(13,20,48,0.08)" : "rgba(0,0,0,0.22)");
      ctx.fillStyle = edge;
      ctx.fillRect(cx - R, cy - R, R * 2, R * 2);
      ctx.restore();

      // rim: lit from the other world's side
      ctx.save();
      const rim = ctx.createLinearGradient(cx - R, cy - R, cx + R, cy + R);
      rim.addColorStop(0, rgba(other === 0 ? col : c.ink, other === 0 ? 0.95 : 0.25));
      rim.addColorStop(1, rgba(other === 1 ? col : c.ink, other === 1 ? 0.95 : 0.25));
      ctx.strokeStyle = rim;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.stroke();
      if (!c.light) {
        ctx.strokeStyle = rgba(col, 0.18);
        ctx.lineWidth = 6;
        ctx.stroke();
      }
      ctx.restore();

      // the counterfactual, in words: always one line on what this world means for you there
      if (L.r > 0.6) {
        const x = Math.max(g.xNow + 1, Math.min(g.x1, L.x));
        const y = branchYAt(g, other, x);
        const v = g.vOfY(y);
        const vHere = g.vOfY(branchYAt(g, focus, x));
        const pnl = pnlFor(other, v);
        const name = other === 0 ? "YES" : "NO";
        const hereName = focus === 0 ? "YES" : "NO";
        const sym = p.symbol ?? "Price";
        const wi = p.whatIf;
        const mine = focus === 0 ? p.myPosition?.yes : p.myPosition?.no;
        const otherBal = wi?.balances ? wi.balances[other] : null;
        const redeem = otherBal !== null && otherBal > 0.005 ? `; your ${money(otherBal)} ${name}$ redeem 1:1` : `; ${name}$ redeem 1:1`;
        const line1 = `If ${name} happens  ${money(v)}`;
        let line2: string;
        let tone: "up" | "down" | "muted" = "muted";
        if (pnl !== null) {
          line2 = `Your ${sym} ${(other === 0 ? p.myPosition?.yes : p.myPosition?.no)!.size > 0 ? "long" : "short"} there: P&L ${signedMoney(pnl)}`;
          tone = pnl >= 0 ? "up" : "down";
        } else if (mine && mine.size) {
          line2 = `Your ${sym} ${mine.size > 0 ? "long" : "short"} is void there${redeem}`;
        } else if (wi?.ticket && wi.ticket.world === focus && wi.ticket.size) {
          const notional = Math.abs(wi.ticket.size) * wi.ticket.entry;
          line2 = `This ${money(notional)} ${wi.ticket.size > 0 ? "long" : "short"} would be void there${redeem}`;
        } else {
          const d = vHere > 0 ? v / vHere - 1 : 0;
          line2 = `${sym} ${d >= 0 ? "+" : "−"}${Math.abs(d * 100).toFixed(1)}% vs the ${hereName} world here`;
        }
        const line3 = L.locked ? "Locked. Shift to release, click to switch" : null;
        ctx.save();
        ctx.font = `600 12px ${c.font}`;
        const tw = Math.min(g.x1 - g.x0 - 8, Math.max(ctx.measureText(line1).width, ctx.measureText(line2).width, line3 ? ctx.measureText(line3).width : 0) + 24);
        const ph = line3 ? 58 : 44;
        // the readout goes where it covers neither branch nor the lens: try the top and bottom of the future region,
        // left, centred on the lens and right, and next to the lens; keep the spot with the most room
        const clampX = (v: number) => Math.max(g.x0 + 4, Math.min(g.x1 - tw - 4, v));
        const xs = [clampX(cx - tw / 2), clampX(g.xNow + 8), clampX(g.x1 - tw - 4), clampX(g.xNow - tw / 2), clampX(g.xNow - tw - 12)];
        const ys = [g.y0 + 4, g.y1 - ph - 4, cy + R + 6, cy - R - ph - 6].filter((t) => t >= g.y0 + 2 && t + ph <= g.y1 - 2);
        // score: how many points along the box a branch crosses it (fewer is better), then the room left
        const room = (bx0: number, by0: number) => {
          let hits = 0;
          let gap = Infinity;
          for (let k = 0; k <= 10; k++) {
            const sx = Math.max(g.x0, Math.min(g.x1, bx0 + (tw * k) / 10));
            // left of "Now" there is one line, the spot history; right of it, the two branches
            const lines = sx < g.xNow ? [g.yOf(valueAt(g.hist, g.tOfX(sx)))] : [branchYAt(g, 0, sx), branchYAt(g, 1, sx)];
            for (const yy of lines) {
              const d = yy < by0 - 4 ? by0 - yy : yy > by0 + ph + 4 ? yy - (by0 + ph) : -1;
              if (d < 0) hits++;
              else gap = Math.min(gap, d);
            }
          }
          // the lens itself: distance from its centre to the box, minus its radius
          const dx = Math.max(bx0 - cx, 0, cx - (bx0 + tw));
          const dy = Math.max(by0 - cy, 0, cy - (by0 + ph));
          const lensGap = Math.hypot(dx, dy) - R;
          if (lensGap < 0) hits += 6;
          // among equally clear spots, the one nearest the lens
          return -hits * 1000 + Math.min(gap, 24) - Math.hypot(dx, dy) / 20;
        };
        let bx = xs[0];
        let by = ys[0] ?? g.y0 + 4;
        let bestRoom = -Infinity;
        for (const yy of ys)
          for (const xx of xs) {
            const r = room(xx, yy);
            if (r > bestRoom + 0.5) {
              bestRoom = r;
              bx = xx;
              by = yy;
            }
          }
        ctx.globalAlpha = L.r > 0.85 ? 1 : Math.max(0, (L.r - 0.6) / 0.25);
        ctx.fillStyle = c.light ? "#ffffff" : c.surface;
        ctx.strokeStyle = rgba(col, 0.6);
        roundRect(ctx, bx, by, tw, ph, 14);
        ctx.fill();
        ctx.stroke();
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillStyle = other === 0 ? c.yesInk : c.noInk;
        ctx.fillText(line1, bx + tw / 2, by + 15);
        ctx.font = `500 11px ${c.font}`;
        ctx.fillStyle = tone === "up" ? c.up : tone === "down" ? c.down : c.ink2;
        ctx.fillText(line2, bx + tw / 2, by + 31);
        if (line3) {
          ctx.fillStyle = c.ink3;
          ctx.fillText(line3, bx + tw / 2, by + 46);
        }
        ctx.restore();
      }
    }

    // pointer: crosshair, lens and long-press
    const press = useRef<{ timer: ReturnType<typeof setTimeout> | null; x: number; y: number }>({ timer: null, x: 0, y: 0 });
    const onMove = (e: React.PointerEvent) => {
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
      const x = e.clientX - r.left;
      const y = e.clientY - r.top;
      hoverRef.current = { x, y };
      const L = lensRef.current;
      const g = geomRef.current;
      if (props.lens && g && !L.locked) {
        if (e.pointerType === "mouse") {
          // the lens forms over the future, where the worlds differ; the past has only one world
          L.on = x > g.xNow + 8 && x < g.x1 && y > g.y0 - 6 && y < g.y1 + 6;
        }
        L.x = x;
        // the lens rides the other world's branch at the cursor's time, so it always shows that world there
        const other: 0 | 1 = props.world === 1 ? 0 : 1;
        L.y = x > g.xNow ? branchYAt(g, other, Math.min(g.x1, x)) : y;
      }
      if (press.current.timer && Math.hypot(x - press.current.x, y - press.current.y) > 10) {
        clearTimeout(press.current.timer);
        press.current.timer = null;
      }
      dirtyRef.current = true;
    };
    const onLeave = () => {
      hoverRef.current = null;
      if (!lensRef.current.locked) lensRef.current.on = false;
      dirtyRef.current = true;
    };
    const onDown = (e: React.PointerEvent) => {
      if (!props.lens || e.pointerType === "mouse") return;
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
      press.current.x = e.clientX - r.left;
      press.current.y = e.clientY - r.top;
      press.current.timer = setTimeout(() => {
        const L = lensRef.current;
        L.on = true;
        L.x = press.current.x;
        L.y = press.current.y - 40;
        dirtyRef.current = true;
      }, 380);
    };
    const onUp = (e: React.PointerEvent) => {
      if (press.current.timer) clearTimeout(press.current.timer);
      press.current.timer = null;
      if (e.pointerType !== "mouse" && !lensRef.current.locked) {
        lensRef.current.on = false;
        hoverRef.current = null;
        dirtyRef.current = true;
      }
    };
    const onClick = () => {
      const L = lensRef.current;
      if (props.lens && L.on && props.world !== undefined && props.onLensSwitch) props.onLensSwitch(props.world === 0 ? 1 : 0);
    };

    return (
      <div
        ref={wrapRef}
        className={`relative h-full w-full touch-pan-y select-none ${props.className ?? ""}`}
        onPointerMove={onMove}
        onPointerLeave={onLeave}
        onPointerDown={onDown}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onClick={onClick}
        onContextMenu={(e) => props.lens && e.preventDefault()}
        style={{ cursor: props.lens ? "crosshair" : undefined }}
      >
        <canvas ref={canvasRef} role="img" aria-label={props.ariaLabel ?? "Fork chart"} className="absolute inset-0" />
      </div>
    );
  },
);
