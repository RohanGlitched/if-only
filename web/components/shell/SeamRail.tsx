"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { scrollToTarget, useScroll } from "./scrollState";

/** Pages that get the navigator. Docs keeps its own contents list instead, so it is not here. */
const PAGES = ["/", "/events", "/stats", "/vault"];
const READ_LINE = 0.3; // a section is "current" once its top passes 30% of the viewport, as in the docs contents

interface Stop {
  id: string;
  label: string;
}

/** Every `[data-rail][id]` on the page, in document order. Re-read when the page grows sections late (data loads). */
function useStops(enabled: boolean): Stop[] {
  const [stops, setStops] = useState<Stop[]>([]);
  useEffect(() => {
    if (!enabled) return;
    const main = document.getElementById("main") ?? document.body;
    const read = () => {
      const next = [...main.querySelectorAll<HTMLElement>("[data-rail][id]")].map((el) => ({ id: el.id, label: el.dataset.rail || el.id }));
      setStops((prev) => (prev.length === next.length && prev.every((p, i) => p.id === next[i].id && p.label === next[i].label) ? prev : next));
    };
    read();
    let t = 0;
    const mo = new MutationObserver(() => {
      window.clearTimeout(t);
      t = window.setTimeout(read, 250);
    });
    mo.observe(main, { childList: true, subtree: true });
    return () => {
      mo.disconnect();
      window.clearTimeout(t);
    };
  }, [enabled]);
  return enabled ? stops : [];
}

/**
 * The current section, from an IntersectionObserver on a thin band at the reading line (no scroll-time layout reads).
 * At the very bottom of the page the last section wins.
 */
function useActive(stops: Stop[]): number {
  const [active, setActive] = useState(0);
  useEffect(() => {
    if (!stops.length) return;
    const els = stops.map((s) => document.getElementById(s.id)).filter((e): e is HTMLElement => !!e);
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          const i = els.indexOf(e.target as HTMLElement);
          if (i >= 0) setActive(i);
        }
      },
      { rootMargin: `-${READ_LINE * 100}% 0px -${100 - READ_LINE * 100 - 1}% 0px` },
    );
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [stops]);
  return Math.min(active, Math.max(0, stops.length - 1));
}

/**
 * The seam rail: a thin line on the right edge with one tick per section. The seam (your place on the page) slides
 * down it as you read; the line above it is lit azure, the line below amber, the two worlds of the product.
 * Hover or focus a tick for the section's name; click to go there. Phones get a small pill with the current section
 * that opens a list.
 */
