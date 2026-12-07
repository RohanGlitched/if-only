"use client";

import { useRef } from "react";
import { useData } from "@/components/data/DataProvider";
import { ButtonLink } from "@/components/ui/primitives";
import type { EventView } from "@/lib/data/derive";
import { worldPhrases } from "@/lib/copy";
import { HeroFork } from "./HeroFork";

/** The hero never features an event that resolves within six hours (no flash events). */
const MIN_RUNWAY = 6 * 3600;
/** Worlds closer than this (fraction of spot) do not make a fork worth showing. */
const FLAT = 0.0005;

/** Index of the market with the largest |impact|, skipping the event's own condition asset. */
function heroMarket(v: EventView): { idx: number; impact: number } {
  let idx = -1;
  let best = -1;
  v.markets.forEach((m, i) => {
    if (v.event.cond && m.assetId === v.event.cond.assetId) return;
    const a = Math.abs(m.impactPct);
    if (a > best) {
      best = a;
      idx = i;
    }
  });
  return idx < 0 ? { idx: 0, impact: Math.abs(v.markets[0]?.impactPct ?? 0) } : { idx, impact: best };
}

/**
 * The hero's event, chosen once per page view so it never jumps: among the flagship and open events with
 * at least six hours to run, the one whose worlds disagree most (largest |impact|). A Fed event within
 * three quarters of the leader is preferred so the headline and the chart tell the same story.
 */
export function useFlagship(): { view: EventView; marketIdx: number } | null {
  const { views, snapshot } = useData();
  const locked = useRef<{ id: number; idx: number } | null>(null);
  if (!snapshot || !views.length) return null;

  if (locked.current) {
    const v = views.find((x) => x.event.id === locked.current!.id);
    if (v) return { view: v, marketIdx: locked.current.idx };
  }

  const now = snapshot.now;
  const flag = new Set(snapshot.flagship ?? []);
  const open = views.filter((v) => v.event.id !== 0 && v.event.status === "open");
  const runway = open.filter((v) => v.tradable && v.event.resolveTs - now > MIN_RUNWAY);
  const pool = runway.length ? runway : open.filter((v) => flag.has(v.event.id));
  if (!pool.length) return null;

  const scored = pool
    .map((v) => ({ v, ...heroMarket(v) }))
    .sort((a, b) => b.impact - a.impact || Number(flag.has(b.v.event.id)) - Number(flag.has(a.v.event.id)) || b.v.volume - a.v.volume);
  let pick = scored[0];
  const fed = scored.find((s) => worldPhrases(s.v.event).yes === "Fed hikes" && s.impact >= FLAT);
  if (fed && fed.impact >= 0.75 * pick.impact) pick = fed;

  locked.current = { id: pick.v.event.id, idx: pick.idx };
  return { view: pick.v, marketIdx: pick.idx };
}

/** A tiny fork glyph: one dollar, two worlds. */
function ForkGlyph() {
  return (
    <svg width="28" height="20" viewBox="0 0 28 20" fill="none" aria-hidden="true" className="shrink-0">
      <path d="M2 10H10.5" stroke="var(--ink-2)" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M10.5 10C16 10 16.5 3 25.5 3" stroke="var(--yes)" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M10.5 10C16 10 16.5 17 25.5 17" stroke="var(--no)" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

export function Hero() {
  const flag = useFlagship();
  const view = flag?.view ?? null;
  const m = view ? view.markets[flag!.marketIdx] : null;
  const href = view ? `/trade/${view.event.id}${flag!.marketIdx ? `?m=${flag!.marketIdx}` : ""}` : "/events";
  const phr = view ? worldPhrases(view.event) : null;
  // the headline follows the chart's event; the server renders the Fed sentence
  const sym = m?.symbol ?? "SOL";
  const cond = phr && phr.yesLong !== "it happens" ? phr.yesLong : "the Fed hikes";

  return (
    <section className="relative">
      <div className="mx-auto grid max-w-[1280px] items-center gap-10 px-4 pt-12 pb-12 md:px-6 md:pt-20 md:pb-16 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-14">
        <div className="hero-in max-w-[540px]">
          <h1 className="display text-[31px] leading-[1.15] text-pretty text-ink md:text-[39px] md:leading-[1.15]">
            Long {sym} only if {cond}.
            <span className="mt-1 block text-ink-2">If it doesn&apos;t, your dollar comes back.</span>
          </h1>
          <p className="mt-6 max-w-[46ch] text-base text-pretty text-ink-2 md:text-lg md:leading-[30px]">
            If Only lists perps, leveraged trades that never expire, inside each outcome of a real event. Trade the world you expect. If the other one happens, your stake comes back.
          </p>
          <p className="mt-5 flex items-center gap-3 text-sm text-ink-2">
            <ForkGlyph />
            <span>
              One dollar backs both worlds. <span className="num text-ink">$100</span> margins a trade in each.
            </span>
          </p>
          <div className="mt-8 hidden flex-wrap gap-3 lg:flex">
            <ButtonLink href={href} size="lg">
              Open the terminal
            </ButtonLink>
            <ButtonLink href="#how" variant="secondary" size="lg">
              How it works
            </ButtonLink>
          </div>
        </div>

        <div className="min-w-0">
          {view && m ? (
            <HeroFork view={view} marketIdx={flag!.marketIdx} href={href} />
          ) : (
            <div className="rounded-[14px] border border-line bg-surface">
              <div className="px-5 pt-5 pb-2 md:px-6">
                <span className="skeleton block h-5 w-2/3" />
              </div>
              <div className="aspect-[16/11] w-full sm:aspect-[16/10]">
                <div className="skeleton m-4 h-[calc(100%-2rem)]" />
              </div>
            </div>
          )}
          <div className="mt-6 flex flex-col gap-3 sm:flex-row lg:hidden">
            <ButtonLink href={href} size="lg">
              Open the terminal
            </ButtonLink>
            <ButtonLink href="#how" variant="secondary" size="lg">
              How it works
            </ButtonLink>
          </div>
        </div>
      </div>
    </section>
  );
}
