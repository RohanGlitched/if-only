"use client";

import Link from "next/link";
import { SplitBar } from "@/components/ui/SplitBar";
import { LandingSection } from "./Section";
import { useData } from "@/components/data/DataProvider";
import { Num, Skeleton, Term, EmptyState, ButtonLink } from "@/components/ui/primitives";
import { compactUsd, odds, pp, shortCountdown, signedPct, usd } from "@/lib/format";
import { ASSETS } from "@/lib/data/types";
import type { EventView, MarketView } from "@/lib/data/derive";
import { closeLead, impactText } from "@/lib/copy";
import { HOUSE_MM } from "@/lib/site";
import { Sparkline, useDaySeries } from "./Spark";
import { WhyPrice, useModel } from "./WhyPrice";
import { asModel, impactPair, macroVerdict, showPerpOdds } from "@/lib/modelView";
import { swapCloseTs, closedOddsNote } from "@/lib/apiOdds";

const fmtPrice = (v: number) => usd(v);

/** The market whose worlds disagree most, skipping the event's own condition asset. */
export function headlineMarket(v: EventView): MarketView | null {
  let best: MarketView | null = null;
  for (const m of v.markets) {
    if (v.event.cond && m.assetId === v.event.cond.assetId && v.markets.length > 1) continue;
    if (!best || Math.abs(m.impactPct) > Math.abs(best.impactPct)) best = m;
  }
  return best ?? v.m0;
}

function RealityRow({ m, i }: { m: MarketView; i: number }) {
  const day = useDaySeries(ASSETS[m.assetId].binance);
  // 24h change from the same series as the sparkline (Binance closes), never mixed with the Pyth price
  const first = day?.[0]?.p;
  const lastK = day?.[day.length - 1]?.p;
  const change = first && lastK && first > 0 ? (lastK - first) / first : null;
  const oi = (m.worlds[0].oiLong + m.worlds[0].oiShort) * m.worlds[0].mark;
  return (
    <li className="border-t border-line">
      <Link
        href={`/trade/0?m=${i}`}
        className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-4 py-4 transition-colors hover:bg-raised/50 md:-mx-3 md:rounded-[8px] md:px-3"
      >
        <span className="min-w-0">
          <span className="block text-sm font-medium text-ink">{m.symbol}-PERP</span>
          <span className="block text-xs text-ink-3">
            OI <span className="num">{compactUsd(oi)}</span>
          </span>
        </span>
        <Sparkline pts={day ?? []} className="max-[420px]:hidden" />
        <span className="w-[92px] text-right">
          <Num value={m.spot} format={fmtPrice} className="block text-sm font-medium text-ink" />
          <span className={`num block text-xs ${change == null ? "text-ink-3" : change >= 0 ? "text-up" : "text-down"}`}>
            {change == null ? "24h —" : `${signedPct(change, 2)} 24h`}
          </span>
        </span>
      </Link>
    </li>
  );
}

