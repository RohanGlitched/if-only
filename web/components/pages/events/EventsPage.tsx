"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useData } from "@/components/data/DataProvider";
import { LiveFork } from "@/components/fork/LiveFork";
import { ButtonLink, EmptyState, Term } from "@/components/ui/primitives";
import { SplitBar } from "@/components/ui/SplitBar";
import { CATEGORIES, categoryName } from "@/lib/data/types";
import type { EventView } from "@/lib/data/derive";
import { compactUsd, countdown, odds, pp, shortCountdown, signedPct, usd } from "@/lib/format";
import { PageHeader, PageShell, PreviewNote, Section, TableSkeleton } from "../common";
import { bestMarketIdx, marketsLabel, worldConditions } from "@/lib/eventText";
import { CreateEvent } from "./CreateEvent";
import { headlineMarket } from "@/components/landing/LiveMarkets";
import { WhyPrice, useModel } from "@/components/landing/WhyPrice";
import { impactText, PERP_ODDS_HIDDEN, RESOLUTION_PATH_NOTE, RESOLUTION_PATH_SHORT } from "@/lib/copy";
import { asModel, macroVerdict, showPerpOdds } from "@/lib/modelView";
import { swapCloseTs, closedOddsNote } from "@/lib/apiOdds";
import { HOUSE_MM } from "@/lib/site";
import { heroMarket, isPlausible } from "@/lib/hero";
import { shortAddr } from "@/lib/format";
import { ResolutionSteps } from "./ResolutionSteps";

type StatusFilter = "all" | "open" | "resolved";

export const TIPS = {
  pool: "The probability of YES priced by the odds pool, where YES dollars trade against NO dollars.",
  perps: "A second reading of the odds, from where the two worlds' perps trade compared with today's price. It shows thin until both worlds are priced, and off model while it sits more than 15 points from the pool.",
  gap: "Odds from perps minus the headline odds. A wide gap means one side looks cheap, which traders can close for profit.",
  impact: "How much the event is worth to the asset: the YES-world price minus the NO-world price.",
  volume:
    "Odds-weighted volume: each world's perp volume times the odds of that world, plus the odds pool. Only the world that happens settles. It includes the house market makers, which trade most of today's volume on devnet.",
};

/**
 * Volume that counts: each world's perp volume weighted by the odds that world happens (after resolution, the world
 * that happened), plus the odds pool. House market makers are included; the label says so.
 */
export function weightedVolume(v: EventView): number {
  const pool = v.event.pool?.volume ?? v.event.stats.poolVolume ?? 0;
  const e = v.event;
  const p = e.status !== "open" && e.outcome !== null ? (e.outcome === 0 ? 1 : 0) : (v.pAmm ?? 0.5);
  const perps = e.markets.reduce((s, m) => s + p * m.worlds[0].volumeUsd + (1 - p) * m.worlds[1].volumeUsd, 0);
  return perps + pool;
}

/**
 * The featured event, by the hero's showcase rule (both worlds traded, a world gap under 8%, odds 10–90%): flagships
 * first, then oracle events, most traded first. Falls back to any two-sided open event, then to the most traded one.
 */
function pickFeatured(events: EventView[], flagship: number[]): { v: EventView; mi: number | null } | null {
  const open = events.filter((v) => v.event.status === "open" && v.tradable);
  const byVol = (a: EventView, b: EventView) => b.volume - a.volume;
  const calm = open.filter(isPlausible).sort((a, b) => Number(flagship.includes(b.event.id)) - Number(flagship.includes(a.event.id)) || Number(b.event.kind === "oracle") - Number(a.event.kind === "oracle") || byVol(a, b));
  if (calm[0]) return { v: calm[0], mi: heroMarket(calm[0]).idx };
  const two = (v: EventView) => v.pAmm != null && v.pAmm >= 0.2 && v.pAmm <= 0.8;
  const any = open.filter(two).sort((a, b) => Number(flagship.includes(b.event.id)) - Number(flagship.includes(a.event.id)) || Number(b.event.kind === "oracle") - Number(a.event.kind === "oracle") || byVol(a, b));
  const v = any[0] ?? open.sort(byVol)[0] ?? null;
  return v ? { v, mi: null } : null;
}

