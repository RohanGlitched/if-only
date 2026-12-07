"use client";

import { useEffect, useRef, useState } from "react";
import type { EventView } from "@/lib/data/derive";
import type { World } from "@/lib/data/types";
import { Num, Term } from "@/components/ui/primitives";
import { compactUsd, odds, signedPct, usd } from "@/lib/format";
import { worldConditions } from "@/lib/eventText";

/**
 * The two worlds side by side, split by a live seam. The seam sits at the pool odds:
 * the YES world gets p of the width, the NO world gets 1 − p, and it glides when odds move.
 */
export function Seam({
  view,
  marketIdx,
  world,
  onWorld,
  balances,
}: {
  view: EventView;
  marketIdx: number;
  world: World;
  onWorld: (w: World) => void;
  balances: [number, number] | null;
}) {
  const [hover, setHover] = useState<World | null>(null);
  const p = view.pAmm ?? 0.5;
  const share = Math.min(0.72, Math.max(0.28, p));
  const m = view.markets[marketIdx] ?? view.m0;
  const scroller = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState<World>(world);

  // mobile pager follows the selected world
  useEffect(() => {
    const el = scroller.current;
    if (!el || el.scrollWidth <= el.clientWidth + 4) return;
    const target = world === 0 ? 0 : el.scrollWidth;
    el.scrollTo({ left: target, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [world]);

  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    setPage(el.scrollLeft > (el.scrollWidth - el.clientWidth) / 2 ? 1 : 0);
  };

  if (!m) return null;
  const cond = worldConditions(view.event);
  const panel = (w: World) => {
    const wv = m.worlds[w];
    const sel = world === w;
    const dim = hover !== null && hover !== w;
    const name = w === 0 ? "YES" : "NO";
    const prob = w === 0 ? p : 1 - p;
    return (
      <button
        type="button"
        key={w}
        onClick={() => onWorld(w)}
        onMouseEnter={() => setHover(w)}
        onMouseLeave={() => setHover(null)}
        onFocus={() => setHover(w)}
        onBlur={() => setHover(null)}
        aria-pressed={sel}
        aria-label={`${name} world. ${m.symbol} ${usd(wv.mark)} in this world. Odds ${odds(prob)}.`}
        style={{ flexBasis: `${(w === 0 ? share : 1 - share) * 100}%` }}
        className={`group relative min-w-0 shrink-0 snap-center overflow-hidden py-4 text-left ${w === 0 ? "pr-8 pl-5" : "pr-5 pl-8"} max-md:px-5 transition-[flex-basis,opacity,background-color] duration-700 ease-[cubic-bezier(0.2,0.8,0.2,1)] max-md:!basis-[86%] ${
          w === 0 ? "bg-yes-tint" : "bg-no-tint"
        } ${dim ? "opacity-55" : "opacity-100"} ${sel ? (w === 0 ? "bg-yes-tint-2" : "bg-no-tint-2") : ""}`}
      >
        <span
          aria-hidden="true"
          className={`absolute inset-x-0 top-0 h-[2px] transition-opacity duration-300 ${w === 0 ? "bg-yes" : "bg-no"} ${sel ? "opacity-100" : "opacity-0 group-hover:opacity-50"}`}
        />
        <span className="flex items-baseline justify-between gap-3">
          <span className={`text-sm font-semibold ${w === 0 ? "text-yes" : "text-no"}`}>If {name}</span>
          <span className="num text-sm text-ink-2">{odds(prob)}</span>
        </span>
        <span className="mt-3 block truncate text-xs text-ink-2">
          {m.symbol} in this world{cond ? `, where ${(w === 0 ? cond.yes : cond.no).replace(/ at \d\d:\d\d UTC on .*$/, "")}` : ""}
        </span>
        <span className="mt-0.5 block text-[25px] leading-[30px] font-semibold text-ink">
          <Num value={wv.mark} format={(v) => usd(v)} />
        </span>
        <span className="num mt-3 grid grid-cols-3 gap-3 text-xs">
          <span className="min-w-0">
            <span className="block text-ink-3">vs spot</span>
            <span className="block truncate text-ink">{signedPct(wv.premium, 2)}</span>
          </span>
          <span className="min-w-0">
            <span className="block text-ink-3">Open interest</span>
            <span className="block truncate text-ink">{compactUsd((wv.oiLong + wv.oiShort) * wv.mark)}</span>
          </span>
          <span className="min-w-0">
            <span className="block text-ink-3">Your {name}$</span>
            <span className="block truncate text-ink">{balances ? usd(balances[w], 2) : "—"}</span>
          </span>
        </span>
      </button>
    );
  };

  return (
    <div>
      <div className="mb-2 flex items-center justify-between text-xs text-ink-2">
        <Term tip="Each event splits the market into two worlds. Prices, positions and margin in one world never touch the other. Only the world that happens survives.">
          The two worlds
        </Term>
        <span className="hidden md:inline">Pick a world to trade in it</span>
      </div>
      <div
        ref={scroller}
        onScroll={onScroll}
        className="relative flex snap-x snap-mandatory overflow-x-auto overflow-y-hidden rounded-[14px] border border-line [scrollbar-width:none] md:overflow-hidden [&::-webkit-scrollbar]:hidden"
      >
        {panel(0)}
        {/* the seam: a live divider at the odds */}
        <span aria-hidden="true" className="relative w-px shrink-0 bg-line-2 max-md:hidden">
          <span className="num absolute top-1/2 left-1/2 flex -translate-x-1/2 -translate-y-1/2 items-center gap-1 rounded-full border border-line bg-surface px-2 py-0.5 text-[11px] whitespace-nowrap text-ink-2">
            <span className="text-yes">{Math.round(p * 100)}</span>
            <span className="h-2.5 w-px bg-line-2" />
            <span className="text-no">{Math.round((1 - p) * 100)}</span>
          </span>
        </span>
        {panel(1)}
      </div>
      {/* mobile pager indicator: the seam as a bar */}
      <div className="mt-2.5 flex items-center gap-2 md:hidden" aria-hidden="true">
        <span className="flex h-1 flex-1 overflow-hidden rounded-full bg-line">
          <span className={`h-full transition-[width,opacity] duration-500 ${page === 0 ? "bg-yes" : "bg-yes/35"}`} style={{ width: `${p * 100}%` }} />
          <span className={`ml-0.5 h-full flex-1 transition-opacity duration-500 ${page === 1 ? "bg-no" : "bg-no/35"}`} />
        </span>
      </div>
    </div>
  );
}
