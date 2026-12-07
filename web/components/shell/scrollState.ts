"use client";

import { useEffect, useRef } from "react";

/**
 * One passive scroll listener for the whole page, throttled to one read per animation frame. Subscribers get the
 * scroll position and the page's scrollable height without forcing layout: the height is measured only when the
 * document resizes (ResizeObserver), never inside the scroll handler.
 */
type Sub = (y: number, max: number, vh: number) => void;
const subs = new Set<Sub>();
let max = 1;
let vh = 1;
let raf = 0;
let ro: ResizeObserver | null = null;

function measure() {
  vh = window.innerHeight;
  max = Math.max(1, document.documentElement.scrollHeight - vh);
}
function emit() {
  raf = 0;
  const y = window.scrollY;
  for (const s of subs) s(y, max, vh);
}
function onScroll() {
  if (!raf) raf = requestAnimationFrame(emit);
}
function onResize() {
  measure();
  onScroll();
}

function start() {
  measure();
  window.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("resize", onResize, { passive: true });
  ro = new ResizeObserver(onResize);
  ro.observe(document.body);
}
function stop() {
  window.removeEventListener("scroll", onScroll);
  window.removeEventListener("resize", onResize);
  ro?.disconnect();
  ro = null;
  if (raf) cancelAnimationFrame(raf);
  raf = 0;
}

/** Calls `fn` once per frame while the page scrolls or resizes. `fn` should write to refs, not set React state per frame. */
export function useScroll(fn: Sub) {
  const ref = useRef(fn);
  useEffect(() => {
    ref.current = fn;
  });
  useEffect(() => {
    const s: Sub = (y, m, h) => ref.current(y, m, h);
    if (!subs.size) start();
    subs.add(s);
    // first paint: no scroll event has fired yet
    requestAnimationFrame(() => s(window.scrollY, max, vh));
    return () => {
      subs.delete(s);
      if (!subs.size) stop();
    };
  }, []);
}

export const reducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Scroll to an element (or the top), smooth unless the reader asked for less motion. Moves focus for keyboard users. */
export function scrollToTarget(id: string | null) {
  const behavior: ScrollBehavior = reducedMotion() ? "auto" : "smooth";
  if (!id) {
    window.scrollTo({ top: 0, behavior });
    return;
  }
  const el = document.getElementById(id);
  if (!el) return;
  el.scrollIntoView({ behavior, block: "start" });
  history.replaceState(null, "", `#${id}`);
  // the section's heading takes focus without a second jump, so a keyboard reader continues from there
  const h = el.querySelector<HTMLElement>("h1, h2") ?? el;
  if (!h.hasAttribute("tabindex")) h.setAttribute("tabindex", "-1");
  h.focus({ preventScroll: true });
}
