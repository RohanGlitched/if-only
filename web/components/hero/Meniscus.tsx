"use client";

import { useEffect, useRef } from "react";
import { FRAG, VERT } from "./meniscusShader";
import { slowmo } from "./slowmo";
import { cssVarRgb } from "./cssColor";

export interface Impact {
  /** stable key (the fill's signature) */
  key: string;
  /** -1 a YES-world fill, 1 a NO-world fill */
  side: -1 | 1;
  /** where along the seam it lands, 0..1 */
  b: number;
  /** 0..1, from notional */
  amp: number;
}

export interface MeniscusProps {
  /** probability of YES */
  p: number;
  /** where the seam sits on screen (p, or the hover target), 0..1 */
  seam: number;
  /** -1 YES hovered, 1 NO hovered, 0 none */
  hover: -1 | 0 | 1;
  vertical: boolean;
  /** 1 h change in p */
  drift: number;
  /** realised vol of each world, normalised 0..1 */
  vol: [number, number];
  impacts: Impact[];
  /** play the dithered collapse: the loser loses bit depth, then drains into the seam */
  collapse?: { winner: 0 | 1; key: string } | null;
  /** element that receives --seam (0..1) every frame, so the DOM worlds follow the same spring */
  hostRef: React.RefObject<HTMLElement | null>;
  /** WebGL2 is missing or too slow: the parent shows the CSS light instead */
  onFallback: () => void;
  /** first frame drawn */
  onReady?: () => void;
  /** rim extent across the seam, 0 = top (desktop leaves room for the headline and the chart) */
  rim?: [number, number];
  className?: string;
}

const COLLAPSE_MS = 1100;
/** The entrance, in step with the CSS entrance of the first paint (globals.css: .hx-seam 620 ms, .hx-light 250 + 900 ms). */
const INTRO = { draw: 620, lightDelay: 250, light: 900 };

function cssRgb(name: string, fallback: [number, number, number]): [number, number, number] {
  const fb: [number, number, number] = [fallback[0] * 255, fallback[1] * 255, fallback[2] * 255];
  const c = cssVarRgb(name, fb);
  return [c[0] / 255, c[1] / 255, c[2] / 255];
}

/** A critically damped-ish spring: stiffness k, damping c, mass 1. */
interface Spring {
  x: number;
  v: number;
}
function stepSpring(s: Spring, target: number, k: number, c: number, dt: number) {
  const a = -k * (s.x - target) - c * s.v;
  s.v += a * dt;
  s.x += s.v * dt;
}