/** "Dec 14", or "Dec 8, 13:15 UTC" inside a day: the time the conditional prices are expected for. */
function expectedAt(ts: number, now: number): string {
  const d = new Date(ts * 1000);
  const day = d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  if (ts - now > 86400) return day;
  return `${day}, ${d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" })} UTC`;
}

/** The Fed decision: it resolves and lands during judging, so it gets its own line under the featured event. */
function pickFed(events: EventView[]): EventView | null {
  return events.find((v) => v.event.status === "open" && v.event.kind === "manual" && /\b(Fed|FOMC)\b/i.test(v.event.question)) ?? null;
}

export function EventsPage() {
  const { views, now, snapshot } = useData();
  const [status, setStatus] = useState<StatusFilter>("all");
  const [cat, setCat] = useState<number | null>(null);
  const [q, setQ] = useState("");

  const events = useMemo(() => views.filter((v) => v.event.id !== 0), [views]);
  const reality = views.find((v) => v.event.id === 0) ?? null;

  const flagship = snapshot?.flagship;
  const featured = useMemo(() => pickFeatured(events, flagship ?? []), [events, flagship]);
  const fed = useMemo(() => pickFed(events), [events]);

  const usedCats = useMemo(() => Array.from(new Set(events.map((v) => v.event.category))).sort((a, b) => a - b), [events]);

  const list = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return events
      .filter((v) => (status === "all" ? true : status === "open" ? v.event.status === "open" : v.event.status !== "open"))
      .filter((v) => (cat === null ? true : v.event.category === cat))
      .filter((v) => words.every((w) => v.event.question.toLowerCase().includes(w)))
      .sort((a, b) => {
        const ao = a.event.status === "open" ? 0 : 1;
        const bo = b.event.status === "open" ? 0 : 1;
        if (ao !== bo) return ao - bo;
        return ao === 0 ? a.event.resolveTs - b.event.resolveTs : b.event.resolveTs - a.event.resolveTs;
      });
  }, [events, status, cat, q]);

  const counts = {
    all: events.length,
    open: events.filter((v) => v.event.status === "open").length,
    resolved: events.filter((v) => v.event.status !== "open").length,
  };

  return (
    <PageShell>
      <PageHeader
        title="Events"
        lede="Every event splits a market into a YES world and a NO world. Pick the world you expect and trade inside it, or propose an event of your own."
        aside={
          <ButtonLink href="#propose" variant="secondary">
            Propose an event
          </ButtonLink>
        }
      />

      {/* Featured */}
      <div className="mt-10 md:mt-12">
        {featured ? <Featured v={featured.v} mi={featured.mi} now={now} /> : <div className="skeleton h-[340px] rounded-[12px]" />}
        {fed && fed.event.id !== featured?.v.event.id && <FedLine v={fed} now={now} />}
      </div>

      {/* Filters */}
      <div className="mt-14 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filter events">
          {(["all", "open", "resolved"] as StatusFilter[]).map((s) => (
            <Chip key={s} on={status === s} onClick={() => setStatus(s)}>
              {s === "all" ? "All" : s === "open" ? "Open" : "Resolved"}
              <span className="num ml-1.5 text-ink-3">{counts[s]}</span>
            </Chip>
          ))}
          <span className="mx-1 hidden h-5 w-px bg-line sm:block" aria-hidden="true" />
          <Chip on={cat === null} onClick={() => setCat(null)}>
            Every category
          </Chip>
          {usedCats.map((c) => (
            <Chip key={c} on={cat === c} onClick={() => setCat(cat === c ? null : c)}>
              {CATEGORIES[c] ?? "Other"}
            </Chip>
          ))}
        </div>
        <label className="relative block w-full lg:w-[300px]">
          <span className="sr-only">Search events</span>
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-3">
            <circle cx="7" cy="7" r="4.8" stroke="currentColor" strokeWidth="1.5" />
            <path d="M10.5 10.5L14 14" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search questions"
            className="h-10 w-full rounded-[12px] border border-line bg-surface pr-3 pl-9 text-sm text-ink outline-none placeholder:text-ink-3 focus-visible:border-line-2"
          />
        </label>
      </div>

      {/* List */}
      <div className="mt-5 overflow-hidden rounded-[12px] border border-line bg-[color:color-mix(in_srgb,var(--surface)_60%,transparent)]">
        <div className="hidden grid-cols-[minmax(0,5fr)_minmax(0,7fr)_96px] gap-8 border-b border-line px-6 py-3 text-xs text-ink-2 lg:grid">
          <span>Event</span>
          <span className="flex justify-between">
            <span>
              YES world, <Term tip={TIPS.pool}>odds</Term> and price
            </span>
            <span>NO world, price and odds</span>
          </span>
          <span className="text-right">Resolves</span>
        </div>
        {!snapshot ? (
          <TableSkeleton rows={6} />
        ) : list.length === 0 ? (
          <EmptyState
            title="No events match these filters"
            body={q ? `Nothing mentions “${q}”. Try a shorter word, or clear the filters.` : "Clear the filters to see every event, or list a new one below."}
            action={
              <button
                type="button"
                onClick={() => {
                  setQ("");
                  setCat(null);
                  setStatus("all");
                }}
                className="link text-sm"
              >
                Clear filters
              </button>
            }
          />
        ) : (
          <>
            <ul>
              {reality && (status === "all" || status === "resolved") && cat === null && !q && <RealityRow v={reality} />}
              {list
                .filter((v) => status === "resolved" || v.event.status === "open")
                .map((v) =>
                  status === "resolved" ? <ResolvedRow key={v.event.id} v={v} now={now} /> : <EventRow key={v.event.id} v={v} now={now} />,
                )}
            </ul>
            {status === "all" && <RecentlyResolved list={list.filter((v) => v.event.status !== "open")} now={now} />}
          </>
        )}
      </div>
      <PreviewNote />
      <p className="mt-4 text-xs text-ink-3">
        {HOUSE_MM}{" "}
        <Link href="/stats#bots" className="link text-ink-2">
          Meet them
        </Link>
        .
      </p>

      <Section
        id="propose"
        title="Propose an event"
        lede="Write the question and how it resolves, and see the market it would open. Listings are curated for now: a proposal is reviewed before it goes live."
      >
        <CreateEvent />
      </Section>

      <Section
        id="resolution"
        title="How resolution works"
        lede={`Every event moves through the same three steps, and anyone can run each one once its time comes. ${RESOLUTION_PATH_NOTE}`}
      >
        <ResolutionSteps />
      </Section>
    </PageShell>
  );
}

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={`inline-flex h-8 items-center rounded-full border px-3 text-sm transition-colors ${
        on ? "border-line-2 bg-raised text-ink" : "border-line text-ink-2 hover:border-line-2 hover:text-ink"
      }`}
    >
      {children}
    </button>
  );
}

