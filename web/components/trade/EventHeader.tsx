"use client";

import { useEffect, useState } from "react";
import type { EventView } from "@/lib/data/derive";
import { categoryName } from "@/lib/data/types";
import { Num, OddsBar, Term } from "@/components/ui/primitives";
import { countdown, odds, pct, pp, signedPct, signedUsd, usd } from "@/lib/format";
import { useData } from "@/components/data/DataProvider";
import { explorerTx } from "@/components/ui/Toast";
import { marketsLabel, worldConditions } from "@/lib/eventText";
import { rulesFor } from "@/lib/rules";
import { PredictOdds, PredictOddsLine } from "./PredictOdds";
import { ResolvingPanel, WhenSec, elapsed, useFirstPriceAfter } from "./Resolving";
import { resolvingState } from "@/lib/data/trading";
import { macroVerdict } from "@/lib/modelView";
import { resolutionPathLine } from "@/lib/copy";
import { PHOENIX_TIP, SpreadText, realityVsPhoenix, usePhoenixMark } from "./phoenix";
import {
  When,
  impactReading,
  localAt,
  oddsReading,
  phaseOf,
  trustedPerpOdds,
  useModel,
  useResolution,
  utcTimeFull,
  type ImpactReading,
  type ModelDoc,
  localTime,
} from "./common";

const SYM = ["SOL", "BTC", "ETH"] as const;
/** " at 09:00 UTC on Dec 7": the condition line below states the time in the viewer's zone. */
const UTC_TAIL = / at \d\d:\d\d UTC on .*$/;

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
          <PhoenixFacts symbol={m.symbol} mark={m.worlds[0].mark} />
        </dl>
      </div>
    );
  }

  const phase = phaseOf(ev, now);
  const secs = ev.resolveTs - now;
  const resolving = resolvingState(ev, now);
  const condOracle = ev.cond ? snapshot?.oracles.find((o) => o.assetId === ev.cond!.assetId) : undefined;
  return (
    <div>
      <h1 className="display max-w-[860px] text-[20px] leading-[26px] text-pretty text-ink md:text-[25px] md:leading-[31px]">
        {ev.question}
      </h1>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-ink-2">
        <span>{categoryName(ev.category)}</span>
        <span aria-hidden="true" className="h-3 w-px bg-line" />
        {phase === "resolved" ? (
          <span className="text-ink">
            Resolved <span className={ev.outcome === 0 ? "text-yes" : "text-no"}>{ev.outcome === 0 ? "YES" : "NO"}</span>
            {ev.status === "landed" ? ", positions landed in Reality" : ""}
          </span>
        ) : resolving ? (
          <span className="num text-ink">
            Resolving <span className="text-ink-2">{elapsed(resolving.since)} past the deadline</span>
          </span>
        ) : phase === "closed" ? (
          <span className="num">
            Trading closed. Resolves in <span className="text-ink">{countdown(secs)}</span>
          </span>
        ) : (
          <span className="num">
            Resolves <When ts={ev.resolveTs} className="text-ink" /> your time
          </span>
        )}
      </div>
      {!(ev.cond && condOracle && phase !== "resolved") && <WorldsLine view={view} />}
      {ev.cond && condOracle && phase !== "resolved" && <ConditionLine ev={ev} cond={ev.cond} spot={condOracle.price} resolveTs={ev.resolveTs} resolving={!!resolving} />}

      {phase === "resolved" ? (
        <ResolvedFacts view={view} />
      ) : resolving ? (
        <>
          <ResolvingPanel ev={ev} className="mt-4 max-w-[640px]" />
          {view.pAmm != null && ev.pool && (
            <p className="num mt-2 text-xs text-ink-3">
              <Term tip="Live model odds are hidden after the deadline: the outcome now depends only on the price at the time.">Odds pool closed at {odds(view.pAmm)} YES</Term>
            </p>
          )}
        </>
      ) : (
        <OpenFacts view={view} model={model} marketIdx={marketIdx} />
      )}
      <RulesPanel view={view} pythAccount={condOracle?.pythAccount} />
    </div>
  );
}

