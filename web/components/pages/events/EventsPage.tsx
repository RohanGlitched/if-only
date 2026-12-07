"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useData } from "@/components/data/DataProvider";
import { LiveFork } from "@/components/fork/LiveFork";
import { ButtonLink, EmptyState, OddsBar, Term } from "@/components/ui/primitives";
import { CATEGORIES, categoryName } from "@/lib/data/types";
import type { EventView } from "@/lib/data/derive";
import { compactUsd, countdown, odds, pp, shortCountdown, signedPct, signedUsd, usd } from "@/lib/format";
import { PageHeader, PageShell, PreviewNote, Section, TableSkeleton } from "../common";
import { bestMarketIdx, marketsLabel, worldConditions } from "@/lib/eventText";
import { CreateEvent } from "./CreateEvent";
import { ResolutionSteps } from "./ResolutionSteps";

type StatusFilter = "all" | "open" | "resolved";

export const TIPS = {
  pool: "The probability of YES priced by the odds pool, where YES dollars trade against NO dollars.",
  perps: "The probability of YES implied by where the two worlds' perps trade compared with today's price.",
  gap: "Perps-implied odds minus pool odds. A wide gap means one side looks cheap, which traders can close for profit.",
  impact: "How much the event is worth to the asset: the YES-world price minus the NO-world price.",
  volume: "Dollar value traded in both worlds' perps plus the odds pool since the event opened.",
};

export function EventsPage() {
  const { views, now, snapshot } = useData();
  const [status, setStatus] = useState<StatusFilter>("all");
  const [cat, setCat] = useState<number | null>(null);
  const [q, setQ] = useState("");

  const events = useMemo(() => views.filter((v) => v.event.id !== 0), [views]);
  const reality = views.find((v) => v.event.id === 0) ?? null;

  const featured = useMemo(
    () => [...events].filter((v) => v.event.status === "open" && v.tradable).sort((a, b) => b.volume - a.volume)[0] ?? null,
    [events],
  );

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
        lede="Every event splits a market into a YES world and a NO world. Pick the world you expect, trade inside it, or list an event of your own."
        aside={
          <ButtonLink href="#create" variant="secondary">
            Create an event
          </ButtonLink>
        }
      />

      {/* Featured */}
      <div className="mt-10 md:mt-12">
        {featured ? <Featured v={featured} now={now} /> : <div className="skeleton h-[340px] rounded-[14px]" />}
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
            className="h-10 w-full rounded-[10px] border border-line bg-surface pr-3 pl-9 text-sm text-ink outline-none placeholder:text-ink-3 focus-visible:border-line-2"
          />
        </label>
      </div>

      {/* List */}
      <div className="mt-5 overflow-hidden rounded-[14px] border border-line bg-surface">
        <div className="hidden grid-cols-[minmax(0,1fr)_180px_150px_150px_110px_120px] gap-6 border-b border-line px-6 py-3 text-xs text-ink-2 lg:grid">
          <span>Event</span>
          <span>Odds of YES</span>
          <span>
            <Term tip={TIPS.perps}>Perps imply</Term>
          </span>
          <span>
            <Term tip={TIPS.impact}>Impact</Term>
          </span>
          <span className="text-right">
            <Term tip={TIPS.volume}>Volume</Term>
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
          <ul>
            {reality && (status === "all" || status === "resolved") && cat === null && !q && <RealityRow v={reality} />}
            {list.map((v) => (
              <EventRow key={v.event.id} v={v} now={now} />
            ))}
          </ul>
        )}
      </div>
      <PreviewNote />

      <Section
        id="create"
        title="Create an event"
        lede="Anyone can list an event. You post a bond, pick how it resolves, and earn a tenth of every fee the event books."
      >
        <CreateEvent />
      </Section>

      <Section
        id="resolution"
        title="How resolution works"
        lede="Every event moves through the same three steps, and anyone can run each one once its time comes."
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

