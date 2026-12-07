"use client";

import Link from "next/link";
import { LandingSection } from "./Section";
import { useData } from "@/components/data/DataProvider";
import { EmptyState, Num, Skeleton, Term, ButtonLink } from "@/components/ui/primitives";
import { odds, pp, signedPct, signedUsd } from "@/lib/format";

const fmtOdds = (v: number) => odds(v);
const fmtGap = (v: number) => pp(v);

export function OddsTwoWays() {
  const { views, snapshot } = useData();
  const rows = views
    .filter((v) => v.event.kind !== "reality" && v.event.status === "open")
    .sort((a, b) => Math.abs(b.gap ?? 0) - Math.abs(a.gap ?? 0));

  return (
    <LandingSection
      id="odds"
      title="Odds two ways"
      lede="Every event has two prices for the same chance: the odds pool, and the gap between the two worlds' perp prices. When they disagree, traders can buy the cheap one and sell the rich one, which pulls them back together."
    >
      <div className="min-w-0">
        <div
          className="hidden grid-cols-[minmax(0,1fr)_96px_96px_96px_150px] items-end gap-6 pb-3 text-sm text-ink-3 md:grid"
        >
          <span>Event</span>
          <span className="text-right">
            <Term tip="Probability of YES from the pm-AMM pool that trades YES dollars against NO dollars.">Pool</Term>
          </span>
          <span className="text-right">
            <Term tip="Probability of YES implied by the branch perps: (spot − NO price) ÷ (YES price − NO price).">Perps</Term>
          </span>
          <span className="text-right">
            <Term tip="Perp odds minus pool odds, in percentage points. A large gap is an arbitrage signal.">Gap</Term>
          </span>
          <span className="text-right">
            <Term tip="YES-world price minus NO-world price of the headline market: what the event is worth to that asset.">Impact</Term>
          </span>
        </div>

        {!snapshot ? (
          <div className="flex flex-col gap-3 border-t border-line pt-4">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-12 w-full" />
            ))}
          </div>
        ) : rows.length === 0 ? (
          <div className="border-t border-line">
            <EmptyState
              title="No open events right now"
              body="New events appear here as soon as they are listed. You can list one yourself."
              action={<ButtonLink href="/events#create" variant="secondary" size="sm">Create an event</ButtonLink>}
            />
          </div>
        ) : (
          <ul aria-label="Open events with odds from the pool and from the perps" className="border-b border-line">
            {rows.map((v) => {
              const m = v.m0;
              return (
                <li key={v.event.id} className="border-t border-line">
                  <Link
                    href={`/trade/${v.event.id}`}
                    className="grid grid-cols-3 gap-x-4 gap-y-2 py-4 transition-colors hover:bg-raised/50 md:grid-cols-[minmax(0,1fr)_96px_96px_96px_150px] md:items-center md:gap-6 md:rounded-[8px] md:px-3 md:-mx-3"
                  >
                    <span className="col-span-3 min-w-0 text-sm text-ink md:col-span-1 md:truncate">
                      {v.event.question}
                    </span>
                    <span className="flex flex-col md:block md:text-right">
                      <span className="text-xs text-ink-3 md:hidden">Pool</span>
                      <Num value={v.pAmm} format={fmtOdds} className="text-sm text-ink" />
                    </span>
                    <span className="flex flex-col md:block md:text-right">
                      <span className="text-xs text-ink-3 md:hidden">Perps</span>
                      <Num value={m?.pPerp ?? null} format={fmtOdds} className="text-sm text-ink" />
                    </span>
                    <span className="flex flex-col md:block md:text-right">
                      <span className="text-xs text-ink-3 md:hidden">Gap</span>
                      <Num value={v.gap} format={fmtGap} className="text-sm text-ink-2" />
                    </span>
                    <span className="col-span-3 flex items-baseline gap-2 md:col-span-1 md:block md:text-right">
                      <span className="text-xs text-ink-3 md:hidden">Impact</span>
                      <span className="num text-sm text-ink">
                        {m && Math.abs(m.impactPct) >= 0.0005 ? `${signedUsd(m.impact)} ${m.symbol}` : <span className="text-ink-3">Not priced yet</span>}
                      </span>
                      <span className="num text-xs text-ink-3 md:ml-2">{m && Math.abs(m.impactPct) >= 0.0005 ? signedPct(m.impactPct, 2) : ""}</span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
        <p className="mt-6 text-sm text-ink-3">
          Refreshes every few seconds. The same figures are served by the{" "}
          <a href="/api/v1/impact" className="link text-ink-2">
            Event Impact API
          </a>
          .
        </p>
      </div>
    </LandingSection>
  );
}