export function SeamRail() {
  const path = usePathname() ?? "/";
  const enabled = PAGES.includes(path);
  const stops = useStops(enabled);
  const active = useActive(stops);
  const railRef = useRef<HTMLDivElement>(null);
  const pillRef = useRef<HTMLDivElement>(null);
  const tops = useRef<number[]>([]);
  const [past, setPast] = useState(false);
  const pastRef = useRef(false);
  const [open, setOpen] = useState(false);

  // section tops in document coordinates, measured on resize and when sections change, never per scroll frame
  useEffect(() => {
    if (!stops.length) return;
    const measure = () => {
      tops.current = stops.map((s) => {
        const el = document.getElementById(s.id);
        return el ? el.getBoundingClientRect().top + window.scrollY : 0;
      });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(document.body);
    return () => ro.disconnect();
  }, [stops]);

  // the seam's place on the line: between tick i and tick i+1 by how far you are through section i
  useScroll((y, max, vh) => {
    const n = tops.current.length;
    if (n < 2) return;
    const line = y + vh * READ_LINE;
    let pos: number;
    if (y >= max - 2) pos = 1;
    else if (line <= tops.current[0]) pos = 0;
    else {
      let i = 0;
      while (i < n - 1 && tops.current[i + 1] <= line) i++;
      const a = tops.current[i];
      const b = i < n - 1 ? tops.current[i + 1] : max + vh;
      pos = (i + Math.min(1, Math.max(0, (line - a) / Math.max(1, b - a)))) / (n - 1);
    }
    const v = Math.min(1, Math.max(0, pos)).toFixed(4);
    railRef.current?.style.setProperty("--seam-y", v);
    pillRef.current?.style.setProperty("--seam-y", v);
    const p = y > vh * 0.6;
    if (p !== pastRef.current) {
      pastRef.current = p;
      setPast(p);
    }
  });

  // Escape closes the phone sheet
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [open]);

  if (stops.length < 3) return null;
  const n = stops.length;
  const at = (i: number) => `${(i / (n - 1)) * 100}%`;
  const cur = stops[active];

  return (
    <>
      {/* Desktop: the rail */}
      <nav
        aria-label="Sections on this page"
        className={`fixed top-1/2 right-4 z-30 hidden -translate-y-1/2 transition-opacity duration-300 min-[1100px]:block ${past ? "opacity-100" : "opacity-0 focus-within:opacity-100"}`}
      >
        <div ref={railRef} className="seam-rail relative h-[min(52vh,400px)] w-6" style={{ ["--seam-y" as string]: "0" }}>
          {/* the line: azure above the seam, amber below */}
          <span aria-hidden="true" className="absolute inset-y-0 left-[11.5px] w-px bg-[color:color-mix(in_srgb,var(--no)_45%,transparent)]" />
          <span aria-hidden="true" className="absolute inset-y-0 left-[11.5px] w-px origin-top bg-[color:color-mix(in_srgb,var(--yes)_75%,transparent)]" style={{ transform: "scaleY(var(--seam-y))" }} />
          {/* the seam: where you are (a full-height layer moved by its own height, so only transform changes) */}
          <span aria-hidden="true" className="pointer-events-none absolute inset-0" style={{ transform: "translateY(calc(var(--seam-y) * 100%))" }}>
            <span className="meniscus-h absolute top-0 left-[3px] !w-[18px] -translate-y-1/2 rounded-full" />
          </span>
          <ol className="absolute inset-0">
            {stops.map((s, i) => {
              const on = i === active;
              const done = i < active;
              return (
                <li key={s.id} className="absolute left-0 w-6 -translate-y-1/2" style={{ top: at(i) }}>
                  <a
                    href={`#${s.id}`}
                    aria-current={on ? "location" : undefined}
                    onClick={(e) => {
                      e.preventDefault();
                      scrollToTarget(s.id);
                    }}
                    className="group/tick flex h-6 w-6 items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--ink)]"
                  >
                    <span
                      aria-hidden="true"
                      className={`block h-[2px] rounded-full transition-[width,background-color,box-shadow] duration-200 ease-[var(--ease-out-quart)] ${
                        on
                          ? "w-3 bg-ink shadow-[0_-2px_6px_-1px_var(--yes),0_2px_6px_-1px_var(--no)]"
                          : done
                            ? "w-2 bg-yes group-hover/tick:w-3"
                            : "w-2 bg-[color:color-mix(in_srgb,var(--no)_70%,transparent)] group-hover/tick:w-3"
                      }`}
                    />
                    <span className="pointer-events-none absolute right-8 rounded-full border border-line-2 bg-[color:color-mix(in_srgb,var(--surface)_94%,transparent)] px-2.5 py-1 text-xs whitespace-nowrap text-ink opacity-0 shadow-[var(--popover-shadow)] backdrop-blur-md transition-[opacity,transform] duration-150 ease-[var(--ease-out-quart)] translate-x-1 group-hover/tick:translate-x-0 group-hover/tick:opacity-100 group-focus-visible/tick:translate-x-0 group-focus-visible/tick:opacity-100">
                      {s.label}
                    </span>
                  </a>
                </li>
              );
            })}
          </ol>
        </div>
      </nav>

      {/* Phones and tablets: a pill with the current section, opening a short list */}
      <div
        ref={pillRef}
        style={{ ["--seam-y" as string]: "0" }}
        className={`fixed bottom-[max(16px,env(safe-area-inset-bottom))] left-4 z-[64] transition-[opacity,transform] duration-200 ease-[var(--ease-out-quart)] min-[1100px]:hidden md:bottom-6 md:left-6 ${
          past || open ? "translate-y-0 opacity-100" : "pointer-events-none translate-y-2 opacity-0"
        }`}
      >
        {open && (
          <>
            <button type="button" aria-label="Close sections" tabIndex={-1} className="fixed inset-0 -z-10 cursor-default" onClick={() => setOpen(false)} />
            <ol id="seam-sheet" className="pop-enter absolute bottom-[52px] left-0 w-[min(260px,calc(100vw-32px))] overflow-hidden rounded-[12px] border border-line-2 bg-[color:color-mix(in_srgb,var(--surface)_96%,transparent)] py-1.5 shadow-[var(--popover-shadow)] backdrop-blur-xl">
              {stops.map((s, i) => (
                <li key={s.id}>
                  <a
                    href={`#${s.id}`}
                    aria-current={i === active ? "location" : undefined}
                    onClick={(e) => {
                      e.preventDefault();
                      setOpen(false);
                      scrollToTarget(s.id);
                    }}
                    className={`flex h-11 items-center gap-3 px-4 text-sm transition-colors hover:bg-raised ${i === active ? "font-medium text-ink" : "text-ink-2"}`}
                  >
                    <span aria-hidden="true" className={`h-[2px] w-3 shrink-0 rounded-full ${i === active ? "bg-ink" : i < active ? "bg-yes" : "bg-[color:color-mix(in_srgb,var(--no)_70%,transparent)]"}`} />
                    {s.label}
                  </a>
                </li>
              ))}
            </ol>
          </>
        )}
        <button
          type="button"
          tabIndex={past || open ? 0 : -1}
          aria-expanded={open}
          aria-controls="seam-sheet"
          aria-label={`Sections. Current: ${cur?.label ?? ""}`}
          onClick={() => setOpen((o) => !o)}
          className="flex h-11 max-w-[min(240px,calc(100vw-96px))] cursor-pointer items-center gap-2.5 rounded-full bg-[var(--glass)] pr-4 pl-3 text-sm text-ink shadow-[var(--popover-shadow)] ring-1 ring-[color:var(--line-2)] backdrop-blur-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--ink)]"
        >
          {/* a tiny vertical seam: how far down the page you are */}
          <span aria-hidden="true" className="relative h-5 w-[3px] shrink-0 overflow-hidden rounded-full bg-[color:color-mix(in_srgb,var(--no)_55%,transparent)]">
            <span className="absolute inset-0 origin-top bg-yes" style={{ transform: "scaleY(var(--seam-y))" }} />
          </span>
          <span className="truncate">{cur?.label}</span>
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" className={`shrink-0 text-ink-2 transition-transform duration-200 ${open ? "" : "rotate-180"}`}>
            <path d="M3 4.5l3 3 3-3" stroke="currentColor" strokeWidth="1.4" fill="none" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </div>
    </>
  );
}
