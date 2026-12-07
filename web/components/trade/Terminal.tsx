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
import { WorldStrip } from "./WorldStrip";
import { Ticket, type Side, type TicketTab } from "./Ticket";
import { Positions } from "./Positions";
import { Kbd, ButtonLink } from "@/components/ui/primitives";
import { explorerAddr } from "@/components/ui/Toast";
import { countdown, odds, shortAddr } from "@/lib/format";
import { phaseOf, useLeadOdds } from "./common";
import { useTicketPreview } from "./ticketPreview";
import { elapsed, useResolving } from "./Resolving";
import { bestMarketIdx } from "@/lib/eventText";

/**
 * The terminal. The whole screen takes the ambient light of the world you are in; switching worlds re-tints it in
 * about 300 ms. Top: the event bar. Centre: the fork chart with the If-Only Lens. Below: the two worlds split at the
 * seam. Right: the ticket. Bottom: positions per world.
 */
export function Terminal({ eventId }: { eventId: number }) {
  const { views, snapshot, error, now } = useData();
  const search = useSearchParams();
  const router = useRouter();
  const view = views.find((v) => v.event.id === eventId) ?? null;
  const isReality = eventId === 0;
  const [marketIdx, setMarketIdx] = useState(() => Math.max(0, Number(search.get("m") ?? 0) || 0));
  const [world, setWorld] = useState<World>(() => (search.get("w") === "1" ? 1 : 0));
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

  // ?w= picks a world (the landing's "Trade the NO world" deep link)
  useEffect(() => {
    const w = search.get("w");
    if (w === "0" || w === "1") setWorld(Number(w) as World);
  }, [search]);

  // A resolved event can only be traded in its winning world.
  useEffect(() => {
    if (view && view.event.status !== "open" && view.event.outcome !== null) setWorld(view.event.outcome as World);
  }, [view?.event.status, view?.event.outcome, view]);

  const acct = accounts.find((a) => a.eventId === eventId) ?? null;
  const imBps = isReality ? 500 : (snapshot?.config.imBps ?? 1000);
  const mmBps = isReality ? 250 : (snapshot?.config.mmBps ?? 500);
  const emaSecs = snapshot?.config.liqEmaSecs;
  const av = useMemo(() => (acct && view ? deriveAccount(acct, view, imBps, mmBps, emaSecs) : null), [acct, view, imBps, mmBps, emaSecs]);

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

  const phase = view ? phaseOf(view.event, now) : "open";
  const lead = useLeadOdds(view);
  const ticketPreview = useTicketPreview(eventId);
  const resolving = useResolving(view?.event);
  const ticketProps = view
    ? {
        view,
        world,
        onWorld: setWorld,
        marketIdx: Math.min(marketIdx, view.markets.length - 1),
        onMarket: setMarketIdx,
        side,
        onSide: setSide,
        tab,
        onTab: setTab,
        acct,
        av,
      }
    : null;

  // ambient light: the selected world is lit, the other dim; Reality is neutral
  const aYes = isReality ? 0.18 : world === 0 ? 1 : 0.12;
  const aNo = isReality ? 0.18 : world === 1 ? 1 : 0.12;

  return (
    <div data-world={isReality ? undefined : world} className="relative isolate flex flex-1 flex-col">
      <div aria-hidden="true" className="ambient" style={{ ["--a-yes" as string]: aYes, ["--a-no" as string]: aNo }} />
      <div className="relative z-[1] mx-auto w-full max-w-[1680px] lg:h-[calc(100dvh-56px)] lg:overflow-hidden min-[1600px]:grid min-[1600px]:grid-cols-[264px_minmax(0,1fr)]">
        <aside className="hidden h-full min-h-0 border-r border-line min-[1600px]:block">
          <EventRail activeId={eventId} activeMarket={marketIdx} />
        </aside>

        <div className="flex min-w-0 flex-col lg:h-full lg:min-h-0">
          <div className="min-h-0 flex-1 lg:grid lg:grid-cols-[minmax(0,1fr)_352px] 2xl:grid-cols-[minmax(0,1fr)_376px]">
            <div className="scroll-quiet relative min-w-0 px-4 pt-4 pb-28 md:px-6 lg:h-full lg:overflow-y-auto lg:pb-10">
              <div className="mb-3 flex items-center justify-between gap-3 min-[1600px]:hidden lg:absolute lg:top-4 lg:right-6 lg:z-10 lg:mb-0">
                <button
                  type="button"
                  onClick={() => window.dispatchEvent(new Event("ifonly:palette"))}
                  className="flex h-8 min-w-0 items-center gap-2 rounded-full border border-line bg-surface/70 px-3 text-[13px] text-ink-2 hover:border-line-2 hover:text-ink"
                >
                  <span className="truncate">All events and markets</span>
                  <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
                    <path d="M3 4.5l3 3 3-3" stroke="currentColor" strokeWidth="1.4" fill="none" strokeLinecap="round" />
                  </svg>
                </button>
                <span className="hidden items-center gap-1.5 text-xs text-ink-3 md:flex lg:hidden">
                  <Kbd>[</Kbd>
                  <Kbd>]</Kbd> previous or next event
                </span>
              </div>

              {missing ? (
                <NotFoundEvent id={eventId} />
              ) : !view ? (
                <TerminalSkeleton error={error} />
              ) : (
                <div className="flex min-w-0 flex-col gap-5">
                  {/* the fold: header, chart and the two-worlds strip share the column's height on desktop; the chart gives
                      up height (down to 240px) so the strip is not cut by the status line on a 900px-tall screen */}
                  <div className="flex min-w-0 flex-col gap-5 lg:max-h-[calc(100dvh-112px)]">
                  <div className="shrink-0 lg:pr-[208px] min-[1600px]:pr-0">
                    <EventHeader view={view} marketIdx={marketIdx} />
                  </div>

                  <div className="relative -mx-4 border-y border-line bg-[color:color-mix(in_srgb,var(--surface)_28%,transparent)] md:mx-0 md:rounded-[12px] md:border lg:flex lg:min-h-[240px] lg:shrink lg:flex-col">
                    {!isReality && view.markets.length > 1 && (
                      <div role="tablist" aria-label="Market" className="absolute top-2.5 left-1/2 z-10 flex -translate-x-1/2 gap-1 rounded-full border border-line bg-bg/80 p-0.5 backdrop-blur max-sm:hidden">
                        {view.markets.map((m, i) => (
                          <button
                            key={m.symbol}
                            role="tab"
                            type="button"
                            aria-selected={i === mi}
                            onClick={() => setMarketIdx(i)}
                            className={`h-6 rounded-full px-2.5 text-xs font-medium transition-colors ${i === mi ? "bg-raised text-ink" : "text-ink-2 hover:text-ink"}`}
                          >
                            {m.symbol}
                          </button>
                        ))}
                      </div>
                    )}
                    <div className="aspect-[16/11] w-full p-1 sm:aspect-[16/8] md:p-2 lg:aspect-auto lg:h-[clamp(300px,42dvh,480px)] lg:min-h-0 lg:shrink">
                      {isReality ? (
                        <RealityChart marketIdx={marketIdx} />
                      ) : (
                        <LiveFork
                          view={view}
                          marketIdx={mi}
                          variant="terminal"
                          world={world}
                          lens={phase === "open"}
                          onLensSwitch={(w) => setWorld(w)}
                          odds={lead?.lead ?? null}
                          whatIf={{ balances: acct ? acct.bal : undefined, ticket: ticketPreview && ticketPreview.marketIdx === mi ? ticketPreview : null }}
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
                    <div className="shrink-0">
                      <WorldStrip view={view} marketIdx={Math.min(marketIdx, view.markets.length - 1)} world={world} onWorld={(w) => setWorld(w)} balances={acct ? acct.bal : null} />
                    </div>
                  )}
                  </div>

                  <Positions view={view} />
                  <StatusLine className="flex flex-wrap pt-1 lg:hidden" lens={!isReality && phase === "open"} />
                </div>
              )}
            </div>

            <aside className="scroll-quiet hidden min-h-0 border-l border-line px-4 pt-4 pb-6 lg:block lg:h-full lg:overflow-y-auto 2xl:px-5">
              {ticketProps ? <Ticket {...ticketProps} sizeRef={sizeRef} /> : <span className="skeleton block h-[560px] rounded-[12px]" />}
            </aside>
          </div>
          <StatusLine className="hidden h-8 shrink-0 border-t border-line px-4 lg:flex md:px-6" lens={!isReality && phase === "open"} />
        </div>
      </div>

      {/* Mobile: sticky action bar and bottom-sheet ticket */}
      {view && ticketProps && (
        <>
          <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-[var(--glass)] px-4 pt-3 pb-[max(12px,env(safe-area-inset-bottom))] backdrop-blur-xl lg:hidden">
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
                    className={`h-12 rounded-[10px] text-sm font-semibold text-[color:var(--on-yes)] ${s === "long" ? "bg-up" : "bg-down"}`}
                  >
                    {s === "long" ? "Long" : "Short"} {view.markets[marketIdx]?.symbol}
                  </button>
                ))}
              </div>
            ) : phase === "open" ? (
              <div className="grid grid-cols-2 gap-2">
                {([0, 1] as World[]).map((w) => (
                  <button
                    key={w}
                    type="button"
                    onClick={() => {
                      setWorld(w);
                      setSheet(true);
                    }}
                    className={`flex h-12 items-center justify-between rounded-[10px] px-4 text-sm font-semibold ${w === 0 ? "bg-yes text-[color:var(--on-yes)]" : "bg-no text-[color:var(--on-no)]"}`}
                  >
                    <span>Trade if {w === 0 ? "YES" : "NO"}</span>
                    <span className="num opacity-80">{odds(w === 0 ? lead?.lead : lead?.lead != null ? 1 - lead.lead : null)}</span>
                  </button>
                ))}
              </div>
            ) : phase === "closed" ? (
              <button type="button" onClick={() => setSheet(true)} className="num h-12 w-full rounded-[10px] border border-line bg-surface text-sm font-medium text-ink-2">
                {resolving ? `Resolving · ${elapsed(resolving.since)} · waiting for the Pyth price` : `Trading closed. Resolves in ${countdown(view.event.resolveTs - now)}`}
              </button>
            ) : (
              <button type="button" onClick={() => setSheet(true)} className="h-12 w-full rounded-[10px] bg-ink text-sm font-semibold text-bg">
                {view.event.outcome === 0 ? "YES" : "NO"} happened. See your result
              </button>
            )}
          </div>
          {sheet && <MobileSheet onClose={() => setSheet(false)}>{<Ticket {...ticketProps} />}</MobileSheet>}
        </>
      )}
    </div>
  );
}

