"use client";

import { useEffect, useState } from "react";
import type { EventView } from "@/lib/data/derive";
import { categoryName } from "@/lib/data/types";
import { Num, Term } from "@/components/ui/primitives";
import { countdown, odds, pct, pp, signedPct, signedUsd, usd } from "@/lib/format";
import { useData } from "@/components/data/DataProvider";
import { explorerTx } from "@/components/ui/Toast";
import { marketsLabel, worldConditions } from "@/lib/eventText";
import { rulesFor } from "@/lib/rules";
import { PredictOdds, PredictOddsLine } from "./PredictOdds";
import { When, perpOdds, phaseOf, useModel, useResolution, utcTimeFull, type ModelDoc, localTime } from "./common";

const SYM = ["SOL", "BTC", "ETH"] as const;

export function EventHeader({ view, marketIdx }: { view: EventView; marketIdx: number }) {
  const { now, snapshot } = useData();
  const ev = view.event;
  const m = view.markets[marketIdx] ?? view.m0;
  const model = useModel(ev.kind === "reality" ? null : ev.id);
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

  const phase = phaseOf(ev, now);
  const secs = ev.resolveTs - now;
  const perp = perpOdds(ev, view, 0);
  const condOracle = ev.cond ? snapshot?.oracles.find((o) => o.assetId === ev.cond!.assetId) : undefined;
  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-ink-2">
        <span>{categoryName(ev.category)}</span>
        <span aria-hidden="true" className="h-3 w-px bg-line" />
        {phase === "resolved" ? (
          <span className="text-ink">
            Resolved <span className={ev.outcome === 0 ? "text-yes" : "text-no"}>{ev.outcome === 0 ? "YES" : "NO"}</span>
            {ev.status === "landed" ? ", positions landed in Reality" : ""}
          </span>
        ) : phase === "closed" ? (
          <span className="num">
            Trading closed. Resolves in <span className="text-ink">{countdown(secs)}</span>
          </span>
        ) : (
          <span className="num">
            Resolves <When ts={ev.resolveTs} className="text-ink" />
          </span>
        )}
      </div>
      <h1 className="mt-2 max-w-[760px] text-lg leading-7 font-semibold text-pretty text-ink md:text-xl md:leading-[30px]">{ev.question}</h1>
      <WorldsLine view={view} />
      {ev.cond && condOracle && phase !== "resolved" && <ConditionLine cond={ev.cond} spot={condOracle.price} resolveTs={ev.resolveTs} />}

      {phase === "resolved" ? (
        <ResolvedFacts view={view} />
      ) : (
        <dl className="num mt-4 grid grid-cols-2 gap-x-6 gap-y-3 text-sm sm:flex sm:flex-wrap sm:items-end sm:gap-x-8">
          <div className="col-span-2 min-w-0 sm:col-span-1">
            <dt className="text-xs text-ink-2">
              <Term tip="The chance of YES set by the odds pool, where YES$ and NO$ trade against each other. This is the market's price.">Odds</Term>
            </dt>
            <dd className="mt-0.5 flex items-baseline gap-3 font-semibold whitespace-nowrap">
              <span className="text-[25px] leading-[30px] text-yes">YES {odds(view.pAmm)}</span>
              <span className="text-base text-no-ink">NO {odds(view.pAmm != null ? 1 - view.pAmm : null)}</span>
            </dd>
          </div>
          {model && (
            <Fact
              label={<Term tip="What the house market makers' published model says the chance is. Their quotes move the pool toward it.">Model fair odds</Term>}
              value={
                <span className="flex items-center gap-1.5 text-ink">
                  YES {odds(model.outputs.pFair)}
                  <WhyPrice model={model} />
                </span>
              }
            />
          )}
          <PredictOdds eventId={view.event.id} />
          <Fact
            label={<Term tip="The chance of YES implied by the two world prices and spot, (spot − NO price) ÷ (YES price − NO price). Shown only when both worlds have real two-sided positioning.">Perp-implied</Term>}
            value={
              perp.thin ? (
                <Term tip="Too little opposite positioning in the two worlds to read odds from their prices yet." className="font-normal text-ink-3">
                  Thin
                </Term>
              ) : (
                <span className="text-ink">
                  YES {odds(perp.p)} <span className="font-normal text-ink-2">({pp(view.pAmm != null && perp.p != null ? perp.p - view.pAmm : null)})</span>
                </span>
              )
            }
          />
          <Fact
            label={<Term tip="The YES-world price minus the NO-world price: what the market thinks this event is worth to the asset.">Event impact</Term>}
            value={
              m && Math.abs(m.impactPct) >= 0.0005 ? (
                <span className="text-ink">
                  {m.symbol} {signedUsd(m.impact)} <span className="text-ink-2">({signedPct(m.impactPct, 2)})</span>
                </span>
              ) : (
                <span className="font-normal text-ink-3">Not priced yet</span>
              )
            }
          />
        </dl>
      )}
      <RulesPanel view={view} pythAccount={condOracle?.pythAccount} />
    </div>
  );
}

