"use client";

import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef } from "react";
import type { ForkChartHandle, ForkChartProps, SpotPoint, BranchPoint } from "./types";
import { niceTicks, hexToRgb, rgba, lerpColor, bezier, solveBezierX, easeOutCubic, easeInOutCubic } from "./geometry";
import { countdown, priceDp } from "@/lib/format";

type Phase =
  | { kind: "open" }
  | { kind: "resolving"; winner: 0 | 1; start: number; particles: Particle[] }
  | { kind: "resolved"; winner: 0 | 1 };

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  delay: number;
}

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
  up: string;
  down: string;
  font: string;
}

const RESOLVE_MS = 650;
const RESOLVE_MS_REDUCED = 300;
const FLOW_PERIOD = 3.6; // seconds for a dot to travel now -> resolve
const REVEAL_MS = 900;

function readColors(el: HTMLElement): Colors {
  const cs = getComputedStyle(document.documentElement);
  const v = (n: string, f: string) => cs.getPropertyValue(n).trim() || f;
  const font = getComputedStyle(el).fontFamily || "system-ui, sans-serif";
  return {
    bg: v("--bg", "#0c1124"),
    surface: v("--surface", "#141a33"),
    raised: v("--raised", "#1b2242"),
    line: v("--line", "#28304f"),
    line2: v("--line-2", "#343d62"),
    ink: v("--ink", "#e9ecf7"),
    ink2: v("--ink-2", "#9aa3c4"),
    ink3: v("--ink-3", "#6f799c"),
    yes: v("--yes", "#6b8cff"),
    no: v("--no", "#f4b740"),
    up: v("--up", "#34c98e"),
    down: v("--down", "#f2555a"),
    font,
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

function nearest<T>(arr: T[], key: (x: T) => number, v: number): T | undefined {
  if (!arr.length) return undefined;
  const i = lowerBound(arr, key, v);
  if (i <= 0) return arr[0];
  if (i >= arr.length) return arr[arr.length - 1];
  return v - key(arr[i - 1]) < key(arr[i]) - v ? arr[i - 1] : arr[i];
}

function fmtPrice(v: number): string {
  const d = priceDp(v);
  return `$${v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })}`;
}

function fmtSigned(v: number): string {
  const d = Math.abs(v) >= 1000 ? 0 : 2;
  const s = Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
  return `${v >= 0 ? "+" : "−"}$${s}`;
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

export const ForkChart = forwardRef<ForkChartHandle, ForkChartProps>(function ForkChart(props, ref) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const propsRef = useRef(props);
  const phaseRef = useRef<Phase>(props.status.kind === "resolved" ? { kind: "resolved", winner: props.status.winner } : { kind: "open" });
  const hoverRef = useRef<{ x: number; y: number } | null>(null);
  const sizeRef = useRef({ w: 0, h: 0, dpr: 1 });
  const colorsRef = useRef<Colors | null>(null);
  const reducedRef = useRef(false);
  const visibleRef = useRef(true);
  const dirtyRef = useRef(true);
  const rafRef = useRef(0);
  const layerRef = useRef<HTMLCanvasElement | null>(null);
  const lastStatusRef = useRef(props.status);
  const geomRef = useRef<Geom | null>(null);
  const revealRef = useRef<number | null>(null);

  useEffect(() => {
    propsRef.current = props;
    dirtyRef.current = true;
  });

  const startResolve = useCallback((winner: 0 | 1) => {
    const g = geomRef.current;
    const particles: Particle[] = [];
    if (g && !reducedRef.current) {
      const loser = winner === 0 ? 1 : 0;
      const curve = loser === 0 ? g.yesCurve : g.noCurve;
      const away = (loser === 0 ? g.yYesEnd : g.yNoEnd) < (winner === 0 ? g.yYesEnd : g.yNoEnd) ? -1 : 1;
      const N = 90;
      for (let i = 0; i < N; i++) {
        const u = 0.04 + (0.96 * i) / (N - 1);
        const [x, y] = bezier(curve, u);
        particles.push({
          x,
          y,
          vx: (Math.random() - 0.25) * 46 * (0.4 + u),
          vy: away * (8 + Math.random() * 34) * (0.3 + u) + (Math.random() - 0.5) * 10,
          r: 0.8 + Math.random() * 1.6,
          delay: u * 0.35 * RESOLVE_MS,
        });
      }
    }
    phaseRef.current = { kind: "resolving", winner, start: performance.now(), particles };
    dirtyRef.current = true;
  }, []);

  useImperativeHandle(ref, () => ({
    resolve: (w) => startResolve(w),
    reset: () => {
      phaseRef.current = { kind: "open" };
      dirtyRef.current = true;
    },
  }));

  // Animate when the status prop flips from open to resolved.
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
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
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

    // Fonts may arrive after first paint.
    document.fonts?.ready.then(() => {
      colorsRef.current = readColors(wrap);
      dirtyRef.current = true;
    });

    let lastCountdownSec = -1;
    const loop = (ts: number) => {
      rafRef.current = requestAnimationFrame(loop);
      if (!visibleRef.current || document.hidden) return;
      const phase = phaseRef.current;
      const revealMs = propsRef.current.revealMs ?? REVEAL_MS;
      const revealing = !reducedRef.current && (revealRef.current === null || performance.now() - revealRef.current < revealMs + 50);
      const animating = revealing || phase.kind === "resolving" || (!reducedRef.current && phase.kind === "open");
      const sec = Math.floor(Date.now() / 1000);
      if (sec !== lastCountdownSec) {
        lastCountdownSec = sec;
        dirtyRef.current = true;
      }
      if (!animating && !dirtyRef.current) return;
      dirtyRef.current = false;
      draw(ctx, ts);
    };
    rafRef.current = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(rafRef.current);
      ro.disconnect();
      io.disconnect();
      mo.disconnect();
      mq.removeEventListener("change", onMq);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function draw(ctx: CanvasRenderingContext2D, ts: number) {
    const p = propsRef.current;
    const { w, h, dpr } = sizeRef.current;
    const c = colorsRef.current;
    if (!c || w < 20 || h < 20) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const compact = !!p.compact || w < 520;
    const font = (size: number, weight = 500) => `${weight} ${size}px ${c.font}`;

    // ---------- layout ----------
    const padL = compact ? 4 : 8;
    const padR = compact ? 62 : 92;
    const padT = compact ? 26 : 36;
    const padB = compact ? 22 : 30;
    const x0 = padL;
    const x1 = w - padR;
    const y0 = padT;
    const y1 = h - padB;
    const split = p.splitAt ?? (compact ? 0.56 : 0.6);
    const xNow = x0 + (x1 - x0) * split;

    const hist = p.history.filter((pt) => pt.t <= p.now);
    if (hist.length < 2) {
      ctx.fillStyle = c.ink3;
      ctx.font = font(13);
      ctx.textAlign = "center";
      ctx.fillText("Waiting for price history", w / 2, h / 2);
      return;
    }
    const tMin = hist[0].t;
    const tNow = p.now;
    const tEnd = Math.max(p.resolveTs, tNow + 60);
    const br = (p.branches ?? []).filter((b) => b.t >= tMin && b.t <= tNow);
    const spotNow = hist[hist.length - 1].p;

    const xOfT = (t: number) =>
      t <= tNow ? x0 + ((t - tMin) / Math.max(1, tNow - tMin)) * (xNow - x0) : xNow + ((t - tNow) / (tEnd - tNow)) * (x1 - xNow);
    const tOfX = (x: number) =>
      x <= xNow ? tMin + ((x - x0) / (xNow - x0)) * (tNow - tMin) : tNow + ((x - xNow) / (x1 - xNow)) * (tEnd - tNow);

    let lo = Infinity;
    let hi = -Infinity;
    for (const pt of hist) {
      lo = Math.min(lo, pt.p);
      hi = Math.max(hi, pt.p);
    }
    for (const b of br) {
      lo = Math.min(lo, b.cYes, b.cNo);
      hi = Math.max(hi, b.cYes, b.cNo);
    }
    lo = Math.min(lo, p.cYes, p.cNo);
    hi = Math.max(hi, p.cYes, p.cNo);
    if (p.threshold && p.threshold > lo * 0.9 && p.threshold < hi * 1.1) {
      lo = Math.min(lo, p.threshold);
      hi = Math.max(hi, p.threshold);
    }
    const span = Math.max(hi - lo, spotNow * 0.004);
    lo -= span * 0.12;
    hi += span * 0.12;
    const yOf = (v: number) => y1 - ((v - lo) / (hi - lo)) * (y1 - y0);
    const vOfY = (y: number) => lo + ((y1 - y) / (y1 - y0)) * (hi - lo);

    const yNow = yOf(spotNow);
    const yYesEnd = yOf(p.cYes);
    const yNoEnd = yOf(p.cNo);
    const fw = x1 - xNow;
    const mkCurve = (yEnd: number): [number, number][] => [
      [xNow, yNow],
      [xNow + fw * 0.38, yNow],
      [xNow + fw * 0.52, yEnd],
      [x1, yEnd],
    ];
    const yesCurve = mkCurve(yYesEnd);
    const noCurve = mkCurve(yNoEnd);
    geomRef.current = { yesCurve, noCurve, yYesEnd, yNoEnd };

    const phase = phaseRef.current;
    const now = performance.now();
    let rt = 0; // resolve progress 0..1
    let winner: 0 | 1 | null = null;
    if (phase.kind === "resolving") {
      const dur = reducedRef.current ? RESOLVE_MS_REDUCED : RESOLVE_MS;
      rt = Math.min(1, (now - phase.start) / dur);
      winner = phase.winner;
      if (rt >= 1) {
        // particles keep drifting a little longer than the strokes
        const done = (now - phase.start) / dur >= 1.25 || reducedRef.current;
        if (done) {
          phaseRef.current = { kind: "resolved", winner: phase.winner };
          p.onResolved?.(phase.winner);
        }
      }
    } else if (phase.kind === "resolved") {
      rt = 1;
      winner = phase.winner;
    }
    const resolvedish = winner !== null;

    // ---------- future region ----------
    ctx.fillStyle = rgba(c.raised, p.quiet ? 0.22 : compact ? 0.35 : 0.42);
    ctx.fillRect(xNow, y0 - 8, x1 - xNow, y1 - y0 + 16);

    // ---------- grid + price axis ----------
    const ticks = niceTicks(lo, hi, compact || p.quiet ? 4 : 6);
    const pillYs = [yYesEnd, yNoEnd];
    ctx.font = font(compact ? 11 : 12);
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    for (const tv of ticks) {
      const y = Math.round(yOf(tv)) + 0.5;
      if (y < y0 - 4 || y > y1 + 4) continue;
      ctx.strokeStyle = rgba(c.line, p.quiet ? 0.45 : 0.75);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x0, y);
      ctx.lineTo(x1, y);
      ctx.stroke();
      if (pillYs.some((py) => Math.abs(py - y) < (compact ? 14 : 22))) continue;
      ctx.fillStyle = c.ink3;
      ctx.fillText(fmtTick(tv), x1 + 10, y);
    }

    // ---------- first-paint reveal: the line draws itself once ----------
    if (revealRef.current === null) revealRef.current = performance.now();
    const rv = reducedRef.current ? 1 : Math.min(1, (performance.now() - revealRef.current) / (p.revealMs ?? REVEAL_MS));
    const rvE = easeInOutCubic(rv);
    const labelA = reducedRef.current ? 1 : Math.max(0, Math.min(1, (rv - 0.7) / 0.3));
    ctx.save();
    if (rv < 1) {
      ctx.beginPath();
      ctx.rect(0, 0, x0 + (x1 - x0 + 4) * rvE, h);
      ctx.clip();
    }

    // ---------- condition line (its label is drawn later, on a chip above the price line) ----------
    let condLabelY: number | null = null;
    if (p.threshold) {
      const y = Math.round(yOf(p.threshold)) + 0.5;
      if (y > y0 && y < y1) {
        ctx.save();
        ctx.setLineDash([3, 4]);
        ctx.strokeStyle = rgba(c.ink2, 0.55);
        ctx.beginPath();
        ctx.moveTo(x0, y);
        ctx.lineTo(x1, y);
        ctx.stroke();
        ctx.restore();
        if (!compact && !p.quiet) condLabelY = y;
      }
    }

    // ---------- branch premium history (the two worlds, already priced) ----------
    if (br.length > 1 && p.showWorldHistory) {
      const fade = resolvedish ? 1 - 0.6 * rt : 1;
      // band
      ctx.beginPath();
      br.forEach((b, i) => (i ? ctx.lineTo(xOfT(b.t), yOf(b.cYes)) : ctx.moveTo(xOfT(b.t), yOf(b.cYes))));
      for (let i = br.length - 1; i >= 0; i--) ctx.lineTo(xOfT(br[i].t), yOf(br[i].cNo));
      ctx.closePath();
      const gb = ctx.createLinearGradient(0, yOf(Math.max(p.cYes, p.cNo)), 0, yOf(Math.min(p.cYes, p.cNo)));
      const topIsYes = p.cYes >= p.cNo;
      gb.addColorStop(0, rgba(topIsYes ? c.yes : c.no, 0.065 * fade));
      gb.addColorStop(1, rgba(topIsYes ? c.no : c.yes, 0.065 * fade));
      ctx.fillStyle = gb;
      ctx.fill();
      // edges
      const edge = (key: "cYes" | "cNo", col: string) => {
        ctx.beginPath();
        br.forEach((b, i) => (i ? ctx.lineTo(xOfT(b.t), yOf(b[key])) : ctx.moveTo(xOfT(b.t), yOf(b[key]))));
        ctx.strokeStyle = rgba(col, 0.38 * fade);
        ctx.lineWidth = 1;
        ctx.stroke();
      };
      edge("cYes", c.yes);
      edge("cNo", c.no);
    }

    // ---------- spot history ----------
    ctx.beginPath();
    hist.forEach((pt, i) => (i ? ctx.lineTo(xOfT(pt.t), yOf(pt.p)) : ctx.moveTo(xOfT(pt.t), yOf(pt.p))));
    ctx.strokeStyle = c.ink;
    ctx.lineWidth = compact ? 1.5 : 1.75;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.stroke();

    // ---------- now line ----------
    ctx.save();
    ctx.setLineDash([2, 4]);
    ctx.strokeStyle = rgba(c.ink3, 0.8);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(Math.round(xNow) + 0.5, y0 - 8);
    ctx.lineTo(Math.round(xNow) + 0.5, y1 + 6);
    ctx.stroke();
    ctx.restore();

    // resolve line
    ctx.strokeStyle = rgba(c.line2, 1);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(Math.round(x1) + 0.5, y0 - 8);
    ctx.lineTo(Math.round(x1) + 0.5, y1 + 6);
    ctx.stroke();

    const pYes = Math.min(1, Math.max(0, p.pAmm));
    const probOf = (wd: 0 | 1) => (wd === 0 ? pYes : 1 - pYes);

    // ---------- gap shading ----------
    const gapAlpha = resolvedish ? 1 - easeOutCubic(rt) : 1;
    if (gapAlpha > 0.01) {
      const layer = layerRef.current ?? (layerRef.current = document.createElement("canvas"));
      if (layer.width !== ctx.canvas.width || layer.height !== ctx.canvas.height) {
        layer.width = ctx.canvas.width;
        layer.height = ctx.canvas.height;
      }
      const lc = layer.getContext("2d");
      if (lc) {
        lc.setTransform(dpr, 0, 0, dpr, 0, 0);
        lc.clearRect(0, 0, w, h);
        lc.beginPath();
        const S = 48;
        for (let i = 0; i <= S; i++) {
          const [x, y] = bezier(yesCurve, i / S);
          if (i) lc.lineTo(x, y);
          else lc.moveTo(x, y);
        }
        for (let i = S; i >= 0; i--) {
          const [x, y] = bezier(noCurve, i / S);
          lc.lineTo(x, y);
        }
        lc.closePath();
        const g = lc.createLinearGradient(0, Math.min(yYesEnd, yNoEnd), 0, Math.max(yYesEnd, yNoEnd));
        const yesTop = yYesEnd <= yNoEnd;
        g.addColorStop(0, rgba(yesTop ? c.yes : c.no, 0.2));
        g.addColorStop(0.5, rgba(c.ink3, 0.06));
        g.addColorStop(1, rgba(yesTop ? c.no : c.yes, 0.2));
        lc.fillStyle = g;
        lc.fill();
        lc.globalCompositeOperation = "destination-in";
        const hg = lc.createLinearGradient(xNow, 0, x1, 0);
        hg.addColorStop(0, "rgba(0,0,0,0)");
        hg.addColorStop(0.45, "rgba(0,0,0,0.7)");
        hg.addColorStop(1, "rgba(0,0,0,1)");
        lc.fillStyle = hg;
        lc.fillRect(xNow, 0, x1 - xNow + 1, h);
        lc.globalCompositeOperation = "source-over";
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalAlpha = gapAlpha;
        ctx.drawImage(layer, 0, 0);
        ctx.restore();
      }
    }

    // ---------- branches ----------
    const drawCurve = (curve: [number, number][], upto = 1) => {
      ctx.beginPath();
      ctx.moveTo(curve[0][0], curve[0][1]);
      if (upto >= 1) {
        ctx.bezierCurveTo(curve[1][0], curve[1][1], curve[2][0], curve[2][1], curve[3][0], curve[3][1]);
      } else {
        const S = 40;
        for (let i = 1; i <= S; i++) {
          const [x, y] = bezier(curve, (i / S) * upto);
          ctx.lineTo(x, y);
        }
      }
    };

    const branchStyle = (wd: 0 | 1) => {
      const pr = probOf(wd);
      return { width: 1.25 + 2.75 * pr, alpha: 0.42 + 0.58 * pr };
    };

    for (const wd of [1, 0] as (0 | 1)[]) {
      const curve = wd === 0 ? yesCurve : noCurve;
      const col = wd === 0 ? c.yes : c.no;
      const st = branchStyle(wd);
      if (winner === null) {
        drawCurve(curve);
        ctx.strokeStyle = rgba(col, st.alpha);
        ctx.lineWidth = st.width;
        ctx.stroke();
      } else if (wd === winner) {
        const k = easeInOutCubic(rt);
        drawCurve(curve);
        ctx.strokeStyle = lerpColor(rgba(col, st.alpha), c.ink, k);
        ctx.lineWidth = st.width + ((compact ? 1.5 : 1.75) - st.width) * k;
        ctx.stroke();
      } else {
        // loser: fade out (crossfade under reduced motion), then a faint ghost once resolved
        const fadeA = Math.pow(1 - rt, 2) * st.alpha;
        if (fadeA > 0.01) {
          drawCurve(curve);
          ctx.strokeStyle = rgba(col, fadeA);
          ctx.lineWidth = st.width;
          ctx.stroke();
        }
        if (rt >= 1 || phase.kind === "resolved") {
          ctx.save();
          ctx.setLineDash([2, 5]);
          drawCurve(curve);
          ctx.strokeStyle = rgba(col, 0.22);
          ctx.lineWidth = 1;
          ctx.stroke();
          ctx.restore();
        }
      }
    }

    // ---------- flow dots (live, not under reduced motion) ----------
    if (!reducedRef.current && winner === null) {
      const tsec = ts / 1000;
      for (const wd of [0, 1] as (0 | 1)[]) {
        const curve = wd === 0 ? yesCurve : noCurve;
        const col = wd === 0 ? c.yes : c.no;
        const pr = probOf(wd);
        const n = Math.round(2 + pr * 6);
        for (let i = 0; i < n; i++) {
          const u = ((tsec / FLOW_PERIOD) * (0.8 + 0.4 * pr) + i / n + wd * 0.13) % 1;
          const [x, y] = bezier(curve, u);
          const a = Math.sin(Math.PI * u) * (0.35 + 0.65 * pr);
          ctx.beginPath();
          ctx.arc(x, y, 1.6 + pr * 0.9, 0, Math.PI * 2);
          ctx.fillStyle = rgba(col, a);
          ctx.fill();
        }
      }
    }

    // ---------- dissolve particles ----------
    if (phase.kind === "resolving" && phase.particles.length) {
      const loserCol = phase.winner === 0 ? c.no : c.yes;
      const el = now - phase.start;
      for (const pt of phase.particles) {
        const e = Math.max(0, Math.min(1, (el - pt.delay) / (RESOLVE_MS * 0.9)));
        if (e <= 0 || e >= 1) continue;
        const k = easeOutCubic(e);
        const x = pt.x + pt.vx * k;
        const y = pt.y + pt.vy * k;
        ctx.beginPath();
        ctx.arc(x, y, pt.r * (1 - e * 0.6), 0, Math.PI * 2);
        ctx.fillStyle = rgba(loserCol, 0.85 * (1 - e));
        ctx.fill();
      }
    }

    // ---------- landing pulse ----------
    if (winner !== null && phase.kind === "resolving" && !reducedRef.current) {
      const e = Math.max(0, (rt - 0.45) / 0.55);
      if (e > 0 && e < 1) {
        const yW = winner === 0 ? yYesEnd : yNoEnd;
        ctx.beginPath();
        ctx.arc(x1, yW, 4 + 16 * easeOutCubic(e), 0, Math.PI * 2);
        ctx.strokeStyle = rgba(c.ink, 0.55 * (1 - e));
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    }

    // ---------- fork node ----------
    ctx.beginPath();
    ctx.arc(xNow, yNow, compact ? 3.5 : 4.5, 0, Math.PI * 2);
    ctx.fillStyle = c.ink;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(xNow, yNow, compact ? 6.5 : 8, 0, Math.PI * 2);
    ctx.strokeStyle = rgba(c.ink, 0.25);
    ctx.lineWidth = 1;
    ctx.stroke();

    // end dots
    for (const wd of [0, 1] as (0 | 1)[]) {
      if (winner !== null && wd !== winner && rt > 0.5) continue;
      const y = wd === 0 ? yYesEnd : yNoEnd;
      const col = winner === wd ? lerpColor(wd === 0 ? c.yes : c.no, c.ink, easeInOutCubic(rt)) : wd === 0 ? c.yes : c.no;
      ctx.beginPath();
      ctx.arc(x1, y, compact ? 3 : 3.5, 0, Math.PI * 2);
      ctx.fillStyle = col;
      ctx.fill();
    }

    ctx.restore();
    ctx.globalAlpha = labelA;

    // ---------- impact label ----------
    const impact = p.cYes - p.cNo;
    if (!compact && winner === null && Math.abs(impact / spotNow) >= 0.0005) {
      const ux = solveBezierX(yesCurve, xNow + fw * 0.78);
      const [lx, ly1] = bezier(yesCurve, ux);
      const [, ly2] = bezier(noCurve, ux);
      const gapPx = Math.abs(ly2 - ly1);
      const l1 = p.impactCaption ?? "Impact";
      const l2 = p.impactCaption
        ? `${fmtSigned(impact).slice(1)} ${impact >= 0 ? "higher" : "lower"}  (${impact >= 0 ? "+" : "−"}${Math.abs((impact / spotNow) * 100).toFixed(2)}%)`
        : `${fmtSigned(impact)}  ${impact >= 0 ? "+" : "−"}${Math.abs((impact / spotNow) * 100).toFixed(2)}%`;
      ctx.font = font(12, 500);
      const t1 = ctx.measureText(l1).width;
      ctx.font = font(13, 600);
      const tw = Math.max(ctx.measureText(l2).width, t1, 40);
      const bw = tw + 20;
      const bh = 40;
      let by = (ly1 + ly2) / 2 - bh / 2;
      if (gapPx < bh + 10) by = Math.min(ly1, ly2) - bh - 10;
      by = Math.max(y0 - 4, Math.min(y1 - bh, by));
      const bx = Math.min(x1 - bw - 10, lx - bw / 2);
      roundRect(ctx, bx, by, bw, bh, 8);
      ctx.fillStyle = rgba(c.surface, 0.88);
      ctx.fill();
      ctx.strokeStyle = rgba(c.line, 1);
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.textAlign = "left";
      ctx.textBaseline = "alphabetic";
      ctx.font = font(p.impactCaption ? 12 : 11, 500);
      ctx.fillStyle = c.ink2;
      ctx.fillText(l1, bx + 10, by + 16);
      ctx.font = font(13, 600);
      ctx.fillStyle = c.ink;
      ctx.fillText(l2, bx + 10, by + 32);
    }

    // ---------- no impact priced yet: say so instead of leaving a flat line unexplained ----------
    if (winner === null && Math.abs(impact / spotNow) < 0.0005) {
      const msg = `Both worlds price ${p.symbol ?? "it"} the same so far`;
      ctx.font = font(compact ? 11 : 12, 500);
      ctx.fillStyle = c.ink3;
      ctx.textAlign = "center";
      ctx.textBaseline = "alphabetic";
      const lx = xNow + (x1 - xNow) / 2;
      const below = yNow + 26 < y1 - 8;
      ctx.fillText(msg, lx, below ? yNow + 24 : yNow - 14);
      ctx.textAlign = "left";
    }

    // ---------- end labels (right gutter) ----------
    {
      const items: { wd: 0 | 1; y: number }[] = [
        { wd: 0, y: yYesEnd },
        { wd: 1, y: yNoEnd },
      ];
      const minSep = compact ? 26 : 38;
      items.sort((a, b) => a.y - b.y);
      if (items[1].y - items[0].y < minSep) {
        const mid = (items[0].y + items[1].y) / 2;
        items[0].y = mid - minSep / 2;
        items[1].y = mid + minSep / 2;
      }
      for (const it of items) {
        const isW = winner === it.wd;
        const isL = winner !== null && !isW;
        const a = isL ? Math.max(0, 1 - rt * 1.4) : 1;
        if (a <= 0.02 && !(phase.kind === "resolved" && isL)) continue;
        const col = it.wd === 0 ? c.yes : c.no;
        const v = it.wd === 0 ? p.cYes : p.cNo;
        const bx = x1 + 8;
        const bw = padR - 12;
        const bh = compact ? 22 : 34;
        const by = it.y - bh / 2;
        if (phase.kind === "resolved" && isL) {
          ctx.font = font(compact ? 10 : 11, 500);
          ctx.fillStyle = c.ink3;
          ctx.textAlign = "left";
          ctx.textBaseline = "middle";
          ctx.fillText(it.wd === 0 ? "YES void" : "NO void", bx + 4, it.y);
          continue;
        }
        ctx.globalAlpha = a * labelA;
        roundRect(ctx, bx, by, bw, bh, 8);
        ctx.fillStyle = isW ? rgba(c.ink, 0.08 + 0.04 * (1 - rt)) : rgba(col, 0.14);
        ctx.fill();
        ctx.strokeStyle = isW ? lerpColor(rgba(col, 0.5), rgba(c.ink, 0.35), rt) : rgba(col, 0.45);
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.textAlign = "left";
        ctx.textBaseline = "alphabetic";
        if (compact) {
          ctx.font = font(11, 600);
          ctx.fillStyle = isW ? c.ink : col;
          ctx.fillText(fmtTick(v), bx + 7, by + 15);
        } else {
          ctx.font = font(13, 600);
          ctx.fillStyle = isW ? c.ink : col;
          ctx.fillText(fmtPrice(v), bx + 8, by + 15);
          ctx.font = font(11, 500);
          ctx.fillStyle = c.ink2;
          const name = p.worldLabels ? (it.wd === 0 ? p.worldLabels.yes : p.worldLabels.no) : it.wd === 0 ? "YES" : "NO";
          let sub = isW ? (rt >= 1 ? "Landed" : "Landing") : `${name} ${Math.round(probOf(it.wd) * 100)}%`;
          if (!isW && ctx.measureText(sub).width > bw - 12) sub = name;
          ctx.fillText(sub, bx + 8, by + 28);
        }
        ctx.globalAlpha = labelA;
      }
    }

    // ---------- condition label: on a surface chip so the price line never runs through it ----------
    if (condLabelY !== null && p.threshold) {
      const text = p.thresholdLabel ?? `Condition ${fmtPrice(p.threshold)}`;
      ctx.font = font(12, 500);
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      const tw = ctx.measureText(text).width;
      const bx = x0 + 6;
      const by = condLabelY - 13;
      ctx.fillStyle = rgba(c.surface, 0.92);
      ctx.beginPath();
      ctx.roundRect(bx - 6, by - 9, tw + 12, 18, 6);
      ctx.fill();
      ctx.fillStyle = c.ink2;
      ctx.fillText(text, bx, by + 0.5);
      ctx.textBaseline = "alphabetic";
    }

    // ---------- top labels: countdown ----------
    ctx.textBaseline = "alphabetic";
    {
      const secs = p.resolveTs - Date.now() / 1000;
      const label = resolvedish
        ? p.resolvedLabel
          ? p.resolvedLabel(winner as 0 | 1)
          : winner === 0
            ? "Resolved YES"
            : "Resolved NO"
        : secs > 0
          ? `Resolves in ${countdown(secs)}`
          : "Resolving";
      ctx.font = font(compact ? 11 : 12, 600);
      ctx.fillStyle = resolvedish ? c.ink : c.ink2;
      ctx.textAlign = "right";
      ctx.fillText(label, x1 - 6, y0 - (compact ? 12 : 16));
      ctx.textAlign = "left";
      ctx.font = font(compact ? 11 : 12, 500);
      ctx.fillStyle = c.ink3;
      if (!p.quiet && (!compact || w > 380)) ctx.fillText(`${p.symbol ? `${p.symbol} spot` : "Spot"}${p.timeNote && !compact ? `, ${p.timeNote}` : ""}`, x0 + 2, y0 - (compact ? 12 : 16));
    }

    // ---------- time axis ----------
    ctx.font = font(compact ? 10 : 11, 500);
    ctx.fillStyle = c.ink3;
    ctx.textBaseline = "alphabetic";
    const ay = h - (compact ? 6 : 10);
    {
      const histSpan = tNow - tMin;
      const nT = compact ? 2 : Math.max(2, Math.floor((xNow - x0) / 110));
      ctx.textAlign = "center";
      for (let i = 0; i < nT; i++) {
        const t = tMin + ((i + 0.5) / nT) * histSpan;
        const x = xOfT(t);
        if (x > xNow - 40) continue;
        ctx.fillText(clockLabel(t, histSpan), x, ay);
      }
      ctx.fillStyle = c.ink2;
      ctx.font = font(compact ? 10 : 11, 600);
      ctx.fillText(p.nowLabel ?? "Now", xNow, ay);
      ctx.textAlign = "right";
      ctx.fillStyle = c.ink3;
      ctx.font = font(compact ? 10 : 11, 500);
      ctx.fillText(p.endLabel ?? dateLabel(p.resolveTs), x1 + (compact ? 0 : 2), ay);
    }

    ctx.globalAlpha = 1;

    // ---------- crosshair ----------
    const hv = hoverRef.current;
    if (hv && hv.x >= x0 && hv.x <= x1 && hv.y >= y0 - 10 && hv.y <= y1 + 10) {
      const x = Math.round(hv.x) + 0.5;
      ctx.strokeStyle = rgba(c.ink2, 0.5);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, y0 - 8);
      ctx.lineTo(x, y1 + 6);
      ctx.stroke();
      const rows: { label: string; value: string; color?: string }[] = [];
      let title = "";
      if (hv.x <= xNow) {
        const t = tOfX(hv.x);
        const sp = nearest<SpotPoint>(hist, (q) => q.t, t);
        const bp = nearest<BranchPoint>(br, (q) => q.t, t);
        if (sp) {
          title = dateLabel(sp.t);
          const sx = xOfT(sp.t);
          dot(ctx, sx, yOf(sp.p), c.ink, c.surface);
          rows.push({ label: "Spot", value: fmtPrice(sp.p) });
        }
        if (bp && Math.abs(bp.t - t) < (tNow - tMin) / 20) {
          if (p.showWorldHistory) {
            const bx = xOfT(bp.t);
            if (!resolvedish || winner === 0) dot(ctx, bx, yOf(bp.cYes), c.yes, c.surface);
            if (!resolvedish || winner === 1) dot(ctx, bx, yOf(bp.cNo), c.no, c.surface);
          }
          rows.push({ label: "YES world", value: fmtPrice(bp.cYes), color: c.yes });
          rows.push({ label: "NO world", value: fmtPrice(bp.cNo), color: c.no });
          rows.push({ label: "Impact", value: fmtSigned(bp.cYes - bp.cNo) });
          pnlRows(rows, bp.cYes, bp.cNo);
        }
      } else {
        const u = solveBezierX(yesCurve, hv.x);
        const [bx, byY] = bezier(yesCurve, u);
        const [, byN] = bezier(noCurve, u);
        const t = tOfX(hv.x);
        const left = t - Date.now() / 1000;
        title = left > 0 ? `${dateLabel(t)}, in ${countdown(left)}` : dateLabel(t);
        if (winner === null || winner === 0) dot(ctx, bx, byY, c.yes, c.surface);
        if (winner === null || winner === 1) dot(ctx, bx, byN, c.no, c.surface);
        if (winner === null || winner === 0) rows.push({ label: "If YES", value: fmtPrice(vOfY(byY)), color: c.yes });
        if (winner === null || winner === 1) rows.push({ label: "If NO", value: fmtPrice(vOfY(byN)), color: c.no });
        if (winner === null) rows.push({ label: "Odds of YES", value: `${(pYes * 100).toFixed(1)}%` });
        pnlRows(rows, winner === 1 ? null : vOfY(byY), winner === 0 ? null : vOfY(byN));
      }
      if (title && rows.length) tooltip(ctx, c, font, hv.x, hv.y, title, rows, w, h);
    }

    function pnlRows(rows: { label: string; value: string; color?: string }[], pY: number | null, pN: number | null) {
      const mp = p.myPosition;
      if (!mp || !c) return;
      if (mp.yes && mp.yes.size !== 0 && pY !== null) rows.push({ label: "Your P&L if YES", value: fmtSigned(mp.yes.size * (pY - mp.yes.entry)), color: c.yes });
      if (mp.no && mp.no.size !== 0 && pN !== null) rows.push({ label: "Your P&L if NO", value: fmtSigned(mp.no.size * (pN - mp.no.entry)), color: c.no });
    }
  }

  // ---------- pointer + keyboard ----------
  const onMove = (e: React.PointerEvent) => {
    const r = canvasRef.current?.getBoundingClientRect();
    if (!r) return;
    hoverRef.current = { x: e.clientX - r.left, y: e.clientY - r.top };
    dirtyRef.current = true;
  };
  const onLeave = () => {
    hoverRef.current = null;
    dirtyRef.current = true;
  };
  const onKey = (e: React.KeyboardEvent) => {
    const { w, h } = sizeRef.current;
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      const cur = hoverRef.current ?? { x: w * 0.6, y: h / 2 };
      const step = (w / 60) * (e.shiftKey ? 5 : 1);
      hoverRef.current = { x: Math.max(8, Math.min(w - 90, cur.x + (e.key === "ArrowLeft" ? -step : step))), y: h / 2 };
      dirtyRef.current = true;
    } else if (e.key === "Escape") onLeave();
  };

  return (
    <div ref={wrapRef} className={`relative h-full w-full select-none ${props.className ?? ""}`}>
      <canvas
        ref={canvasRef}
        role="img"
        tabIndex={0}
        aria-label={props.ariaLabel ?? "Fork chart: price history splitting into a YES world and a NO world"}
        onPointerMove={onMove}
        onPointerDown={onMove}
        onPointerLeave={onLeave}
        onBlur={onLeave}
        onKeyDown={onKey}
        className="absolute inset-0 block touch-pan-y rounded-[inherit] focus-visible:outline-2 focus-visible:outline-offset-2"
      />
    </div>
  );
});