function Featured({ v, mi: pickedMi, now }: { v: EventView; mi: number | null; now: number }) {
  const hm = headlineMarket(v);
  const mi = pickedMi ?? (hm ? Math.max(0, v.markets.indexOf(hm)) : bestMarketIdx(v));
  const m = v.markets[mi] ?? v.m0;
  const cond = worldConditions(v.event);
  const resolver = v.event.kind === "manual" ? v.event.resolver : null;
  const model = useModel(v.event.id);
  const verdict = v.event.kind === "manual" ? macroVerdict(model, m?.symbol) : null;
  const modelMk = asModel(model)?.outputs.markets.find((x) => x.m === mi);
  const modelPct = modelMk && modelMk.spot > 0 ? modelMk.impactUsd / modelMk.spot : null;
  return (
    <div className="relative grid grid-cols-1 overflow-hidden rounded-[12px] border border-line bg-[color:color-mix(in_srgb,var(--surface)_60%,transparent)] lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      <span aria-hidden="true" className="pointer-events-none absolute inset-0" style={{ background: "radial-gradient(50% 90% at 0% 0%, var(--yes-glow), transparent 70%), radial-gradient(50% 90% at 100% 100%, var(--no-glow), transparent 70%)" }} />
      <div className="relative flex min-w-0 flex-col justify-between gap-8 p-6 md:p-8">
        <div>
          <Link href={`/trade/${v.event.id}`} className="display block text-[20px] leading-[27px] text-ink hover:underline hover:decoration-[color:var(--line-2)] hover:underline-offset-4 md:text-[25px] md:leading-[32px]">
            {v.event.question}
          </Link>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-ink-3">
            <span className="rounded-full border border-line px-2 py-0.5 text-ink-2">{categoryName(v.event.category)}</span>
            Flagship event: both worlds priced and trading now
          </div>
          <p className="mt-3 text-sm text-ink-2">
            {marketsLabel(v)}.{cond ? ` YES if ${cond.yes}.` : ""}
            {resolver ? (
              <>
                {" "}Resolved by the If Only admin key{" "}
                <a href={`https://explorer.solana.com/address/${resolver}?cluster=devnet`} target="_blank" rel="noreferrer" className="link font-mono text-xs">
                  {shortAddr(resolver, 4)}
                </a>{" "}
                from{" "}
                <a href={v.event.sourceUrl} target="_blank" rel="noreferrer" className="link">
                  the public source
                </a>
                .
              </>
            ) : v.event.kind === "oracle" ? (
              ` Resolves from Pyth at the resolve time. ${RESOLUTION_PATH_SHORT} If nobody has resolved it an hour after that, the admin may resolve it by hand.`
            ) : null}
          </p>
          <div className="mt-6">
            {m && (
              <p className="num mb-3 text-sm text-ink-2">
                Expected {m.symbol} at {expectedAt(v.event.resolveTs, now)}:{" "}
                <span className="whitespace-nowrap font-semibold text-ink">
                  {usd(m.cYes)} <span className="text-yes-ink">if YES</span>
                </span>{" "}
                /{" "}
                <span className="whitespace-nowrap font-semibold text-ink">
                  {usd(m.cNo)} <span className="text-no-ink">if NO</span>
                </span>{" "}
                <span className="whitespace-nowrap text-ink-3">(today {usd(m.spot)})</span>
              </p>
            )}
            <div className="num mb-2 flex items-center justify-between text-sm">
              <span className="flex items-center gap-2 text-ink">
                <span className="h-2 w-2 rounded-full bg-yes" aria-hidden="true" />
                YES {odds(v.pAmm)}
              </span>
              <span className="flex items-center gap-2 text-ink">
                NO {odds(v.pAmm != null ? 1 - v.pAmm : null)}
                <span className="h-2 w-2 rounded-full bg-no" aria-hidden="true" />
              </span>
            </div>
            <SplitBar
              p={v.pAmm}
              height={52}
              yes={(n) => <span className="num text-sm font-semibold text-ink">{n ? <span className="text-yes-ink">{odds(v.pAmm)}</span> : m ? `${usd(m.cYes)} if YES` : "—"}</span>}
              no={(n) => <span className="num ml-auto text-sm font-semibold text-ink">{n ? <span className="text-no-ink">{odds(v.pAmm != null ? 1 - v.pAmm : null)}</span> : m ? `${usd(m.cNo)} if NO` : "—"}</span>}
              label={`Expected ${m?.symbol} at ${expectedAt(v.event.resolveTs, now)}: ${m ? usd(m.cYes) : ""} if YES, ${m ? usd(m.cNo) : ""} if NO`}
            />
          </div>
        </div>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-5 text-sm">
          <div>
            <dt className="text-xs text-ink-2">
              <Term tip={TIPS.impact}>Impact on {m?.symbol ?? "spot"}</Term>
            </dt>
            <dd className="num mt-1 text-base font-semibold text-ink">
              {impactText(m)?.replace(/^\S+ /, "") ??
                (verdict ? (
                  <span className="text-sm font-normal text-ink-2" title={verdict.long}>
                    {verdict.value}
                  </span>
                ) : modelPct !== null && Math.abs(modelPct) >= 0.0005 ? (
                  <span className="text-sm font-normal text-ink-2">Model {signedPct(modelPct, 2)}</span>
                ) : (
                  <span className="text-sm font-normal text-ink-2">Both worlds at today&apos;s price</span>
                ))}
            </dd>
            {verdict?.basis && <div className="num mt-0.5 text-xs text-ink-3">{verdict.basis}</div>}
          </div>
          <div>
            <dt className="text-xs text-ink-2">
              <Term tip={TIPS.perps}>Odds from perps</Term>
            </dt>
            <dd className="num mt-1 text-base font-semibold text-ink">
              {m?.pPerp != null && showPerpOdds(v.pAmm != null ? m.pPerp - v.pAmm : null) ? (
                <>
                  {odds(m.pPerp)}{" "}
                  <span className="text-sm font-normal text-ink-2">
                    {v.pAmm != null && Math.abs(m.pPerp - v.pAmm) < 0.005 ? "in line with the pool" : `gap ${pp(v.pAmm != null ? m.pPerp - v.pAmm : null, 0)}`}
                  </span>
                </>
              ) : (
                <span className="font-normal text-ink-3" title={m?.pPerp != null ? PERP_ODDS_HIDDEN : undefined}>
                  {m?.pPerp != null ? "Off model" : "Thin"}
                </span>
              )}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-ink-2">
              <Term tip={TIPS.volume}>Volume, odds-weighted</Term>
            </dt>
            <dd className="num mt-1 text-base font-semibold text-ink">{compactUsd(weightedVolume(v))}</dd>
            <div className="mt-0.5 text-xs text-ink-3">Incl. house market makers</div>
          </div>
          <div>
            <dt className="text-xs text-ink-2">Resolves in</dt>
            <dd className="num mt-1 text-base font-semibold text-ink">{countdown(v.event.resolveTs - now)}</dd>
          </div>
        </dl>
        <div className="flex flex-wrap items-center gap-4">
          <ButtonLink href={`/trade/${v.event.id}`}>Open in the terminal</ButtonLink>
          <WhyPrice eventId={v.event.id} />
        </div>
      </div>
      <div className="relative min-h-[300px] min-w-0 border-t border-line lg:border-t-0 lg:border-l">
        <div className="aspect-[16/11] h-full w-full p-2 lg:aspect-auto">
          <LiveFork view={v} marketIdx={mi} variant="terminal" />
        </div>
      </div>
    </div>
  );
}

