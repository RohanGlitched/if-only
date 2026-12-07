"use client";

import type { EventView } from "@/lib/data/derive";
import { categoryName } from "@/lib/data/types";
import { Num, Term } from "@/components/ui/primitives";
import { countdown, dateTime, odds, pct, pp, signedPct, signedUsd, usd } from "@/lib/format";
import { useData } from "@/components/data/DataProvider";
import { marketsLabel, worldConditions } from "@/lib/eventText";

export function EventHeader({ view, marketIdx }: { view: EventView; marketIdx: number }) {
  const { now } = useData();
  const ev = view.event;
  const m = view.markets[marketIdx] ?? view.m0;
  if (ev.kind === "reality" && m) {
    return (
      <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-3">
        <div>
          <div className="text-sm text-ink-2">Reality perpetual</div>
          <h1 className="mt-1 text-xl font-semibold text-ink">{m.symbol}-PERP</h1>
        </div>
        <dl className="num flex flex-wrap gap-x-8 gap-y-2 text-sm">
          <Fact label={<Term tip="The Pyth oracle price the program reads on every trade.">Oracle price</Term>} value={<Num value={m.spot} format={(v) => usd(v)} />} />
          <Fact label={<Term tip="The price you trade at before size. It moves with the imbalance between longs and shorts.">Mark</Term>} value={<Num value={m.worlds[0].mark} format={(v) => usd(v)} />} />
          <Fact
            label={<Term tip="How far the mark sits from the oracle, from the long and short imbalance. There is no funding rate; the premium does that job.">Premium</Term>}
            value={signedPct(m.worlds[0].premium, 3)}
          />
          <Fact label="Open interest" value={usd((m.worlds[0].oiLong + m.worlds[0].oiShort) * m.worlds[0].mark, 0)} />
        </dl>
      </div>
    );
  }

  const resolved = ev.status !== "open";
  const secs = ev.resolveTs - now;
  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-ink-2">
        <span>{categoryName(ev.category)}</span>
        <span aria-hidden="true" className="h-3 w-px bg-line" />
        {resolved ? (
          <span className="text-ink">
            Resolved {ev.outcome === 0 ? "YES" : "NO"} on {dateTime(ev.resolveTs)}
          </span>
        ) : (
          <span className="num">
            Resolves in <span className="text-ink">{countdown(secs)}</span>
          </span>
        )}
        {ev.sourceUrl && (
          <>
            <span aria-hidden="true" className="h-3 w-px bg-line max-sm:hidden" />
            <a href={ev.sourceUrl} target="_blank" rel="noreferrer" className="hover:text-ink max-sm:hidden">
              {ev.kind === "oracle" ? "Resolves from the Pyth price" : "Resolution source"}
            </a>
          </>
        )}
      </div>
      <h1 className="mt-2 max-w-[760px] text-lg leading-7 font-semibold text-ink md:text-xl md:leading-[30px]">{ev.question}</h1>
      <WorldsLine view={view} />

      {!resolved && (
        <dl className="num mt-4 grid grid-cols-2 gap-x-6 gap-y-3 text-sm sm:flex sm:flex-wrap sm:gap-x-8">
          <Fact
            label={<Term tip="The probability of YES from the odds pool, where YES$ and NO$ trade against each other.">Pool odds</Term>}
            value={
              <span className="flex gap-3">
                <span className="text-yes">YES {pct(view.pAmm)}</span>
                <span className="text-no">NO {pct(view.pAmm != null ? 1 - view.pAmm : null)}</span>
              </span>
            }
          />
          <Fact
            label={<Term tip="The probability implied by the two world prices and spot: (spot − NO price) ÷ (YES price − NO price).">Perp odds</Term>}
            value={
              view.m0?.pPerp != null ? (
                <span className="text-ink">YES {pct(view.m0.pPerp)}</span>
              ) : (
                <span className="font-normal text-ink-3">Not priced yet</span>
              )
            }
          />
          <Fact
            label={<Term tip="Perp odds minus pool odds. A gap means one of the two prices is off, which traders can arbitrage.">Gap</Term>}
            value={<span className="text-ink">{pp(view.gap)}</span>}
          />
          <Fact
            label={<Term tip="The YES-world price minus the NO-world price: what the market thinks this event is worth to the asset.">Event impact</Term>}
            value={
              m && Math.abs(m.impactPct) >= 0.0005 ? (
                <span className="text-ink">
                  {signedUsd(m.impact)} {m.symbol} <span className="text-ink-2">{signedPct(m.impactPct, 2)}</span>
                </span>
              ) : (
                <span className="font-normal text-ink-3">Not priced yet</span>
              )
            }
          />
        </dl>
      )}
    </div>
  );
}

function Fact({ label, value }: { label: React.ReactNode; value: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-ink-2">{label}</dt>
      <dd className="mt-1 text-sm font-medium whitespace-nowrap">{value}</dd>
    </div>
  );
}

function WorldsLine({ view }: { view: EventView }) {
  const c = worldConditions(view.event);
  return (
    <p className="mt-1.5 max-w-[760px] text-sm leading-[22px] text-ink-2">
      {marketsLabel(view)}.
      {c ? (
        <>
          {" "}
          <span className="text-yes">YES</span> if {c.yes}; <span className="text-no">NO</span> if {c.no.replace(/^.*? is /, "it is ")}.
        </>
      ) : null}
    </p>
  );
}
