"use client";

import { useRef } from "react";
import Link from "next/link";
import { useData } from "@/components/data/DataProvider";
import { LiveFork } from "@/components/fork/LiveFork";
import { ButtonLink } from "@/components/ui/primitives";
import { odds } from "@/lib/format";
import type { EventView } from "@/lib/data/derive";
import { bestMarketIdx, maxImpact, worldConditions } from "@/lib/eventText";

/** Worlds that differ by less than this (fraction of spot) draw as a flat fork. */
const FLAT = 0.0005;
/** The hero never features an event that resolves within two hours. */
const MIN_RUNWAY = 2 * 3600;

/**
 * The hero's event, chosen once per page view so it never jumps:
 * the first listed flagship that is open, unless its fork is flat and another event's is not,
 * in which case the event with the largest impact. Never a short-lived event.
 */
export function useFlagship(): { view: EventView; marketIdx: number } | null {
  const { views, snapshot } = useData();
  const locked = useRef<number | null>(null);
  if (!snapshot || !views.length) return null;

  if (locked.current !== null) {
    const v = views.find((x) => x.event.id === locked.current);
    if (v) return { view: v, marketIdx: bestMarketIdx(v) };
  }

  const now = snapshot.now;
  const live = views.filter((v) => v.event.id !== 0 && v.event.status === "open" && v.tradable && v.event.resolveTs - now > MIN_RUNWAY);
  const fallback = views.filter((v) => v.event.id !== 0 && v.event.status === "open");
  const pool = live.length ? live : fallback;
  if (!pool.length) return null;

  const flagship = (snapshot.flagship ?? []).map((id) => pool.find((v) => v.event.id === id)).find((v): v is EventView => !!v);
  const byImpact = [...pool].sort((a, b) => maxImpact(b) - maxImpact(a) || b.volume - a.volume)[0];
  const pick = flagship && maxImpact(flagship) >= FLAT ? flagship : maxImpact(byImpact) >= FLAT ? byImpact : (flagship ?? byImpact);

  locked.current = pick.event.id;
  return { view: pick, marketIdx: bestMarketIdx(pick) };
}

export function Hero() {
  const flag = useFlagship();
  const view = flag?.view ?? null;
  const m = view ? view.markets[flag!.marketIdx] : null;
  const cond = view ? worldConditions(view.event) : null;
  const href = view ? `/trade/${view.event.id}${flag!.marketIdx ? `?m=${flag!.marketIdx}` : ""}` : "/events";

  return (
    <section className="relative">
      <div className="mx-auto grid max-w-[1280px] items-center gap-10 px-4 pt-14 pb-16 md:px-6 md:pt-20 md:pb-24 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-14">
        <div className="hero-in max-w-[520px]">
          <h1 className="display text-[31px] leading-[1.15] text-ink md:text-[49px]">Trade the world you believe in.</h1>
          <p className="mt-5 text-base text-ink-2 md:text-lg md:leading-[30px]">
            Perpetual futures that only exist if an event happens. Pick the outcome you expect, take leverage inside that world, and keep a refund if the other one happens.
          </p>
          <div className="mt-8 hidden flex-wrap gap-3 lg:flex">
            <ButtonLink href={href} size="lg">
              Open the terminal
            </ButtonLink>
            <ButtonLink href="#how" variant="secondary" size="lg">
              Read how it works
            </ButtonLink>
          </div>
        </div>

        <div className="min-w-0">
          <div className="rounded-[14px] border border-line bg-surface">
            <div className="flex items-start justify-between gap-4 px-5 pt-4 pb-1 md:px-6 md:pt-5">
              {view && m ? (
                <div className="min-w-0">
                  <Link href={href} className="text-sm text-ink hover:underline hover:decoration-[color:var(--line-2)] hover:underline-offset-4">
                    {view.event.question}
                  </Link>
                  <div className="mt-0.5 text-xs text-ink-2">{m.symbol} in each world</div>
                </div>
              ) : (
                <span className="skeleton h-5 w-2/3" />
              )}
              <div className="num flex shrink-0 items-center gap-3 text-sm">
                <span className="text-yes">YES {odds(view?.pAmm)}</span>
                <span className="text-no">NO {odds(view?.pAmm != null ? 1 - view.pAmm : null)}</span>
              </div>
            </div>
            <div className="aspect-[16/11] w-full px-1 pb-2 sm:aspect-[16/10] md:px-2">
              {view ? <LiveFork view={view} marketIdx={flag!.marketIdx} quiet /> : <div className="skeleton m-4 h-[calc(100%-2rem)]" />}
            </div>
          </div>
          {view && m && (
            <p className="mt-3 px-1 text-xs leading-[18px] text-ink-3">
              {m.symbol} over the last six hours, then its price in the YES world
              {cond ? ` (if ${cond.yes})` : ""} and in the NO world{cond ? ` (if ${cond.no})` : ""}
              {view.event.cond && view.event.cond.assetId === m.assetId ? ". The dashed line is the condition" : ""}.
            </p>
          )}
          <div className="mt-6 flex flex-col gap-3 sm:flex-row lg:hidden">
            <ButtonLink href={href} size="lg">
              Open the terminal
            </ButtonLink>
            <ButtonLink href="#how" variant="secondary" size="lg">
              Read how it works
            </ButtonLink>
          </div>
        </div>
      </div>
    </section>
  );
}