/** One line for the Fed decision: when it resolves and lands, its odds, and what the event study says about crypto. */
function FedLine({ v, now }: { v: EventView; now: number }) {
  const m = headlineMarket(v);
  const doc = useModel(v.event.id);
  const verdict = macroVerdict(doc, m?.symbol);
  const d = new Date(v.event.resolveTs * 1000);
  const day = d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  const time = d.toISOString().slice(11, 16);
  return (
    <Link
      href={`/trade/${v.event.id}`}
      className="mt-3 grid gap-x-6 gap-y-2 rounded-[12px] border border-line px-5 py-4 transition-colors hover:border-line-2 md:grid-cols-[auto_minmax(0,1fr)_auto] md:items-center md:px-6"
    >
      <span className="flex items-center gap-2 text-sm text-ink">
        <span className="live-dot" aria-hidden="true" />
        Resolves and lands {day} during judging
        <span className="num text-ink-3">{time} UTC</span>
      </span>
      <span className="min-w-0 text-sm text-ink-2">
        {v.event.question} <span className="num text-ink">YES {odds(v.pAmm)}</span>
        {verdict ? <span className="text-ink-3" title={verdict.long}>. Event study on {m?.symbol}: {verdict.value}</span> : null}
      </span>
      <span className="num text-sm text-ink-2 md:text-right">in {shortCountdown(v.event.resolveTs - now)}</span>
    </Link>
  );
}