function MobileSheet({ onClose, children }: { onClose: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-[60] lg:hidden" role="dialog" aria-modal="true" aria-label="Trade ticket">
      <button type="button" aria-label="Close ticket" onClick={onClose} className="absolute inset-0 bg-[rgb(4_6_16/0.6)] backdrop-blur-[2px]" />
      <div className="sheet-enter absolute inset-x-0 bottom-0 max-h-[88dvh] overflow-y-auto rounded-t-[16px] border-t border-line bg-bg pb-[env(safe-area-inset-bottom)]">
        <div className="sticky top-0 z-10 flex items-center justify-between bg-bg px-4 pt-2 pb-1">
          <span className="w-8" />
          <span className="h-1 w-10 rounded-full bg-line-2" aria-hidden="true" />
          <button type="button" onClick={onClose} aria-label="Close ticket" className="-mr-1 rounded-md p-1 text-ink-3 hover:text-ink">
            <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
              <path d="M3.5 3.5l7 7M10.5 3.5l-7 7" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
            </svg>
          </button>
        </div>
        <div className="px-3 pb-3">{children}</div>
      </div>
    </div>
  );
}

/** The terminal's own footer: a quiet status line with the facts a trader may want to check. */
function StatusLine({ className = "", lens = true }: { className?: string; lens?: boolean }) {
  const { snapshot, mode, now } = useData();
  const programId = process.env.NEXT_PUBLIC_IFONLY_PROGRAM_ID || (mode === "chain" ? snapshot?.programId : undefined);
  const sha = process.env.NEXT_PUBLIC_BUILD_SHA;
  const fresh = snapshot ? now - snapshot.now < 30 : false;
  return (
    <div className={`num items-center gap-x-4 gap-y-1 text-xs text-ink-3 ${className}`}>
      <span className="inline-flex items-center gap-1.5">
        <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${fresh ? "bg-up shadow-[0_0_6px_var(--up)]" : "bg-ink-3"}`} />
        {mode === "chain" ? "Solana devnet, practice dollars" : "Preview data"}
      </span>
      {programId && (
        <a href={explorerAddr(programId)} target="_blank" rel="noreferrer" className="hover:text-ink-2">
          Program <span className="font-mono">{shortAddr(programId, 4)}</span>
        </a>
      )}
      <span>Prices from Pyth</span>
      <span className="max-sm:hidden">Fees paid by our relayer</span>
      {lens && <span className="max-md:hidden">Hover the future to see the other world. Shift locks the lens</span>}
      {sha && <span className="font-mono max-sm:hidden">Build {sha.slice(0, 7)}</span>}
      <span className="ml-auto flex items-center gap-4 max-lg:ml-0">
        <Link href="/docs#risks" className="hover:text-ink-2">
          Risks
        </Link>
        <Link href="/" className="hover:text-ink-2">
          Home
        </Link>
      </span>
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
    <div className="flex flex-col gap-5" aria-busy="true">
      <span className="skeleton block h-4 w-40" />
      <span className="skeleton block h-7 w-3/4" />
      <span className="skeleton block h-[440px] w-full rounded-[12px]" />
      <span className="skeleton block h-36 w-full rounded-[12px]" />
      {error && <p className="text-sm text-ink-2">{error}. Retrying every few seconds.</p>}
    </div>
  );
}

function NotFoundEvent({ id }: { id: number }) {
  return (
    <div className="flex flex-col items-start gap-4 py-16">
      <h1 className="display text-2xl text-ink">There is no event {id}</h1>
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