export function Meniscus(props: MeniscusProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const live = useRef(props);
  useEffect(() => {
    live.current = props;
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const gl = canvas.getContext("webgl2", { antialias: false, alpha: false, premultipliedAlpha: false, powerPreference: "high-performance" });
    if (!gl) {
      live.current.onFallback();
      return;
    }
    const compile = (type: number, src: string) => {
      const sh = gl.createShader(type)!;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        console.warn(gl.getShaderInfoLog(sh));
        return null;
      }
      return sh;
    };
    const vs = compile(gl.VERTEX_SHADER, VERT);
    const fs = compile(gl.FRAGMENT_SHADER, FRAG);
    const prog = gl.createProgram()!;
    if (!vs || !fs) {
      live.current.onFallback();
      return;
    }
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      live.current.onFallback();
      return;
    }
    gl.useProgram(prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, "a_pos");
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    const U = (n: string) => gl.getUniformLocation(prog, n);
    const u = {
      res: U("u_res"), dpr: U("u_dpr"), time: U("u_time"), seam: U("u_seam"), prob: U("u_prob"), drift: U("u_drift"), vol: U("u_vol"),
      hover: U("u_hover"), impacts: U("u_impacts"), collapse: U("u_collapse"), winner: U("u_winner"), theme: U("u_theme"),
      vertical: U("u_vertical"), rim: U("u_rim"), draw: U("u_draw"), light: U("u_light"), motion: U("u_motion"), bg: U("u_bg"), yes: U("u_yes"), no: U("u_no"), ink: U("u_ink"),
    };

    let colors = { bg: [0.04, 0.06, 0.13], yes: [0.43, 0.55, 1], no: [0.96, 0.71, 0.27], ink: [0.92, 0.94, 1], light: 0 };
    const readColors = () => {
      const light = document.documentElement.getAttribute("data-theme") === "light" ? 1 : 0;
      colors = {
        bg: cssRgb("--bg", [0.04, 0.06, 0.13]),
        yes: cssRgb("--yes", [0.43, 0.55, 1]),
        no: cssRgb("--no", [0.96, 0.71, 0.27]),
        ink: cssRgb("--ink", [0.92, 0.94, 1]),
        light,
      };
      dirty = true;
    };
    let dirty = true;
    readColors();
    const mo = new MutationObserver(readColors);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    let reduced = mq.matches;
    const onMq = () => {
      reduced = mq.matches;
      dirty = true;
    };
    mq.addEventListener("change", onMq);

    let dpr = 1;
    const resize = () => {
      const r = canvas.getBoundingClientRect();
      const cap = window.innerWidth < 768 ? 1 : 1.5;
      dpr = Math.min(window.devicePixelRatio || 1, cap);
      canvas.width = Math.max(2, Math.round(r.width * dpr));
      canvas.height = Math.max(2, Math.round(r.height * dpr));
      gl.viewport(0, 0, canvas.width, canvas.height);
      dirty = true;
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);

    let visible = true;
    const io = new IntersectionObserver((es) => {
      visible = es.some((e) => e.isIntersecting);
    });
    io.observe(canvas);

    // the entrance is timed from navigation start, so it stays in step with the CSS entrance of the first paint; a late
    // mount (a slow device) finds it already over and simply fades in over the CSS light, never replaying it
    const sm = slowmo();
    const t0 = 0;
    // the seam starts where the server-rendered worlds already put it: no glide from the middle, no size flip
    const seam: Spring = { x: live.current.seam, v: 0 };
    const hov: Spring = { x: 0, v: 0 };
    const impacts = new Float32Array(32);
    const seen = new Set<string>();
    let slot = 0;
    let collapseKey: string | null = null;
    let collapseStart = 0;
    let collapseWinner = 0;
    let last = t0;
    let ready = false;
    let slowFrames = 0;
    let sampled = 0;
    let raf = 0;

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      if (!visible || document.hidden) {
        last = now;
        return;
      }
      const P = live.current;
      const dt = Math.min(1 / 30, Math.max(0, (now - last) / 1000));
      // performance guard: under ~50 fps for 2 s of frames, fall back to CSS light
      if (!reduced && ready && sampled < 120 && !navigator.webdriver) {
        sampled++;
        if (now - last > 22) slowFrames++;
        if (sampled === 120 && slowFrames > 60) {
          cancelAnimationFrame(raf);
          P.onFallback();
          return;
        }
      }
      last = now;
      const el = (now - t0) / sm;
      const time = el / 1000;

      // entrance: the hairline draws down at its resting place while the worlds fill with light
      let draw = 1;
      let light = 1;
      const target = P.seam;
      if (!reduced) {
        const d = Math.min(1, el / INTRO.draw);
        draw = d * d * (3 - 2 * d);
        const l = Math.max(0, Math.min(1, (el - INTRO.lightDelay) / INTRO.light));
        light = 1 - Math.pow(1 - l, 4);
      }
      const hovering = P.hover !== 0;
      if (reduced) {
        seam.x = target;
        seam.v = 0;
        hov.x = P.hover;
      } else {
        stepSpring(seam, target, hovering ? 260 : 120, hovering ? 26 : 22, dt);
        stepSpring(hov, P.hover, 260, 26, dt);
      }

      // new fills become ripples
      for (const im of P.impacts) {
        if (seen.has(im.key)) continue;
        seen.add(im.key);
        if (reduced) continue;
        const o = slot * 4;
        impacts[o] = im.side;
        impacts[o + 1] = im.b;
        impacts[o + 2] = Math.max(0.15, Math.min(1, im.amp));
        impacts[o + 3] = time + Math.random() * 0.2;
        slot = (slot + 1) % 8;
      }

      // collapse
      if (P.collapse && P.collapse.key !== collapseKey) {
        collapseKey = P.collapse.key;
        collapseStart = now;
        collapseWinner = P.collapse.winner;
      }
      if (!P.collapse && collapseKey) collapseKey = null;
      const collapse = collapseKey ? Math.min(1, (now - collapseStart) / (reduced ? 1 : COLLAPSE_MS)) : 0;

      const animating = !reduced || collapse > 0 && collapse < 1;
      const moving = Math.abs(seam.v) > 1e-4 || Math.abs(seam.x - target) > 1e-4;
      if (!animating && !moving && !dirty) return;
      dirty = false;

      // the DOM worlds follow the same spring
      const host = P.hostRef.current;
      if (host) {
        const s = collapse > 0.41 ? seam.x + ((collapseWinner === 0 ? 1 : 0) - seam.x) * Math.min(1, (collapse - 0.41) / 0.32) : seam.x;
        host.style.setProperty("--seam", s.toFixed(4));
      }

      gl.uniform2f(u.res, canvas.width, canvas.height);
      gl.uniform1f(u.dpr, dpr);
      gl.uniform1f(u.time, reduced ? 12 : time);
      gl.uniform1f(u.seam, seam.x);
      gl.uniform1f(u.prob, P.p);
      gl.uniform1f(u.drift, reduced ? 0 : P.drift);
      gl.uniform2f(u.vol, P.vol[0], P.vol[1]);
      gl.uniform1f(u.hover, hov.x);
      gl.uniform4fv(u.impacts, impacts);
      gl.uniform1f(u.collapse, collapse);
      gl.uniform1f(u.winner, collapseWinner === 0 ? -1 : 1);
      gl.uniform1f(u.theme, colors.light);
      gl.uniform1f(u.vertical, P.vertical ? 1 : 0);
      gl.uniform2f(u.rim, P.rim?.[0] ?? 0, P.rim?.[1] ?? 1);
      gl.uniform1f(u.draw, draw);
      gl.uniform1f(u.light, light);
      gl.uniform1f(u.motion, reduced ? 0 : 1);
      gl.uniform3fv(u.bg, colors.bg);
      gl.uniform3fv(u.yes, colors.yes);
      gl.uniform3fv(u.no, colors.no);
      gl.uniform3fv(u.ink, colors.ink);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (!ready) {
        ready = true;
        canvas.style.opacity = "1";
        P.onReady?.();
      }
    };
    raf = requestAnimationFrame(frame);

    const onLost = (e: Event) => {
      e.preventDefault();
      cancelAnimationFrame(raf);
      live.current.onFallback();
    };
    canvas.addEventListener("webglcontextlost", onLost);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      mo.disconnect();
      mq.removeEventListener("change", onMq);
      canvas.removeEventListener("webglcontextlost", onLost);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={`absolute inset-0 h-full w-full transition-opacity duration-300 ${props.className ?? ""}`}
      style={{ opacity: 0 }}
    />
  );
}
