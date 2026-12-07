"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { useData } from "@/components/data/DataProvider";
import { LiveFork } from "@/components/fork/LiveFork";
import { SpotChart } from "@/components/fork/SpotChart";
import { useForkSeries } from "@/components/fork/useForkSeries";
import { deriveAccount } from "@/lib/data/derive";
import type { World } from "@/lib/data/types";
import { useUserState } from "@/lib/tx/useTrader";
import { EventRail } from "./EventRail";
import { EventHeader } from "./EventHeader";
import { Seam } from "./Seam";
import { Ticket, type Side, type TicketTab } from "./Ticket";
import { Positions } from "./Positions";
import { Kbd, ButtonLink } from "@/components/ui/primitives";
import { odds } from "@/lib/format";
import { bestMarketIdx } from "@/lib/eventText";

export function Terminal({ eventId }: { eventId: number }) {
  const { views, snapshot, error } = useData();
  const search = useSearchParams();
  const router = useRouter();
  const view = views.find((v) => v.event.id === eventId) ?? null;
  const isReality = eventId === 0;
  const [marketIdx, setMarketIdx] = useState(() => Math.max(0, Number(search.get("m") ?? 0) || 0));
  const [world, setWorld] = useState<World>(0);
  const [side, setSide] = useState<Side>("long");
  const [tab, setTab] = useState<TicketTab>("trade");
  const [sheet, setSheet] = useState(false);
  const sizeRef = useRef<HTMLInputElement>(null);
  const { accounts } = useUserState();

  // ?m= picks a market; otherwise open on the market whose worlds disagree most
  const pickedFor = useRef<number | null>(null);
  useEffect(() => {
    const q = search.get("m");
    if (q !== null) {
      setMarketIdx(Number(q) || 0);
      pickedFor.current = eventId;
    } else if (view && pickedFor.current !== eventId) {
      setMarketIdx(bestMarketIdx(view));
      pickedFor.current = eventId;
    }
  }, [search, eventId, view]);

  // A resolved event can only be traded in its winning world.
  useEffect(() => {
    if (view && view.event.status !== "open" && view.event.outcome !== null) setWorld(view.event.outcome as World);
  }, [view?.event.status, view?.event.outcome, view]);

  const acct = accounts.find((a) => a.eventId === eventId) ?? null;
  const av = useMemo(() => (acct && view ? deriveAccount(acct, view) : null), [acct, view]);

  // Keyboard trading shortcuts.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
      const k = e.key.toLowerCase();
      if (!isReality && k === "y") setWorld(0);
      else if (!isReality && k === "n") setWorld(1);
      else if (k === "l") setSide("long");
      else if (k === "s") setSide("short");
      else if (k === "m") {
        e.preventDefault();
        setTab("trade");
        setTimeout(() => sizeRef.current?.focus(), 0);
      } else if (k === "[" || k === "]") {
        const ids = views.filter((v) => v.event.status === "open" && v.event.id !== 0).map((v) => v.event.id);
        const i = ids.indexOf(eventId);
        const next = ids[(i + (k === "]" ? 1 : -1) + ids.length) % ids.length];
        if (next !== undefined) router.push(`/trade/${next}`);
      } else return;
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isReality, views, eventId, router]);

  const missing = snapshot && !view;
  const mi = view ? Math.min(marketIdx, Math.max(0, view.markets.length - 1)) : 0;

  return (
    <div className="mx-auto w-full max-w-[1520px] xl:grid xl:grid-cols-[280px_minmax(0,1fr)]">
      <aside className="sticky top-14 hidden h-[calc(100dvh-56px)] border-r border-line xl:block">
        <EventRail activeId={eventId} activeMarket={marketIdx} />
      </aside>

      <div className="min-w-0 px-4 pt-5 pb-28 md:px-6 lg:pb-12">
        <div className="mb-4 flex items-center justify-between gap-3 xl:hidden">
          <button
            type="button"
            onClick={() => window.dispatchEvent(new Event("ifonly:palette"))}
            className="flex h-9 min-w-0 items-center gap-2 rounded-[10px] border border-line bg-surface px-3 text-sm text-ink-2 hover:text-ink"
          >
            <span className="truncate">All events and markets</span>
            <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
              <path d="M3 4.5l3 3 3-3" stroke="currentColor" strokeWidth="1.4" fill="none" strokeLinecap="round" />
            </svg>
          </button>
          <span className="hidden items-center gap-1.5 text-xs text-ink-3 md:flex">
            <Kbd>[</Kbd>
            <Kbd>]</Kbd> previous or next event
          </span>
        </div>

        {missing ? (
          <NotFoundEvent id={eventId} />
        ) : !view ? (
          <TerminalSkeleton error={error} />
        ) : (
          <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-6 2xl:grid-cols-[minmax(0,1fr)_360px]">
            <div className="flex min-w-0 flex-col gap-5">
              <EventHeader view={view} marketIdx={marketIdx} />

              <div className="rounded-[14px] border border-line bg-surface">
                <div className="aspect-[16/10] w-full p-1 sm:aspect-[16/8] md:p-2 lg:aspect-auto lg:h-[440px]">
                  {isReality ? (
                    <RealityChart marketIdx={marketIdx} />
                  ) : (
                    <LiveFork
                      view={view}
                      marketIdx={mi}
                      myPosition={
                        acct
                          ? {
                              yes: acct.pos[0]?.[mi] && acct.pos[0][mi].size !== 0 ? acct.pos[0][mi] : undefined,
                              no: acct.pos[1]?.[mi] && acct.pos[1][mi].size !== 0 ? acct.pos[1][mi] : undefined,
                            }
                          : undefined
                      }
                    />
                  )}
                </div>
              </div>

              {!isReality && (
                <Seam
                  view={view}
                  marketIdx={Math.min(marketIdx, view.markets.length - 1)}
                  world={world}
                  onWorld={(w) => {
                    setWorld(w);
                  }}
                  balances={acct ? acct.bal : null}
                />
              )}

              <Positions view={view} />
            </div>

            <aside className="hidden lg:block">
              <div className="sticky top-[76px]">
                <Ticket
                  view={view}
                  world={world}
                  onWorld={setWorld}
                  marketIdx={Math.min(marketIdx, view.markets.length - 1)}
                  onMarket={setMarketIdx}
                  side={side}
                  onSide={setSide}
                  tab={tab}
                  onTab={setTab}
                  acct={acct}
                  av={av}
                  sizeRef={sizeRef}
                />
              </div>
            </aside>
          </div>
        )}
      </div>

      {/* Mobile: sticky action bar and bottom-sheet ticket */}
      {view && (
        <>
          <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-bg px-4 pt-3 pb-[max(12px,env(safe-area-inset-bottom))] lg:hidden">
            {isReality ? (
              <div className="grid grid-cols-2 gap-2">
                {(["long", "short"] as Side[]).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => {
                      setSide(s);
                      setTab("trade");
                      setSheet(true);
                    }}
                    className={`h-12 rounded-[10px] text-sm font-medium text-white ${s === "long" ? "bg-up" : "bg-down"}`}
                  >
                    {s === "long" ? "Long" : "Short"} {view.markets[marketIdx]?.symbol}
                  </button>
                ))}
              </div>
            ) : view.event.status === "open" ? (
              <div className="grid grid-cols-2 gap-2">
                {([0, 1] as World[]).map((w) => (
                  <button
                    key={w}
                    type="button"
                    onClick={() => {
                      setWorld(w);
                      setSheet(true);
                    }}
                    className={`flex h-12 items-center justify-between rounded-[10px] px-4 text-sm font-medium ${w === 0 ? "bg-yes text-[color:var(--on-yes)]" : "bg-no text-[color:var(--on-no)]"}`}
                  >
                    <span>Trade if {w === 0 ? "YES" : "NO"}</span>
                    <span className="num opacity-80">{odds(w === 0 ? view.pAmm : view.pAmm != null ? 1 - view.pAmm : null)}</span>
                  </button>
                ))}
              </div>
            ) : (
              <button type="button" onClick={() => setSheet(true)} className="h-12 w-full rounded-[10px] bg-ink text-sm font-medium text-bg">
                Resolved {view.event.outcome === 0 ? "YES" : "NO"}. Land or withdraw
              </button>
            )}
          </div>
          {sheet && (
            <div className="fixed inset-0 z-[60] lg:hidden" role="dialog" aria-modal="true" aria-label="Trade ticket">
              <button type="button" aria-label="Close ticket" onClick={() => setSheet(false)} className="absolute inset-0 bg-[rgb(6_9_22/0.55)]" />
              <div className="sheet-enter absolute inset-x-0 bottom-0 max-h-[90dvh] overflow-y-auto rounded-t-[14px] bg-bg pb-[env(safe-area-inset-bottom)]">
                <div className="sticky top-0 z-10 flex justify-center bg-bg pt-2 pb-1">
                  <span className="h-1 w-10 rounded-full bg-line-2" aria-hidden="true" />
                </div>
                <div className="px-3 pb-3">
                  <Ticket
                    view={view}
                    world={world}
                    onWorld={setWorld}
                    marketIdx={Math.min(marketIdx, view.markets.length - 1)}
                    onMarket={setMarketIdx}
                    side={side}
                    onSide={setSide}
                    tab={tab}
                    onTab={setTab}
                    acct={acct}
                    av={av}
                  />
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function RealityChart({ marketIdx }: { marketIdx: number }) {
  const { views } = useData();
  const r = views.find((v) => v.event.id === 0);
  const m = r?.markets[marketIdx] ?? r?.markets[0];
  const series = useForkSeries(0, (m?.assetId ?? 0) as 0 | 1 | 2, 6 * 3600);
  if (!m || series.history.length < 2) return <div className="skeleton h-full w-full" />;
  return <SpotChart history={series.history} mark={m.worlds[0].mark} symbol={m.symbol} />;
}

function TerminalSkeleton({ error }: { error: string | null }) {
  return (
    <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-6" aria-busy="true">
      <div className="flex flex-col gap-5">
        <span className="skeleton block h-4 w-40" />
        <span className="skeleton block h-7 w-3/4" />
        <span className="skeleton block h-[440px] w-full rounded-[14px]" />
        <span className="skeleton block h-36 w-full rounded-[14px]" />
        {error && <p className="text-sm text-ink-2">{error}. Retrying every few seconds.</p>}
      </div>
      <span className="skeleton hidden h-[560px] rounded-[14px] lg:block" />
    </div>
  );
}

function NotFoundEvent({ id }: { id: number }) {
  return (
    <div className="flex flex-col items-start gap-4 py-16">
      <h1 className="text-xl font-semibold text-ink">There is no event {id}</h1>
      <p className="max-w-[520px] text-ink-2">It may not have been created yet. Pick an open event, or trade plain perps in Reality.</p>
      <div className="flex gap-3">
        <ButtonLink href="/events">See all events</ButtonLink>
        <ButtonLink href="/trade/0" variant="secondary">
          Open Reality
        </ButtonLink>
      </div>
    </div>
  );
}