function RealityRow({ v }: { v: EventView }) {
  return (
    <li className="border-b border-line">
      <Link
        href="/trade/0"
        className="grid gap-3 px-5 py-4 transition-colors hover:bg-raised/60 md:px-6 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center lg:gap-6"
      >
        <div className="min-w-0">
          <div className="text-sm font-medium text-ink">Reality perps</div>
          <div className="mt-0.5 text-xs text-ink-2">The real market, where winning worlds land. Plain perpetuals with no event attached.</div>
        </div>
        <div className="num flex flex-wrap gap-x-6 gap-y-1 text-sm">
          {v.markets.map((m) => (
            <span key={m.assetId} className="text-ink">
              <span className="text-ink-2">{m.symbol}</span> {usd(m.spot)}
            </span>
          ))}
        </div>
      </Link>
    </li>
  );
}

/** Resolved events, compact: the last five, then the rest behind a disclosure, so open events lead the list. */
function RecentlyResolved({ list, now }: { list: EventView[]; now: number }) {
  const [all, setAll] = useState(false);
  if (!list.length) return null;
  const shown = all ? list : list.slice(0, 5);
  return (
    <div className="border-t border-line">
      <div className="flex items-center justify-between px-5 pt-4 pb-2 text-xs text-ink-2 md:px-6">
        <span>Recently resolved</span>
        <span className="num text-ink-3">{list.length} in all</span>
      </div>
      <ul>
        {shown.map((v) => (
          <ResolvedRow key={v.event.id} v={v} now={now} />
        ))}
      </ul>
      {list.length > 5 && (
        <button
          type="button"
          aria-expanded={all}
          onClick={() => setAll((x) => !x)}
          className="w-full border-t border-line px-5 py-3 text-left text-sm text-ink-2 transition-colors hover:text-ink md:px-6"
        >
          {all ? "Show fewer" : `Show all resolved (${list.length})`}
        </button>
      )}
    </div>
  );
}