function Featured({ v, now }: { v: EventView; now: number }) {
  const mi = bestMarketIdx(v);
  const m = v.markets[mi] ?? v.m0;
  const cond = worldConditions(v.event);
  return (
    <div className="grid grid-cols-1 overflow-hidden rounded-[14px] border border-line bg-surface lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      <div className="flex min-w-0 flex-col justify-between gap-8 p-6 md:p-8">
        <div>
          <Link href={`/trade/${v.event.id}`} className="block text-lg leading-[28px] font-medium text-ink hover:underline hover:decoration-[color:var(--line-2)] hover:underline-offset-4 md:text-xl md:leading-[30px]">
            {v.event.question}
          </Link>
          <div className="mt-2 text-xs text-ink-3">
            {categoryName(v.event.category)}
            <span className="mx-1.5" aria-hidden="true">/</span>
            The most traded open event right now
          </div>
          <p className="mt-3 text-sm text-ink-2">
            {marketsLabel(v)}.{cond ? ` YES if ${cond.yes}.` : ""}
          </p>
          <div className="mt-6">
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
            <OddsBar p={v.pAmm} />
          </div>
        </div>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-5 text-sm">
          <div>
            <dt className="text-xs text-ink-2">
              <Term tip={TIPS.impact}>Impact on {m?.symbol ?? "spot"}</Term>
            </dt>
            <dd className="num mt-1 text-base font-semibold text-ink">
              {m ? signedUsd(m.impact) : "—"} <span className="text-sm font-normal text-ink-2">{m ? signedPct(m.impactPct, 2) : ""}</span>
            </dd>
          </div>
          <div>
            <dt className="text-xs text-ink-2">
              <Term tip={TIPS.gap}>Odds gap</Term>
            </dt>
            <dd className="num mt-1 text-base font-semibold text-ink">{pp(v.gap)}</dd>
          </div>
          <div>
            <dt className="text-xs text-ink-2">
              <Term tip={TIPS.volume}>Volume</Term>
            </dt>
            <dd className="num mt-1 text-base font-semibold text-ink">{compactUsd(v.volume)}</dd>
          </div>
          <div>
            <dt className="text-xs text-ink-2">Resolves in</dt>
            <dd className="num mt-1 text-base font-semibold text-ink">{countdown(v.event.resolveTs - now)}</dd>
          </div>
        </dl>
        <div className="flex flex-wrap gap-3">
          <ButtonLink href={`/trade/${v.event.id}`}>Open in the terminal</ButtonLink>
        </div>
      </div>
      <div className="min-h-[260px] min-w-0 border-t border-line lg:border-t-0 lg:border-l">
        <div className="aspect-[16/11] h-full w-full p-2 lg:aspect-auto">
          <LiveFork view={v} marketIdx={mi} compact />
        </div>
      </div>
    </div>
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

function EventRow({ v, now }: { v: EventView; now: number }) {
  const e = v.event;
  const open = e.status === "open";
  const m = v.m0;
  const resolvedLabel = e.outcome === 0 ? "Resolved YES" : "Resolved NO";
  return (
    <li className="border-b border-line last:border-b-0">
      <Link
        href={`/trade/${e.id}`}
        className="group grid gap-4 px-5 py-5 transition-colors hover:bg-raised/60 md:px-6 lg:grid-cols-[minmax(0,1fr)_180px_150px_150px_110px_120px] lg:items-center lg:gap-6"
      >
        <div className="min-w-0">
          <div className="text-sm leading-[22px] text-ink lg:line-clamp-2">{e.question}</div>
          <div className="mt-1 text-xs text-ink-3">
            {marketsLabel(v)}
            <span className="mx-1.5" aria-hidden="true">
              /
            </span>
            {categoryName(e.category)}
            <span className="mx-1.5" aria-hidden="true">
              /
            </span>
            {e.kind === "oracle" ? "Resolves from the Pyth price" : "Resolved by a named resolver"}
          </div>
        </div>

        <div className="min-w-0">
          {open ? (
            <>
              <div className="num mb-1.5 flex justify-between text-xs">
                <span className="text-ink">YES {odds(v.pAmm)}</span>
                <span className="text-ink-2">NO {odds(v.pAmm != null ? 1 - v.pAmm : null)}</span>
              </div>
              <OddsBar p={v.pAmm} thin />
            </>
          ) : (
            <span className="inline-flex items-center gap-2 text-sm text-ink">
              <span className={`h-2 w-2 rounded-full ${e.outcome === 0 ? "bg-yes" : "bg-no"}`} aria-hidden="true" />
              {resolvedLabel}
            </span>
          )}
        </div>

        {/* mobile: compact figures row */}
        <div className="num grid grid-cols-3 gap-3 text-xs lg:contents">
          <div className="min-w-0">
            <div className="text-ink-3 lg:hidden">Perps imply</div>
            {open ? (
              <div className="text-sm text-ink">
                {odds(m?.pPerp ?? null)} <span className="text-xs text-ink-3">{pp(v.gap)}</span>
              </div>
            ) : (
              <div className="text-sm text-ink-3">Closed</div>
            )}
          </div>
          <div className="min-w-0">
            <div className="text-ink-3 lg:hidden">Impact</div>
            <div className="text-sm text-ink">
              {m ? signedUsd(m.impact) : "—"} <span className="text-xs text-ink-3">{m ? signedPct(m.impactPct, 1) : ""}</span>
            </div>
          </div>
          <div className="min-w-0 lg:text-right">
            <div className="text-ink-3 lg:hidden">Volume</div>
            <div className="text-sm text-ink">{compactUsd(v.volume)}</div>
          </div>
        </div>

        <div className="num hidden text-right text-sm lg:block">
          {open ? <span className="text-ink">{shortCountdown(e.resolveTs - now)}</span> : <span className="text-ink-3">{e.status === "landed" ? "Landed" : "Landing"}</span>}
        </div>
        <div className="num -mt-1 text-xs text-ink-3 lg:hidden">
          {open ? `Resolves in ${shortCountdown(e.resolveTs - now)}` : e.status === "landed" ? "All positions landed" : "Positions landing now"}
        </div>
      </Link>
    </li>
  );
}
