"use client";

import Link from "next/link";
import { LandingSection } from "./Section";
import { useData } from "@/components/data/DataProvider";
import { Num, OddsBar, Skeleton, Term, EmptyState, ButtonLink } from "@/components/ui/primitives";
import { compactUsd, odds, shortCountdown, signedPct, usd } from "@/lib/format";
import { ASSETS } from "@/lib/data/types";

const fmtPrice = (v: number) => usd(v);
const fmtChange = (v: number) => signedPct(v, 2);

export function LiveMarkets() {
  const { views, snapshot, now } = useData();
  const reality = views.find((v) => v.event.id === 0);
  const open = views
    .filter((v) => v.event.kind !== "reality" && v.event.status === "open")
    .sort((a, b) => a.event.resolveTs - b.event.resolveTs)
    .slice(0, 6);

  return (
    <LandingSection
      id="markets"
      title="Live markets"
      lede="Reality is the plain perpetual market, where landed positions end up. Events are the markets that split it in two."
      aside={
        <ButtonLink href="/events" variant="secondary" size="sm">
          See all events
        </ButtonLink>
      }
    >
      <div className="grid gap-14 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-20">
        <div className="min-w-0">
          <h3 className="text-base font-semibold text-ink">Reality perps</h3>
          <p className="mt-1 text-sm text-ink-2">Up to 20x leverage. Event worlds allow up to 10x. Prices from Pyth.</p>
          <ul className="mt-6 border-b border-line">
            {!snapshot || !reality
              ? [0, 1, 2].map((i) => (
                  <li key={i} className="border-t border-line py-4">
                    <Skeleton className="h-6 w-full" />
                  </li>
                ))
              : reality.markets.map((m, i) => {
                  const o = snapshot.oracles.find((x) => x.assetId === m.assetId);
                  const first = o?.history?.[0];
                  const change = first && first.price > 0 ? (m.spot - first.price) / first.price : null;
                  const mins = first ? Math.max(1, Math.round((snapshot.now - first.ts) / 60)) : 0;
                  const oi = (m.worlds[0].oiLong + m.worlds[0].oiShort) * m.worlds[0].mark;
                  return (
                    <li key={m.assetId} className="border-t border-line">
                      <Link
                        href={`/trade/0?m=${i}`}
                        className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 py-4 transition-colors hover:bg-raised/50 sm:grid-cols-[minmax(0,1fr)_auto_auto] md:-mx-3 md:rounded-[8px] md:px-3"
                      >
                        <span className="min-w-0">
                          <span className="block text-sm font-medium text-ink">{m.symbol}-PERP</span>
                          <span className="block text-xs text-ink-3">{ASSETS[m.assetId].name}</span>
                        </span>
                        <span className="text-right">
                          <Num value={m.spot} format={fmtPrice} className="block text-sm font-medium text-ink" />
                          {change !== null && (
                            <span className={`num block text-xs ${change >= 0 ? "text-up" : "text-down"}`} title={`Change over the last ${mins} minutes`}>
                              {fmtChange(change)} <span className="text-ink-3">{mins}m</span>
                            </span>
                          )}
                        </span>
                        <span className="col-span-2 text-xs text-ink-3 sm:col-span-1 sm:w-[110px] sm:text-right">
                          <Term tip="Open interest: the total size of long and short positions, valued at the current price.">Open interest</Term>
                          <span className="num block text-sm text-ink-2">{compactUsd(oi)}</span>
                        </span>
                      </Link>
                    </li>
                  );
                })}
          </ul>
        </div>

        <div className="min-w-0">
          <h3 className="text-base font-semibold text-ink">Open events</h3>
          <p className="mt-1 text-sm text-ink-2">Soonest to resolve first. Trading in the worlds stops 15 minutes before resolution.</p>
          {!snapshot ? (
            <div className="mt-6 flex flex-col gap-3">
              {[0, 1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-14 w-full" />
              ))}
            </div>
          ) : open.length === 0 ? (
            <div className="mt-6 border-t border-line">
              <EmptyState
                title="No open events right now"
                body="List one with a question, a resolution source and a bond."
                action={<ButtonLink href="/events#create" variant="secondary" size="sm">Create an event</ButtonLink>}
              />
            </div>
          ) : (
            <ul className="mt-6 border-b border-line">
              {open.map((v) => (
                <li key={v.event.id} className="border-t border-line">
                  <Link
                    href={`/trade/${v.event.id}`}
                    className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 gap-y-2.5 py-4 transition-colors hover:bg-raised/50 md:-mx-3 md:rounded-[8px] md:px-3"
                  >
                    <span className="min-w-0 text-sm text-ink">{v.event.question}</span>
                    <span className="num text-right text-xs text-ink-3">
                      {now ? `in ${shortCountdown(v.event.resolveTs - now)}` : ""}
                    </span>
                    <span className="flex items-center gap-3">
                      <span className="num w-[52px] shrink-0 text-xs text-yes">YES {odds(v.pAmm)}</span>
                      <OddsBar p={v.pAmm} thin className="max-w-[320px]" />
                      <span className="num w-[52px] shrink-0 text-xs text-no">NO {odds(v.pAmm != null ? 1 - v.pAmm : null)}</span>
                    </span>
                    <span className="num text-right text-xs text-ink-3">{compactUsd(v.volume)} traded</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </LandingSection>
  );
}
