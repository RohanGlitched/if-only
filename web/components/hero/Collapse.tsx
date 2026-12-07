"use client";

import { useEffect, useRef } from "react";

/**
 * The resolution collapse, drawn in 2D: two worlds of light split at p. When it plays, the losing world loses bit depth
 * (256 tones, then 16, then 2, then dark), drains into the seam, and the winner floods the bar. Fixed 1.1 s sequence.
 * Under reduced motion it crossfades to the end state.
 */
export function Collapse({
  p,
  winner,
  playKey,
  className = "",
  vertical = false,
  rounded = 8,
  delayMs = 250,
  onDone,
}: {
  /** odds of YES just before resolution */
  p: number;
  winner: 0 | 1;
  /** change it to play again; null keeps the open split */
  playKey: string | null;
  className?: string;
  /** stack YES over NO (mobile) */
  vertical?: boolean;
  rounded?: number;
  delayMs?: number;
  onDone?: () => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const live = useRef({ p, winner, onDone });
  useEffect(() => {
    live.current = { p, winner, onDone };
  });

  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const ctx = cv.getContext("2d", { willReadFrequently: false });
    if (!ctx) return;
    const css = getComputedStyle(document.documentElement);
    const rgb = (n: string) => {
      const v = css.getPropertyValue(n).trim();
      const x = parseInt(v.slice(1), 16);
      return [(x >> 16) & 255, (x >> 8) & 255, x & 255];
    };
    const light = document.documentElement.getAttribute("data-theme") === "light";
    const bg = rgb("--surface");
    const yes = rgb("--yes");
    const no = rgb("--no");
    const ink = rgb("--ink");
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const r = cv.getBoundingClientRect();
    const W = Math.max(8, Math.round(r.width * dpr));
    const H = Math.max(8, Math.round(r.height * dpr));
    cv.width = W;
    cv.height = H;
    const img = ctx.createImageData(W, H);
    const B8 = [0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36, 14, 46, 6, 38, 60, 28, 52, 20, 62, 30, 54, 22, 3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25, 15, 47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29, 53, 21];
    const cellPx = Math.max(1, Math.round(1.5 * dpr));

    const draw = (k: number) => {
      const { p: pp, winner: w } = live.current;
      const dither = Math.min(1, k / 0.41);
      const drain = Math.max(0, Math.min(1, (k - 0.41) / 0.32));
      const flood = Math.max(0, Math.min(1, (k - 0.73) / 0.27));
      const ease = (x: number) => x * x * (3 - 2 * x);
      const yesLoses = w === 1;
      let seam = Math.min(0.92, Math.max(0.08, pp));
      seam = seam + ((yesLoses ? 0 : 1) - seam) * ease(drain);
      const levels = k > 0 ? Math.max(2, Math.round(256 * Math.pow(2 / 256, dither))) : 256;
      const dark = 1 - ease(drain);
      const data = img.data;
      const L = vertical ? H : W;
      const S = vertical ? W : H;
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const a = (vertical ? y : x) / L;
          const b = (vertical ? x : y) / S;
          const th = B8[(((y / cellPx) | 0) & 7) * 8 + (((x / cellPx) | 0) & 7)] / 64;
          const inYes = a < seam;
          const da = inYes ? a : 1 - a;
          const reach = inYes ? 0.3 + 0.7 * (yesLoses ? pp : pp + (1 - pp) * flood) : 0.3 + 0.7 * (yesLoses ? 1 - pp + pp * flood : 1 - pp);
          let I = Math.exp(-Math.pow(da / reach, 2) * 1.6) * (0.85 + 0.15 * Math.cos((b - 0.5) * 3));
          const loser = inYes === yesLoses;
          if (loser && k > 0) I = (Math.floor(I * levels + th) / levels) * dark;
          const c = inYes ? yes : no;
          const amt = light ? I * 0.32 : I * 0.55;
          // the seam's rim, fading out as the winner floods
          const dpx = Math.abs(a - seam) * L;
          const rim = Math.exp(-(dpx * dpx) / (2.2 * dpr * dpr)) * (1 - flood) * 0.9;
          const o = (y * W + x) * 4;
          data[o] = bg[0] + (c[0] - bg[0]) * amt + (ink[0] - bg[0]) * rim * (light ? 0.8 : 0.9);
          data[o + 1] = bg[1] + (c[1] - bg[1]) * amt + (ink[1] - bg[1]) * rim * (light ? 0.8 : 0.9);
          data[o + 2] = bg[2] + (c[2] - bg[2]) * amt + (ink[2] - bg[2]) * rim * (light ? 0.8 : 0.9);
          data[o + 3] = 255;
        }
      }
      ctx.putImageData(img, 0, 0);
    };

    draw(0);
    if (!playKey) return;
    let raf = 0;
    let started = 0;
    let visible = false;
    let finished = false;
    const io = new IntersectionObserver((es) => {
      visible = es.some((e) => e.isIntersecting);
      if (visible && !started && !finished) {
        started = performance.now() + delayMs;
        raf = requestAnimationFrame(tick);
      }
    });
    const tick = (now: number) => {
      if (now < started) {
        raf = requestAnimationFrame(tick);
        return;
      }
      const k = reduced ? 1 : Math.min(1, (now - started) / 1100);
      draw(k);
      if (k < 1) raf = requestAnimationFrame(tick);
      else {
        finished = true;
        live.current.onDone?.();
      }
    };
    io.observe(cv);
    return () => {
      cancelAnimationFrame(raf);
      io.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playKey, vertical, delayMs]);

  return <canvas ref={ref} aria-hidden="true" className={className} style={{ borderRadius: rounded, imageRendering: "pixelated" }} />;
}