/** Odds, model odds, perp-implied odds (only when trustworthy) and event impact, for an event before it resolves. */
function OpenFacts({ view, model, marketIdx }: { view: EventView; model: ModelDoc | null; marketIdx: number }) {
  const { now } = useData();
  const ev = view.event;
  const r = oddsReading(view, model, now);
  const perp = trustedPerpOdds(ev, view, model, marketIdx);
  const imp = impactReading(view, model, marketIdx);
  return (
    <>
      <dl
        className={`num mt-4 grid grid-cols-2 content-start gap-x-6 gap-y-3 text-sm max-sm:min-h-[268px] sm:flex sm:flex-wrap sm:content-start sm:items-end sm:gap-x-8 ${ev.kind === "manual" ? "sm:min-h-[164px]" : "sm:min-h-[112px]"}`}
      >
        <div className="col-span-2 min-w-0 sm:col-span-1">
          <dt className="text-xs text-ink-2">
            {r.leadSource === "model" ? (
              <Term tip="Odds trading has stopped for this event, so the pool's odds no longer move. The headline is the published model's chance of YES now, from the live price feed.">
                Model odds now
              </Term>
            ) : (
              <Term tip="The chance of YES set by the odds pool, where YES$ and NO$ trade against each other. This is the market's price.">Odds</Term>
            )}
          </dt>
          <dd className="mt-0.5 flex items-baseline gap-3 font-semibold whitespace-nowrap">
            <span className="display-num text-[25px] leading-[30px] text-yes-ink">YES {odds(r.lead)}</span>
            <span className="display-num text-[20px] text-no-ink">NO {odds(r.lead != null ? 1 - r.lead : null)}</span>
            {r.leadSource === "model" && <WhyPrice model={model} mIdx={marketIdx} impact={imp} />}
          </dd>
          <OddsBar p={r.lead} thin className="mt-2 w-[200px] max-w-full" />
        </div>
        {r.frozen ? (
          <Fact
            label={<Term tip="Swaps in the odds pool stop before resolution, when the pool lags the price feed the most. Its odds stay where they closed.">Odds pool</Term>}
            value={
              <span className="text-ink">
                Closed at {odds(r.pool)} <span className="font-normal text-ink-2">at <When ts={r.cutoff} withDate={false} /></span>
              </span>
            }
          />
        ) : (
          model && (
            <Fact
              label={<Term tip="What the house market makers' published model says the chance is. Their quotes move the pool toward it.">Model fair odds</Term>}
              value={
                <span className="flex items-center gap-1.5 text-ink">
                  YES {odds(model.outputs.pFair)}
                  <WhyPrice model={model} mIdx={marketIdx} impact={imp} />
                </span>
              }
            />
          )
        )}
        <PredictOdds eventId={view.event.id} />
        {perp !== null && !r.frozen && (
          <Fact
            label={<Term tip="The chance of YES implied by the two world prices and spot, (spot − NO price) ÷ (YES price − NO price). Shown only when both worlds have real two-sided positioning and it is within 15 points of the pool.">Perp-implied</Term>}
            value={
              <span className="text-ink-2">
                YES {odds(perp)}{" "}
                <span className="font-normal text-ink-3">
                  ({view.pAmm != null && Math.abs(perp - view.pAmm) < 0.005 ? "in line with the pool" : pp(view.pAmm != null ? perp - view.pAmm : null)})
                </span>
              </span>
            }
          />
        )}
        <ImpactFact imp={imp} model={model} resolveTs={ev.resolveTs} now={now} />
        <BranchPhoenix symbol={view.markets[marketIdx]?.symbol ?? view.m0?.symbol} spot={view.markets[marketIdx]?.spot ?? view.m0?.spot ?? 0} />
      </dl>
      {r.frozen && r.model !== null ? (
        <p className="num mt-2 text-xs text-ink-2" role="status">
          Pool closed at {odds(r.pool)}; model now {odds(r.model)}.
        </p>
      ) : !r.frozen && r.pool !== null && r.model !== null && Math.abs(r.pool - r.model) > 0.05 ? (
        <p className="num mt-2 text-xs text-ink-2" role="status">
          <Term tip="The pool is catching up to the model, as the house market makers trade toward it. Swaps fill at the pool's odds.">
            Pool {odds(r.pool)}, model {odds(r.model)}
          </Term>
        </p>
      ) : null}
    </>
  );
}