function ConditionLine({ cond, spot, resolveTs }: { cond: NonNullable<EventView["event"]["cond"]>; spot: number; resolveTs: number }) {
  const sym = SYM[cond.assetId] ?? "Price";
  const meets = cond.cmp === "gte" ? spot >= cond.threshold : spot < cond.threshold;
  const away = cond.threshold > 0 ? (spot - cond.threshold) / cond.threshold : 0;
  const dp = cond.threshold >= 1000 ? 0 : 2;
  return (
    <p className="num mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
      <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-0.5">
        <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${meets ? "bg-yes" : "bg-no"}`} />
        <span className="text-ink">
          {sym} <Num value={spot} format={(v) => usd(v)} />
        </span>
        <span className="text-ink-2">now</span>
      </span>
      <span className="text-ink-2">
        YES needs {cond.cmp === "gte" ? "at or above" : "below"} <span className="text-ink">{usd(cond.threshold, dp)}</span> at{" "}
        <Term tip={utcTimeFull(resolveTs)}>{new Date(resolveTs * 1000).toISOString().slice(11, 16)} UTC</Term>
        <span className="text-ink-3">
          {" "}
          ({meets ? "on the YES side" : "on the NO side"}, {Math.abs(away * 100).toFixed(2)}% {away >= 0 ? "above" : "below"})
        </span>
      </span>
    </p>
  );
}

function ResolvedFacts({ view }: { view: EventView }) {
  const ev = view.event;
  const res = useResolution(ev);
  const [sample, setSample] = useState<number | null>(null);
  useEffect(() => {
    if (!res?.sig) return;
    let stop = false;
    import("@/lib/tx/events")
      .then(({ txEvents }) => txEvents(res.sig, 2))
      .then((evs) => {
        const r = evs.find((e) => e.name === "Resolved");
        const ts = r ? Number(String(r.data.sampleTs ?? 0)) : 0;
        if (!stop && ts > 0) setSample(ts);
      })
      .catch(() => {});
    return () => {
      stop = true;
    };
  }, [res?.sig]);
  const w = ev.outcome ?? 0;
  const price = res?.price ?? null;
  const sym = ev.cond ? SYM[ev.cond.assetId] : null;
  return (
    <dl className="num mt-4 grid grid-cols-2 gap-x-6 gap-y-3 text-sm sm:flex sm:flex-wrap sm:gap-x-8">
      <Fact label="Outcome" value={<span className={w === 0 ? "text-yes" : "text-no-ink"}>{w === 0 ? "YES" : "NO"} happened</span>} />
      {ev.kind === "oracle" && (
        <Fact label={`Resolved ${sym ?? ""} price`.replace("  ", " ")} value={price ? <span className="text-ink">{usd(price)}</span> : <span className="font-normal text-ink-3">—</span>} />
      )}
      <Fact
        label={ev.kind === "oracle" ? "Price time" : "Resolution time"}
        value={sample ? <When ts={sample} className="text-ink" /> : <When ts={ev.resolveTs} className="text-ink" />}
      />
      <Fact
        label="Resolution transaction"
        value={
          res?.sig ? (
            <a href={explorerTx(res.sig)} target="_blank" rel="noreferrer" className="link font-mono text-xs">
              {res.sig.slice(0, 6)}…{res.sig.slice(-6)}
            </a>
          ) : (
            <span className="font-normal text-ink-3">Looking it up</span>
          )
        }
      />
    </dl>
  );
}

function RulesPanel({ view, pythAccount }: { view: EventView; pythAccount?: string }) {
  const [open, setOpen] = useState(false);
  const rules = rulesFor(view.event, pythAccount, process.env.NEXT_PUBLIC_SOLANA_CLUSTER || "devnet");
  if (!rules) return null;
  return (
    <div className="mt-4 rounded-[10px] border border-line">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left text-sm"
      >
        <span className="min-w-0">
          <span className="text-ink">Resolution rules</span>
          <span className="ml-2 text-ink-2 max-sm:hidden">{rules.headline}</span>
        </span>
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" className={`shrink-0 text-ink-3 transition-transform ${open ? "rotate-180" : ""}`}>
          <path d="M3 4.5l3 3 3-3" stroke="currentColor" strokeWidth="1.4" fill="none" strokeLinecap="round" />
        </svg>
      </button>
      {open && (
        <div className="border-t border-line px-3.5 py-3 text-sm leading-[22px] text-ink-2">
          <p className="text-ink sm:hidden">{rules.headline}</p>
          <ol className="mt-1 flex list-decimal flex-col gap-1.5 pl-5 max-sm:mt-2">
            {rules.clauses.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ol>
          <p className="mt-2 text-xs text-ink-3">
            Trading in the worlds stops at <When ts={view.event.closeTs} />. Resolution time {localTime(view.event.resolveTs)}.
          </p>
          {rules.links.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
              {rules.links.map((l) => (
                <a key={l.href} href={l.href} target="_blank" rel="noreferrer" className="link text-xs">
                  {l.label}
                </a>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** A small info button with the published model's inputs. Renders nothing without a model. */
export function WhyPrice({ model, world, mIdx = 0 }: { model: ModelDoc | null; world?: 0 | 1; mIdx?: number }) {
  if (!model) return null;
  const mk = model.outputs.markets.find((x) => x.m === mIdx) ?? model.outputs.markets[0];
  const i = model.inputs;
  const lines: [string, string][] = [];
  if (world !== undefined && mk) lines.push([`Model ${mk.asset} if ${world === 0 ? "YES" : "NO"}`, usd(world === 0 ? mk.cYes : mk.cNo)]);
  lines.push(["Model chance of YES", pct(model.outputs.pFair, 1)]);
  if (i.condition) lines.push(["Condition", `${i.condition.asset} ${i.condition.cmp} ${usd(i.condition.threshold, i.condition.threshold >= 1000 ? 0 : 2)}`]);
  for (const [k, v] of Object.entries(i.spot ?? {}).slice(0, 3)) lines.push([`${k} oracle price`, usd(v)]);
  if (mk?.vol) lines.push([`${mk.asset} volatility (annual)`, pct(mk.vol, 0)]);
  if (mk?.rho != null && i.condition && mk.asset !== i.condition.asset) lines.push([`Correlation with ${i.condition.asset}`, mk.rho.toFixed(2)]);
  if (i.reference?.venues?.length) for (const v of i.reference.venues.slice(0, 2)) lines.push([`${v.venue} reference`, pct(v.pYes, 1)]);
  if (mk?.expectedMove) lines.push([`${mk.asset} move if YES vs NO`, `${signedPct(mk.expectedMove.delta, 2)}`]);
  if (i.timeLeftS > 0) lines.push(["Time to resolution", countdown(i.timeLeftS)]);
  return (
    <Term
      className="align-middle"
      tip={
        <span className="block min-w-[220px]">
          <span className="block text-ink">Why this price</span>
          <span className="mt-0.5 block">{model.model}.</span>
          <span className="num mt-1.5 grid grid-cols-[1fr_auto] gap-x-3 gap-y-0.5">
            {lines.map(([k, v]) => (
              <span key={k} className="contents">
                <span>{k}</span>
                <span className="text-right text-ink">{v}</span>
              </span>
            ))}
          </span>
          <PredictOddsLine eventId={model.eventId} />
          <span className="mt-1.5 block text-ink-3">House market makers quote toward this model. Updated {localTime(model.updatedAt, false)}.</span>
        </span>
      }
    >
      <span aria-label="Why this price" className="inline-flex h-4 w-4 items-center justify-center rounded-full border border-line-2 text-[10px] leading-none font-semibold text-ink-2 no-underline">
        i
      </span>
    </Term>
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
          <span className="text-yes">YES</span> if {c.yes}; <span className="text-no-ink">NO</span> if {c.no.replace(/^.*? is /, "it is ")}.
        </>
      ) : null}
    </p>
  );
}