interface Geom {
  yesCurve: [number, number][];
  noCurve: [number, number][];
  yYesEnd: number;
  yNoEnd: number;
}

function fmtTick(v: number): string {
  const a = Math.abs(v);
  if (a >= 10_000) return `$${(v / 1000).toFixed(a >= 100_000 ? 0 : 1)}K`;
  if (a >= 1_000) return `$${v.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
  return `$${v.toFixed(a >= 100 ? 1 : 2)}`;
}

function dot(ctx: CanvasRenderingContext2D, x: number, y: number, col: string, ring: string) {
  ctx.beginPath();
  ctx.arc(x, y, 4.5, 0, Math.PI * 2);
  ctx.fillStyle = ring;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(x, y, 3, 0, Math.PI * 2);
  ctx.fillStyle = col;
  ctx.fill();
}

function tooltip(
  ctx: CanvasRenderingContext2D,
  c: Colors,
  font: (s: number, w?: number) => string,
  hx: number,
  hy: number,
  title: string,
  rows: { label: string; value: string; color?: string }[],
  w: number,
  h: number,
) {
  ctx.font = font(12, 600);
  const tW = ctx.measureText(title).width;
  let maxRow = 0;
  for (const r of rows) {
    ctx.font = font(12, 500);
    const lw = ctx.measureText(r.label).width;
    ctx.font = font(12, 600);
    const vw = ctx.measureText(r.value).width;
    maxRow = Math.max(maxRow, lw + vw + 28 + (r.color ? 12 : 0));
  }
  const bw = Math.max(tW + 24, maxRow + 16, 150);
  const bh = 30 + rows.length * 20;
  let bx = hx + 14;
  if (bx + bw > w - 8) bx = hx - bw - 14;
  let by = hy - bh / 2;
  by = Math.max(6, Math.min(h - bh - 6, by));
  ctx.save();
  ctx.shadowColor = "rgba(3,6,20,0.35)";
  ctx.shadowBlur = 18;
  ctx.shadowOffsetY = 6;
  roundRect(ctx, bx, by, bw, bh, 8);
  ctx.fillStyle = c.surface;
  ctx.fill();
  ctx.restore();
  roundRect(ctx, bx, by, bw, bh, 8);
  ctx.strokeStyle = c.line;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
  ctx.font = font(12, 600);
  ctx.fillStyle = c.ink;
  ctx.fillText(title, bx + 12, by + 20);
  rows.forEach((r, i) => {
    const y = by + 40 + i * 20;
    let lx = bx + 12;
    if (r.color) {
      ctx.beginPath();
      ctx.arc(lx + 3.5, y - 4, 3.5, 0, Math.PI * 2);
      ctx.fillStyle = r.color;
      ctx.fill();
      lx += 12;
    }
    ctx.font = font(12, 500);
    ctx.fillStyle = c.ink2;
    ctx.textAlign = "left";
    ctx.fillText(r.label, lx, y);
    ctx.font = font(12, 600);
    ctx.fillStyle = c.ink;
    ctx.textAlign = "right";
    ctx.fillText(r.value, bx + bw - 12, y);
  });
  ctx.textAlign = "left";
}

export { hexToRgb };
