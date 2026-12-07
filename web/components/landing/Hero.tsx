"use client";

import { useData } from "@/components/data/DataProvider";
import { LiveFork } from "@/components/fork/LiveFork";
import { ButtonLink } from "@/components/ui/primitives";
import { odds } from "@/lib/format";
import Link from "next/link";

/** The flagship event: the open event with the most activity. */
export function useFlagship() {
  const { views } = useData();
  const now = views[0]?.event ? Math.floor(Date.now() / 1000) : 0;
  const open = views.filter((v) => v.event.status === "open" && v.event.id !== 0 && v.tradable && v.event.resolveTs - now > 1800);
  const pool = open.length ? open : views.filter((v) => v.event.status === "open" && v.event.id !== 0);
  // Prefer events whose worlds already price a visible difference, then the busiest.
  const score = (v: (typeof views)[number]) => (Math.abs(v.m0?.impactPct ?? 0) >= 0.001 ? 1e12 : 0) + v.volume;
  return [...pool].sort((a, b) => score(b) - score(a))[0] ?? null;
}

export function Hero() {
  const flag = useFlagship();
  return (
    <section className="relative">
      <div className="mx-auto grid max-w-[1280px] items-center gap-10 px-4 pt-14 pb-16 md:px-6 md:pt-20 md:pb-24 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-14">
        <div className="hero-in max-w-[520px]">
          <h1 className="display text-[31px] leading-[1.15] text-ink md:text-[49px]">Trade the world you believe in.</h1>
          <p className="mt-5 text-base text-ink-2 md:text-lg md:leading-[30px]">
            Perpetual futures that only exist if an event happens. Pick the outcome you expect, take leverage inside that world, and keep a refund if the other one happens.
          </p>
          <div className="mt-8 hidden flex-wrap gap-3 lg:flex">
            <ButtonLink href={flag ? `/trade/${flag.event.id}` : "/trade/1"} size="lg">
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
              {flag ? (
                <Link href={`/trade/${flag.event.id}`} className="min-w-0 text-sm text-ink hover:underline hover:decoration-[color:var(--line-2)] hover:underline-offset-4">
                  {flag.event.question}
                </Link>
              ) : (
                <span className="skeleton h-5 w-2/3" />
              )}
              <div className="num flex shrink-0 items-center gap-3 text-sm">
                <span className="text-yes">YES {odds(flag?.pAmm)}</span>
                <span className="text-no">NO {odds(flag?.pAmm != null ? 1 - flag.pAmm : null)}</span>
              </div>
            </div>
            <div className="aspect-[16/11] w-full px-1 pb-2 sm:aspect-[16/10] md:px-2">
              {flag ? <LiveFork view={flag} quiet /> : <div className="skeleton m-4 h-[calc(100%-2rem)]" />}
            </div>
          </div>
          {flag?.m0 && (
            <p className="mt-3 px-1 text-xs text-ink-3">
              {flag.m0.symbol} spot over the last six hours, then its price in each world until the event resolves
              {flag.event.cond && flag.event.cond.assetId === flag.m0.assetId
                ? `. The dashed line is the condition at $${flag.event.cond.threshold.toLocaleString("en-US")}`
                : ""}
              .
            </p>
          )}
          <div className="mt-6 flex flex-col gap-3 sm:flex-row lg:hidden">
            <ButtonLink href={flag ? `/trade/${flag.event.id}` : "/trade/1"} size="lg">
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
