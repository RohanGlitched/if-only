"use client";

import { createContext, useContext, useRef, type ReactNode } from "react";
import { useData } from "@/components/data/DataProvider";
import { ButtonLink } from "@/components/ui/primitives";
import type { EventView } from "@/lib/data/derive";
import { HERO_FALLBACK, heroWorldsLine } from "@/lib/copy";
import { asModel, conditionExpectations } from "@/lib/modelView";
import { useModel } from "./WhyPrice";
import { pickHero, type HeroPick } from "@/lib/hero";
import { HeroFork } from "./HeroFork";

/** The event the server picked for this page view, so the first paint already shows its headline. */
const PickCtx = createContext<HeroPick | null>(null);
export function HeroPickProvider({ pick, children }: { pick: HeroPick | null; children: ReactNode }) {
  return <PickCtx.Provider value={pick}>{children}</PickCtx.Provider>;
}

/**
 * The hero's event, chosen once per page view so it never jumps: the server's pick when it is still open,
 * else the open event with six hours to run whose worlds disagree most (lib/hero.ts).
 */
export function useFlagship(): { view: EventView; marketIdx: number; lead: string; back: string } | null {
  const { views, snapshot } = useData();
  const server = useContext(PickCtx);
  const locked = useRef<HeroPick | null>(null);
  if (!snapshot || !views.length) return null;

  const tryLock = (p: HeroPick | null) => {
    if (!p) return null;
    const v = views.find((x) => x.event.id === p.eventId && x.event.status === "open");
    return v ? { view: v, marketIdx: p.marketIdx, lead: p.lead, back: p.back } : null;
  };
  const kept = tryLock(locked.current) ?? tryLock(server);
  if (kept) {
    locked.current = { eventId: kept.view.event.id, marketIdx: kept.marketIdx, lead: kept.lead, back: kept.back };
    return kept;
  }
  const pick = pickHero(views, snapshot.now, snapshot.flagship ?? []);
  if (!pick) return null;
  locked.current = pick;
  return tryLock(pick);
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
  const server = useContext(PickCtx);
  const flag = useFlagship();
  const view = flag?.view ?? null;
  const href = view ? `/trade/${view.event.id}${flag!.marketIdx ? `?m=${flag!.marketIdx}` : ""}` : server ? `/trade/${server.eventId}` : "/events";
  // first paint: the server's sentence (or the static line); then the locked pick's sentence, which is the same one
  const line = flag ? { lead: flag.lead, back: flag.back } : server ? { lead: server.lead, back: server.back } : HERO_FALLBACK;
  const model = asModel(useModel(view?.event.id ?? server?.eventId ?? -1));
  const hm = view ? view.markets[flag!.marketIdx] : null;
  const worlds = view && hm && model && model.eventId === view.event.id ? heroWorldsLine(view.event, hm, conditionExpectations(model)) : null;

  return (
    <section className="relative">
      <div className="mx-auto grid max-w-[1280px] items-center gap-10 px-4 pt-12 pb-12 md:px-6 md:pt-20 md:pb-16 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-14">
        <div className="hero-in max-w-[540px]">
          <h1 className="display text-[31px] leading-[1.15] text-pretty text-ink md:text-[39px] md:leading-[1.15]">
            {line.lead}
            <span className="mt-1 block text-ink-2">{line.back}</span>
          </h1>
          <p className="mt-6 max-w-[46ch] text-base text-pretty text-ink-2 md:text-lg md:leading-[30px]">
            If Only lists perps, leveraged trades that never expire, inside each outcome of a real event. Trade the world you expect. If the other one happens, your stake comes back.
          </p>
          {worlds && <p className="mt-3 max-w-[46ch] text-sm text-pretty text-ink-2">{worlds}</p>}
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
          {view && view.markets[flag!.marketIdx] ? (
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