function EventRow({ v, now }: { v: EventView; now: number }) {
  const m = headlineMarket(v);
  const mIdx = m ? v.markets.indexOf(m) : 0;
  const model = asModel(useModel(v.event.id));
  const pair = impactPair(m, model, mIdx);
  const imp = impactText(m);
  const perp = m?.pPerp ?? null;
  const gap = perp != null && v.pAmm != null ? perp - v.pAmm : null;
  const pModel = model && model.eventId === v.event.id ? model.outputs.pFair : null;
  const swapsOpen = !now || now < swapCloseTs(v.event);
  const closedNote = closedOddsNote(v.pAmm, pModel, swapsOpen);
  const modelImp = pair.model && m && Math.abs(pair.model.pct) >= 0.0005 ? `${signedPct(pair.model.pct, 2)}` : null;
  const verdict = v.event.kind === "manual" ? macroVerdict(model, m?.symbol) : null;
  // after the swap cut-off the pool is frozen: lead with the model's odds, as the trade page and the API do
  const p = !swapsOpen && pModel !== null ? pModel : v.pAmm;
  return (
    <li className="border-t border-line">
      <div className="relative grid grid-cols-1 gap-x-6 gap-y-3 py-4 sm:grid-cols-[minmax(0,1fr)_auto] md:-mx-3 md:rounded-[8px] md:px-3 md:transition-colors md:hover:bg-raised/50">
        <div className="min-w-0">
          <Link href={`/trade/${v.event.id}`} className="text-sm text-ink after:absolute after:inset-0 after:content-['']">
            {v.event.question}
          </Link>
          <div className="num mt-1 text-xs text-ink-3">
            {now ? (
              <Term className="relative z-10" tip={`Trading stops ${closeLead(v.event)} before it resolves.`}>
                {`Resolves in ${shortCountdown(v.event.resolveTs - now)}`}
              </Term>
            ) : (
              `Trading stops ${closeLead(v.event)} before it resolves.`
            )}
          </div>
        </div>
        <div className="w-full sm:w-[220px]">
          <SplitBar
            p={p}
            height={34}
            label={`YES ${odds(p)}, NO ${odds(p != null ? 1 - p : null)}${p !== v.pAmm ? ", model odds after the pool closed" : ""}`}
            yes={(n) => <span className="num text-xs font-semibold text-yes-ink">{n ? odds(p) : `YES ${odds(p)}`}</span>}
            no={(n) => <span className="num ml-auto text-xs font-semibold text-no-ink">{n ? odds(p != null ? 1 - p : null) : `NO ${odds(p != null ? 1 - p : null)}`}</span>}
          />
          {m && imp && (
            <div className="num mt-1.5 flex justify-between text-xs text-ink-3">
              <span>{usd(m.cYes)}</span>
              <span>{m.symbol} in each world</span>
              <span>{usd(m.cNo)}</span>
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-ink-3 sm:col-span-2">
          {closedNote && <span className="text-ink-2">{closedNote}</span>}
          {verdict ? (
            <span title={verdict.long}>
              Event study: <span className="num text-ink-2">{verdict.short}</span>
            </span>
          ) : modelImp ? (
            <span>
              Impact on {m?.symbol}: model <span className="num text-ink-2">{modelImp}</span>
              {pair.traded ? (
                <>
                  , traded <span className="num text-ink-2">{signedPct(pair.traded.pct, 2)}</span>
                </>
              ) : (
                ", traded once both worlds trade"
              )}
            </span>
          ) : imp ? (
            <span>
              Impact <span className="num text-ink-2">{imp}</span>
            </span>
          ) : null}
          {perp != null && showPerpOdds(gap) && (
            <span>
              Odds from perps <span className="num text-ink-2">{gap != null && Math.abs(gap) < 0.005 ? `${odds(perp)}, in line with the pool` : `${odds(perp)}, gap ${pp(gap, 0)}`}</span>
            </span>
          )}
          <span className="num">{compactUsd(v.volume)} traded</span>
          <WhyPrice eventId={v.event.id} className="relative z-10 ml-auto" />
        </div>
      </div>
    </li>
  );
}

export function LiveMarkets() {
  const { views, snapshot, now } = useData();
  const reality = views.find((v) => v.event.id === 0);
  const flag = snapshot?.flagship ?? [];
  const open = views
    .filter((v) => v.event.kind !== "reality" && v.event.status === "open")
    // flagship first, then the events with two live worlds (odds nearest 50%), then soonest to resolve
    .sort(
      (a, b) =>
        Number(flag.includes(b.event.id)) - Number(flag.includes(a.event.id)) ||
        Math.abs((a.pAmm ?? 0.5) - 0.5) - Math.abs((b.pAmm ?? 0.5) - 0.5) ||
        a.event.resolveTs - b.event.resolveTs,
    )
    .slice(0, 4);

  return (
    <LandingSection
      id="markets"
      rail="Markets"
      title="Live markets"
      lede="Reality on the left. Every event splits it in two."
      aside={
        <ButtonLink href="/events" variant="secondary" size="sm">
          See all events
        </ButtonLink>
      }
    >
      <div className="grid gap-14 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-20">
        <div className="min-w-0">
          <h3 className="text-base font-semibold text-ink">Reality perps</h3>
          <p className="mt-1 text-sm text-ink-2">Up to 20x. Event worlds up to 10x.</p>
          <ul className="mt-6 border-b border-line">
            {!snapshot || !reality
              ? [0, 1, 2].map((i) => (
                  <li key={i} className="border-t border-line py-4">
                    <Skeleton className="h-6 w-full" />
                  </li>
                ))
              : reality.markets.map((m, i) => <RealityRow key={m.assetId} m={m} i={i} />)}
          </ul>
          <details className="group mt-8 border-t border-line pt-4">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-sm text-ink-2 transition-colors hover:text-ink [&::-webkit-details-marker]:hidden">
              How to read an event
              <svg width="12" height="12" viewBox="0 0 14 14" aria-hidden="true" className="shrink-0 text-ink-3 transition-transform duration-200 group-open:rotate-45">
                <path d="M7 2v10M2 7h10" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
            </summary>
            <p className="mt-3 text-xs leading-[18px] text-ink-2">
              <span className="text-ink">Odds</span> come from the event&apos;s pool. <span className="text-ink">Impact</span> is the gap between an asset&apos;s price in the two worlds. <span className="text-ink">Odds from perps</span> is a second
              reading from those two prices, shown when both worlds are priced and within 15 points of the pool. Where traded impact differs from the published model, both are shown.
            </p>
          </details>
        </div>

        <div className="min-w-0">
          <h3 className="text-base font-semibold text-ink">Open events</h3>
          {!snapshot ? (
            <div className="mt-6 flex flex-col gap-3">
              {[0, 1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-16 w-full" />
              ))}
            </div>
          ) : open.length === 0 ? (
            <div className="mt-6 border-t border-line">
              <EmptyState
                title="No open events right now"
                body="New ones list through the day. Or propose your own."
                action={
                  <ButtonLink href="/events#propose" variant="secondary" size="sm">
                    Propose an event
                  </ButtonLink>
                }
              />
            </div>
          ) : (
            <ul className="mt-6 border-b border-line">
              {open.map((v) => (
                <EventRow key={v.event.id} v={v} now={now} />
              ))}
            </ul>
          )}
          <p className="mt-5 text-xs leading-[18px] text-ink-3">
            {HOUSE_MM}{" "}
            <Link href="/stats#bots" className="link text-ink-2">
              Meet them
            </Link>
            . Same data:{" "}
            <Link href="/docs#impact-api" className="link text-ink-2">
              Event Impact API
            </Link>
            .
          </p>
        </div>
      </div>
    </LandingSection>
  );
}