function ResolvedRow({ v, now }: { v: EventView; now: number }) {
  const e = v.event;
  const w = (e.outcome ?? 0) as 0 | 1;
  const at = e.resolvedTs || e.resolveTs;
  return (
    <li className="border-t border-line first:border-t-0">
      <Link
        href={`/trade/${e.id}`}
        className="grid items-center gap-x-6 gap-y-1.5 px-5 py-2.5 transition-colors hover:bg-[color:color-mix(in_srgb,var(--raised)_55%,transparent)] md:px-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)_96px] lg:gap-8"
      >
        <span className="min-w-0 truncate text-sm text-ink-2">{e.question}</span>
        <span className="flex min-w-0 items-center gap-4">
          <SplitBar
            p={null}
            outcome={w}
            height={22}
            className="max-w-[260px] flex-1"
            label={`${w === 0 ? "YES" : "NO"} happened`}
            yes={w === 0 ? <span className="text-xs font-semibold text-yes-ink">YES happened</span> : <span />}
            no={w === 1 ? <span className="ml-auto text-xs font-semibold text-no-ink">NO happened</span> : <span />}
          />
          {weightedVolume(v) >= 1 && (
            <span className="num shrink-0 text-xs text-ink-3">
              Settled volume <span className="text-ink-2">{compactUsd(weightedVolume(v))}</span>
            </span>
          )}
        </span>
        <span className="num text-xs text-ink-3 lg:text-right">{e.status === "landed" ? "Landed" : "Landing"}, {shortCountdown(Math.max(60, now - at))} ago</span>
      </Link>
    </li>
  );
}