/** Event impact: the traded number when the book agrees with the model; both, labelled, while it is still converging. */
function ImpactFact({ imp, model, resolveTs, now }: { imp: ImpactReading; model?: ModelDoc | null; resolveTs: number; now: number }) {
  // macro events: the event study's verdict instead of "not priced"
  const verdict = macroVerdict(model, imp.symbol);
  const unpriced = verdict ? (
    <Term tip={[verdict.long, verdict.basis].filter(Boolean).join(" ")}>
      <span className="font-normal text-ink-2">Model: {verdict.short}</span>
    </Term>
  ) : (
    <span className="font-normal text-ink-3">Not priced yet</span>
  );
  const fmt = (x: { usd: number; pct: number }) => (
    <>
      {signedUsd(x.usd, Math.abs(x.usd) >= 1000 ? 0 : 2)} <span className="font-normal text-ink-2">({signedPct(x.pct, 2)})</span>
    </>
  );
  if (!imp.agree && imp.model) {
    return (
      <div className="col-span-2 min-w-0 sm:col-span-1">
        <dt className="text-xs text-ink-2">
          <Term tip="The YES-world price minus the NO-world price. The model's number is where the house market makers quote toward; the traded number is where the two worlds' books are now. They have not met yet.">
            Event impact on {imp.symbol}
          </Term>
          <span className="ml-1.5 text-ink-3">Traded prices still converging</span>
        </dt>
        <dd className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-sm font-medium whitespace-nowrap">
          <span className="text-ink">
            <span className="font-normal text-ink-2">Model</span> {fmt(imp.model)}
          </span>
          <span className="text-ink-2">
            <span className="font-normal text-ink-3">Traded</span> {imp.traded ? fmt(imp.traded) : verdict ? "both worlds at spot" : "not priced yet"}
          </span>
        </dd>
      </div>
    );
  }
  if (imp.traded && imp.prices) {
    const d = new Date(resolveTs * 1000);
    const at = resolveTs - now > 20 * 3600 ? d.toLocaleDateString("en-US", { month: "short", day: "numeric" }) : localTime(resolveTs, false);
    const dp = imp.prices.spot >= 1000 ? 0 : 2;
    return (
      <Fact
        label={
          <Term
            tip={`Each world's traded ${imp.symbol} price: where the market expects ${imp.symbol} to be at the resolution time if that world happens. The gap, ${signedUsd(imp.traded.usd, 2)} (${signedPct(imp.traded.pct, 2)}), is what the market thinks this event is worth to ${imp.symbol}.`}
          >
            Expected at {at}
          </Term>
        }
        value={
          <span className="text-ink">
            {imp.symbol} <span className="text-yes-ink">{usd(imp.prices.yes, dp)}</span> <span className="font-normal text-ink-2">if YES,</span>{" "}
            <span className="text-no-ink">{usd(imp.prices.no, dp)}</span> <span className="font-normal text-ink-2">if NO</span>{" "}
            <span className="font-normal text-ink-3">(today {usd(imp.prices.spot, dp)})</span>
            {verdict && (
              <Term
                tip={[verdict.long, verdict.basis, verdict.reliable ? "" : "The traded gap is where the house quotes, not a measured effect."].filter(Boolean).join(" ")}
                className="mt-0.5 block w-fit text-xs font-normal"
              >
                <span className={verdict.reliable ? "text-ink-2" : "text-ink-3"}>Event study: {verdict.value}</span>
              </Term>
            )}
          </span>
        }
      />
    );
  }
  return (
    <Fact
      label={<Term tip="The YES-world price minus the NO-world price: what the market thinks this event is worth to the asset.">Event impact</Term>}
      value={
        imp.traded ? (
          <span className="text-ink">
            {imp.symbol} {fmt(imp.traded)}
          </span>
        ) : (
          unpriced
        )
      }
    />
  );
}