function EventRow({ v, now }: { v: EventView; now: number }) {
  const e = v.event;
  const open = e.status === "open";
  const m = headlineMarket(v);
  const swapsOpen = !now || now < swapCloseTs(e);
  const doc = useModel(open && (!swapsOpen || e.kind === "manual") ? e.id : -1);
  const model = asModel(doc);
  const pModel = model && model.eventId === e.id ? model.outputs.pFair : null;
  const closedNote = open ? closedOddsNote(v.pAmm, pModel, swapsOpen) : null;
  // after the swap cut-off the pool's odds are frozen: lead with the model's, as the trade page and the API do
  const p = open && !swapsOpen && pModel !== null ? pModel : v.pAmm;
  const verdict = open && e.kind === "manual" ? macroVerdict(doc, m?.symbol) : null;
  const imp = impactText(m);
  // the gap is measured against the odds this row headlines (the model's after the swap cut-off, the pool's before)
  const perpGap = m?.pPerp != null && p != null ? m.pPerp - p : null;
  const outcome = open ? null : ((e.outcome ?? 0) as 0 | 1);
  const priced = !!imp;
  const px = (w: 0 | 1) => (m ? usd(w === 0 ? m.cYes : m.cNo) : "—");
  return (
    <li className="border-b border-line last:border-b-0">
      <Link
        href={`/trade/${e.id}`}
        className="group grid gap-3 px-5 py-4 transition-colors hover:bg-[color:color-mix(in_srgb,var(--raised)_55%,transparent)] md:px-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)_96px] lg:items-center lg:gap-8"
      >
        <div className="min-w-0">
          <div className="text-base leading-[22px] text-balance text-ink lg:line-clamp-2">{e.question}</div>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-3">
            <span className="rounded-full border border-line px-2 py-px text-ink-2">{categoryName(e.category)}</span>
            <span>{e.kind === "oracle" ? `${marketsLabel(v)}, resolves from Pyth` : `${marketsLabel(v)}, resolved by the If Only admin`}</span>
          </div>
        </div>

        <div className="min-w-0">
          <SplitBar
            p={p}
            outcome={outcome}
            label={
              open
                ? `YES ${odds(p)}, ${m?.symbol ?? ""} ${px(0)} if YES; NO ${odds(p != null ? 1 - p : null)}, ${px(1)} if NO`
                : `${outcome === 0 ? "YES" : "NO"} happened`
            }
            yes={
              outcome === 1 ? (
                <span className="text-xs font-semibold">Void</span>
              ) : (
                (n: boolean) => (
                  <>
                    <span className="num text-xs font-semibold text-yes-ink md:text-sm">{outcome === 0 ? "YES happened" : n ? odds(p) : `YES ${odds(p)}`}</span>
                    {!n && <span className="num truncate text-sm text-ink max-sm:hidden">{priced || outcome === 0 ? `${m?.symbol} ${px(0)}` : ""}</span>}
                  </>
                )
              )
            }
            no={
              outcome === 0 ? (
                <span className="ml-auto text-xs font-semibold">Void</span>
              ) : (
                (n: boolean) => (
                  <>
                    {!n && <span className="num truncate text-sm text-ink max-sm:hidden">{priced || outcome === 1 ? `${m?.symbol} ${px(1)}` : ""}</span>}
                    <span className="num ml-auto text-xs font-semibold text-no-ink md:text-sm">{outcome === 1 ? "NO happened" : n ? odds(p != null ? 1 - p : null) : `NO ${odds(p != null ? 1 - p : null)}`}</span>
                  </>
                )
              )
            }
          />
          <div className="num mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs text-ink-3">
            {open ? (
              <>
                <span>
                  Odds from perps{" "}
                  {m?.pPerp != null && showPerpOdds(perpGap) ? (
                    <span className="text-ink-2">
                      {odds(m.pPerp)} ({perpGap != null && Math.abs(perpGap) < 0.005 ? "in line" : pp(perpGap, 0)})
                    </span>
                  ) : (
                    <span className="text-ink-2" title={m?.pPerp != null ? PERP_ODDS_HIDDEN : undefined}>
                      {m?.pPerp != null ? "off model" : "thin"}
                    </span>
                  )}
                </span>
                {imp ? (
                  <span>
                    Impact <span className="text-ink-2">{imp}</span>
                  </span>
                ) : verdict ? (
                  <span title={verdict.long}>
                    Event study <span className="text-ink-2">{verdict.short}</span>
                  </span>
                ) : null}
              </>
            ) : (
              <span>{e.status === "landed" ? "All positions landed in Reality" : "Positions landing now"}</span>
            )}
            {weightedVolume(v) >= 1 && (
              <span>
                Volume, odds-weighted <span className="text-ink-2">{compactUsd(weightedVolume(v))}</span>
              </span>
            )}
            {closedNote && <span className="text-ink-2">{closedNote}</span>}
          </div>
        </div>

        <div className="num text-sm lg:text-right">
          {open ? (
            <>
              <span className="text-ink">{shortCountdown(e.resolveTs - now)}</span>
              <span className="ml-1.5 text-xs text-ink-3 lg:mt-0.5 lg:ml-0 lg:block">to resolve</span>
            </>
          ) : (
            <span className="text-ink-3">{e.status === "landed" ? "Landed" : "Landing"}</span>
          )}
        </div>
      </Link>
    </li>
  );
}