function ConditionLine({
  ev,
  cond,
  spot,
  resolveTs,
  resolving,
}: {
  ev: EventView["event"];
  cond: NonNullable<EventView["event"]["cond"]>;
  spot: number;
  resolveTs: number;
  resolving: boolean;
}) {
  const sym = SYM[cond.assetId] ?? "Price";
  const first = useFirstPriceAfter(ev);
  if (resolving) {
    // after the deadline the live price no longer matters: show the first sampled price at or after it, once known
    const dp0 = cond.threshold >= 1000 ? 0 : 2;
    const yes = first ? (cond.cmp === "gte" ? first.price >= cond.threshold : first.price < cond.threshold) : null;
    return (
      <p className="num mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-ink-2">
        <span>
          YES needs {sym} {cond.cmp === "gte" ? "at or above" : "below"} <span className="text-ink">{usd(cond.threshold, dp0)}</span> at <WhenSec ts={resolveTs} />.
        </span>
        {first ? (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-0.5">
            <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${yes ? "bg-yes" : "bg-no"}`} />
            <span className="text-ink">
              {sym} {usd(first.price)}
            </span>
            <span className="text-ink-2">
              at <WhenSec ts={first.ts} />, {yes ? "YES" : "NO"} side
            </span>
          </span>
        ) : (
          <span className="text-ink-3">Waiting for the first price after the deadline.</span>
        )}
      </p>
    );
  }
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
      <span className="text-ink-2 sm:hidden">
        YES needs {cond.cmp === "gte" ? "≥" : "<"} <span className="text-ink">{usd(cond.threshold, dp)}</span>, {meets ? "on the YES side" : "on the NO side"}
      </span>
      <span className="text-ink-2 max-sm:hidden">
        YES needs {cond.cmp === "gte" ? "at or above" : "below"} <span className="text-ink">{usd(cond.threshold, dp)}</span> at{" "}
        <Term tip={utcTimeFull(resolveTs)}>{localAt(resolveTs)}</Term>
        <span className="text-ink-3">
          {" "}
          ({meets ? "on the YES side" : "on the NO side"}, {Math.abs(away * 100).toFixed(2)}% {away >= 0 ? "above" : "below"})
        </span>
      </span>
    </p>
  );
}

/** Resolved.path (program v4): how the outcome was decided. */
const PATH_LABEL: Record<number, { label: string; tip: string }> = {
  0: { label: "Pyth price update", tip: "The first Pyth price update published at or after the resolution time, passed to the program and verified on chain." },
  1: { label: "Stored first sample", tip: "The program's stored oracle sample that straddles the resolution time: the first Pyth price at or after it, saved as it landed." },
  2: { label: "Fallback from history", tip: "No price straddling the time was stored, so 5 minutes after the time the program resolved from its sampled price history." },
  3: { label: "Resolver", tip: "A manual event: the approved resolver posted the outcome." },
};

function ResolvedFacts({ view }: { view: EventView }) {
  const ev = view.event;
  const res = useResolution(ev);
  const [sample, setSample] = useState<number | null>(null);
  const [path, setPath] = useState<number | null>(null);
  useEffect(() => {
    if (!res?.sig) return;
    let stop = false;
    import("@/lib/tx/events")
      .then(({ txEvents }) => txEvents(res.sig, 2))
      .then((evs) => {
        const r = evs.find((e) => e.name === "Resolved");
        const ts = r ? Number(String(r.data.sampleTs ?? 0)) : 0;
        if (!stop && ts > 0) setSample(ts);
        if (!stop && r && r.data.path !== undefined && r.data.path !== null) setPath(Number(String(r.data.path)));
      })
      .catch(() => {});
    return () => {
      stop = true;
    };
  }, [res?.sig]);
  const w = ev.outcome ?? 0;
  const price = res?.price ?? null;
  const PATH_KEY = ["pyth_update", "stored_update", "sample", "manual"] as const;
  const px = price ?? ev.resolvedPrice ?? null;
  const pathLine =
    path === 2
      ? `Resolved from the program's sampled price history, 5 minutes after the time${px ? `, ${usd(px)}` : ""}.`
      : path !== null
        ? resolutionPathLine({ path: PATH_KEY[path] ?? null, publish_time: null, resolved_price: px })
        : null;
  const sym = ev.cond ? SYM[ev.cond.assetId] : null;
  return (
    <>
    <dl className="num mt-4 grid grid-cols-2 gap-x-6 gap-y-3 text-sm sm:flex sm:flex-wrap sm:gap-x-8">
      <Fact label="Outcome" value={<span className={w === 0 ? "text-yes" : "text-no-ink"}>{w === 0 ? "YES" : "NO"} happened</span>} />
      {ev.kind === "oracle" && (
        <Fact label={`Resolved ${sym ?? ""} price`.replace("  ", " ")} value={px ? <span className="text-ink">{usd(px)}</span> : <span className="font-normal text-ink-3">Looking it up</span>} />
      )}
      <Fact
        // the price's own publish time comes from the program's Resolved log; until it is known (or for an old event
        // whose log has none) the row says what it shows, the resolution time
        label={ev.kind === "oracle" && sample ? "Price time" : "Resolution time"}
        value={sample ? <When ts={sample} className="text-ink" /> : <When ts={ev.resolveTs} className="text-ink" />}
      />
      {/* reserved from the first paint, so the rows do not grow under a viewer who just scrolled to the strip */}
      <Fact
        label={path !== null && PATH_LABEL[path] ? <Term tip={PATH_LABEL[path].tip}>Resolved from</Term> : "Resolved from"}
        value={path !== null && PATH_LABEL[path] ? <span className="text-ink">{PATH_LABEL[path].label}</span> : <span className="font-normal text-ink-3">Looking it up</span>}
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
    <p className="num mt-2 min-h-[36px] text-xs leading-[18px] text-ink-2 sm:min-h-[18px]">{pathLine ?? " "}</p>
    {ev.kind === "oracle" && sym && (
      <p className="num mt-1 text-xs leading-[18px] text-ink-3">
        <Term tip={`The chart's history is Binance ${sym}/USDT, which usually prints about 0.05% to 0.15% above USD, so a price close to the threshold can sit on the other side there.`}>
          Settled on Pyth {sym}/USD{px ? `, ${usd(px)}` : ""}
        </Term>
      </p>
    )}
    </>
  );
}

function RulesPanel({ view, pythAccount }: { view: EventView; pythAccount?: string }) {
  const [open, setOpen] = useState(false);
  const rules = rulesFor(view.event, pythAccount, process.env.NEXT_PUBLIC_SOLANA_CLUSTER || "devnet");
  if (!rules) return null;
  return (
    <div className="mt-4 rounded-[10px] border border-line bg-[color:color-mix(in_srgb,var(--surface)_50%,transparent)]">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center justify-between gap-3 px-3.5 py-2 text-left text-[13px]"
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
            Trading in the worlds stops at <When ts={view.event.closeTs} />. Resolution time <When ts={view.event.resolveTs} />.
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
export function WhyPrice({ model, world, mIdx = 0, impact }: { model: ModelDoc | null; world?: 0 | 1; mIdx?: number; impact?: ImpactReading }) {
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
  if (impact?.model) lines.push([`Model impact on ${impact.symbol}`, `${signedUsd(impact.model.usd, 2)} (${signedPct(impact.model.pct, 2)})`]);
  const mv = macroVerdict(model, impact?.symbol);
  if (mv) lines.push([`Event study on ${impact?.symbol ?? mk?.asset ?? ""}`.trim(), mv.value]);
  if (impact) lines.push([`Traded impact on ${impact.symbol}`, impact.traded ? `${signedUsd(impact.traded.usd, 2)} (${signedPct(impact.traded.pct, 2)})` : mv ? "Both worlds at spot" : "Not priced yet"]);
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
          <span className="mt-1.5 block text-ink-3">
            House market makers quote toward this model.{impact && !impact.agree ? " The traded prices have not reached it yet." : ""} Updated {localTime(model.updatedAt, false)}.
          </span>
        </span>
      }
    >
      <span aria-label="Why this price" className="inline-flex h-4 w-4 items-center justify-center rounded-full border border-line-2 text-[10px] leading-none font-semibold text-ink-2 no-underline">
        i
      </span>
    </Term>
  );
}

function PhoenixFacts({ symbol, mark }: { symbol: string; mark: number }) {
  const p = usePhoenixMark(symbol);
  if (!p) return null;
  return (
    <>
      <Fact label={<Term tip={PHOENIX_TIP}>Phoenix (mainnet)</Term>} value={<Num value={p.mark} format={(v) => usd(v)} />} />
      <Fact
        label={<Term tip="How far this Reality mark sits from Phoenix's live mainnet mark for the same perp. Our prices come from Pyth on devnet, so a small gap is normal.">Reality vs Phoenix</Term>}
        value={<SpreadText spread={realityVsPhoenix(mark, p)} />}
      />
    </>
  );
}

/** The branch asset's live Phoenix mainnet mark next to its devnet Pyth spot. */
function BranchPhoenix({ symbol, spot }: { symbol: string | undefined; spot: number }) {
  const p = usePhoenixMark(symbol);
  if (!p || !symbol) return null;
  return (
    <Fact
      label={<Term tip={`${PHOENIX_TIP} Next to it: how far today's Pyth price for ${symbol}, the one both worlds start from, sits from Phoenix's mark.`}>Phoenix {symbol} (mainnet)</Term>}
      value={
        <span className="text-ink">
          <Num value={p.mark} format={(v) => usd(v)} /> <span className="font-normal text-ink-2">(spot <SpreadText spread={realityVsPhoenix(spot, p)} />)</span>
        </span>
      }
    />
  );
}

function Fact({ label, value }: { label: React.ReactNode; value: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-ink-2">{label}</dt>
      <dd className="mt-1 text-sm font-medium sm:whitespace-nowrap">{value}</dd>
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
          <span className="text-yes">YES</span> if {c.yes.replace(UTC_TAIL, "")}; <span className="text-no-ink">NO</span> if {c.no.replace(UTC_TAIL, "").replace(/^.*? is /, "it is ")}.
        </>
      ) : null}
    </p>
  );
}
