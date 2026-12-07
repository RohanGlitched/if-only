"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import type { EventView } from "@/lib/data/derive";
import type { World, WorldAccount } from "@/lib/data/types";
import { useData } from "@/components/data/DataProvider";
import { useTrader, useUserState } from "@/lib/tx/useTrader";
import { Button, EmptyState } from "@/components/ui/primitives";
import { mockActivity } from "@/lib/data/mock";
import { httpIndexer, type ActivityRow } from "@/lib/data/indexer";
import { qty, signedUsd, usd, shortAddr } from "@/lib/format";
import { explorerTx } from "@/components/ui/Toast";
import { HideBotsToggle, useBots, useHideBots, Who } from "@/components/data/Bots";
import { activityLabel } from "@/lib/eventText";
import type { ProgramEvent } from "@/lib/tx/events";
import { localTime, localZone, phaseOf, utcTimeFull } from "./common";
import { closeQuote, liquidationPrice } from "@/lib/data/trading";
import { emaSkewAt } from "@/lib/math/perp";
import { Term } from "@/components/ui/primitives";

/** "Realized P&L +$0.26, fee $0.15, net +$0.11" from the close's Traded event. */
export function closeSummary(evs: ProgramEvent[]): string | null {
  const t = evs.find((e) => e.name === "Traded");
  if (!t) return null;
  const pnl = Number(String(t.data.realizedPnl ?? 0)) / 1e6;
  const fee = Number(String(t.data.fee ?? 0)) / 1e6;
  return `Realized P&L ${signedUsd(pnl, 2)}, fee ${usd(fee, 2)}, net ${signedUsd(pnl - fee, 2)}.`;
}

type Tab = "yes" | "no" | "landed" | "activity";

/** One line on a voided position: it never happened, and the dollar behind it comes back in the winning world. */
function VOID_LINE(r: { symbol: string; size: number; world: World }, refund: { name: string; bal: number | null } | null): string {
  const lost = r.world === 0 ? "YES" : "NO";
  const back = refund ? (refund.bal !== null ? ` The dollars that backed it come back as your ${usd(refund.bal, 2)} ${refund.name}$, which land in Reality.` : ` The dollars that backed it came back as ${refund.name}$ and landed in Reality.`) : "";
  return `${lost} did not happen, so this ${r.size > 0 ? "long" : "short"} never existed: no P&L, no fee.${back}`;
}

interface Row {
  key: string;
  world: World;
  marketIdx: number;
  symbol: string;
  size: number;
  entry: number;
  mark: number;
  pnl: number;
  liq: number | null;
  /** what closing it now pays: P&L at the exit fill (price impact included) minus the taker fee */
  closeNet: number;
  exit: number;
  /** the world did not happen: the position never existed there */
  voided: boolean;
}

/** Close tolerance: about 30 bps of price movement on top of the quoted price impact of closing. */
export function closeSlippageBps(exit: number, mark: number): number {
  const impact = mark > 0 ? Math.abs(exit - mark) / mark : 0;
  return Math.max(10, Math.round(30 + impact * 10_000));
}

function rowsFor(acct: WorldAccount | null, view: EventView | null, w: World): Row[] {
  if (!acct || !view) return [];
  const reality = view.event.kind === "reality";
  const rows: Row[] = [];
  const live = acct.pos[w]
    .map((p, i) => ({ p, i, m: view.markets[i], mk: view.event.markets[i] }))
    .filter((x) => x.p && Math.abs(x.p.size) >= 1e-12 && x.m && x.mk);
  const voided = view.event.kind !== "reality" && view.event.status !== "open" && view.event.outcome !== w;
  // v4: liquidation values positions at the time-weighted skew
  const nowSec = view.event.resolveTs - view.secondsToResolve;
  const margin = live.map(({ p, i, m, mk }) => ({
    size: p.size,
    entry: p.entry,
    spot: m.spot,
    skewScale: mk.skewScale,
    skew: mk.worlds[w].skew,
    emaSkew: emaSkewAt(view.event.emaPrem?.[w]?.[i], view.event.emaTs, mk.worlds[w].skew, mk.skewScale, nowSec),
  }));
  live.forEach(({ p, i, m, mk }, j) => {
    const mark = m.worlds[w].mark;
    // program v2+ liquidates at the oracle price with the closing impact; hold the other markets fixed
    const liq = liquidationPrice(acct.bal[w], margin, j, reality ? 250 : 500);
    const cq = closeQuote(p.size, p.entry, m.spot, mk.worlds[w].skew, mk.skewScale);
    rows.push({
      key: `${w}-${i}`,
      world: w,
      marketIdx: i,
      symbol: m.symbol,
      size: p.size,
      entry: p.entry,
      mark,
      pnl: p.size * (mark - p.entry),
      liq,
      exit: cq.exit,
      closeNet: cq.net,
      voided,
    });
  });
  return rows;
}

export function Positions({ view }: { view: EventView }) {
  const { views, mode, now } = useData();
  const { accounts } = useUserState();
  const { run, busy, account } = useTrader();
  const ev = view.event;
  const isReality = ev.kind === "reality";
  const reality = views.find((v) => v.event.id === 0) ?? null;
  const acct = accounts.find((a) => a.eventId === ev.id) ?? null;
  const realityAcct = accounts.find((a) => a.eventId === 0) ?? null;
  const [tab, setTab] = useState<Tab>(isReality ? "landed" : "yes");

  const yes = useMemo(() => (isReality ? [] : rowsFor(acct, view, 0)), [acct, view, isReality]);
  const no = useMemo(() => (isReality ? [] : rowsFor(acct, view, 1)), [acct, view, isReality]);
  const landed = useMemo(() => rowsFor(realityAcct, reality, 0), [realityAcct, reality]);

  // Positions that just landed drop into the Reality table.
  const prevLanded = useRef<string[]>([]);
  const [fresh, setFresh] = useState<string[]>([]);
  useEffect(() => {
    const keys = landed.map((r) => `${r.key}:${r.size.toFixed(6)}`);
    const added = keys.filter((k) => !prevLanded.current.includes(k));
    if (prevLanded.current.length || added.length) {
      if (prevLanded.current.length && added.length) {
        setFresh(added.map((k) => k.split(":")[0]));
        setTab("landed");
        setTimeout(() => setFresh([]), 1400);
      }
    }
    prevLanded.current = keys;
  }, [landed]);

  const tabs: { id: Tab; label: string; n?: number }[] = isReality
    ? [
        { id: "landed", label: "Positions", n: landed.length },
        { id: "activity", label: "Activity" },
      ]
    : [
        { id: "yes", label: "YES world", n: yes.length },
        { id: "no", label: "NO world", n: no.length },
        { id: "landed", label: "Landed", n: landed.length },
        { id: "activity", label: "Activity" },
      ];

  // On touch screens a close takes two taps: the first shows what it pays, the second sends it.
  const [armed, setArmed] = useState<string | null>(null);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(null), 5000);
    return () => clearTimeout(t);
  }, [armed]);
  const coarse = typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches;
  const tapClose = (r: Row, evId: number) => {
    if (coarse && armed !== r.key) {
      setArmed(r.key);
      return;
    }
    setArmed(null);
    close(r, evId);
  };
  const close = (r: Row, evId: number) =>
    run(
      { kind: "trade", eventId: evId, world: r.world, marketIdx: r.marketIdx, size: -r.size, maxSlippageBps: closeSlippageBps(r.exit, r.mark) },
      { pending: `Closing ${r.symbol} ${r.size > 0 ? "long" : "short"}…`, done: `Closed ${r.symbol} ${r.size > 0 ? "long" : "short"}`, describe: closeSummary },
    );
  const canClose = tab === "landed" || phaseOf(ev, now) === "open";

  const rows = tab === "yes" ? yes : tab === "no" ? no : tab === "landed" ? landed : [];
  // what comes back for a voided position: the winning world's dollars, which land in Reality
  const winW = (ev.outcome ?? 0) as World;
  const voidedRefund = acct && !isReality && ev.status !== "open" ? { name: winW === 0 ? "YES" : "NO", bal: acct.landed ? null : acct.bal[winW] } : null;
  const rowEvent = tab === "landed" ? 0 : ev.id;

  return (
    <section
      aria-label="Your positions"
      data-world={tab === "yes" ? 0 : tab === "no" ? 1 : undefined}
      className="relative overflow-hidden rounded-[12px] border border-line bg-[color:color-mix(in_srgb,var(--surface)_55%,transparent)] backdrop-blur-sm"
    >
      {(tab === "yes" || tab === "no") && (
        <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-24" style={{ background: `radial-gradient(60% 100% at ${tab === "yes" ? "0%" : "100%"} 0%, var(--world-glow), transparent 70%)` }} />
      )}
      <div role="tablist" aria-label="Positions" className="scroll-quiet relative flex gap-1 overflow-x-auto border-b border-line px-3 pt-2">
        {tabs.map((t) => {
          const on = tab === t.id;
          const col = t.id === "yes" ? "bg-yes" : t.id === "no" ? "bg-no" : "bg-ink";
          return (
            <button
              key={t.id}
              role="tab"
              aria-selected={on}
              onClick={() => setTab(t.id)}
              className={`relative flex h-10 shrink-0 items-center gap-2 px-3 text-sm transition-colors ${on ? "text-ink" : "text-ink-2 hover:text-ink"}`}
            >
              {(t.id === "yes" || t.id === "no") && <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${col}`} />}
              {t.label}
              {t.n ? <span className="num rounded-full bg-raised px-1.5 text-xs text-ink-2">{t.n}</span> : null}
              {on && <span aria-hidden="true" className={`absolute inset-x-2 -bottom-px h-[2px] rounded-full ${col}`} />}
            </button>
          );
        })}
      </div>

      {tab === "activity" ? (
        <Activity eventId={ev.id} mode={mode} symbols={view.markets.map((m) => m.symbol)} />
      ) : !account.address ? (
        <EmptyState
          title="Connect to see your positions"
          body="The practice wallet takes one click and comes with practice USDC."
          action={
            <Button size="sm" variant="secondary" onClick={() => window.dispatchEvent(new Event("ifonly:open-wallet"))}>
              Connect
            </Button>
          }
        />
      ) : rows.length === 0 ? (
        <EmptyState
          title={tab === "landed" ? (isReality ? "No open positions" : "Nothing has landed yet") : `No positions in the ${tab === "yes" ? "YES" : "NO"} world`}
          body={
            tab === "landed"
              ? isReality
                ? "Deposit margin and open a long or short from the ticket."
                : "When an event resolves, your positions in the world that happened land here at their entry prices."
              : `Pick the ${tab === "yes" ? "YES" : "NO"} world in the ticket, choose long or short, and open a position.`
          }
        />
      ) : (
        <>
        <ul className="num divide-y divide-[color:var(--line)] sm:hidden">
          {rows.map((r) => (
            <li key={r.key} className={`px-4 py-3 ${fresh.includes(r.key) ? "land-in" : ""}`}>
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-sm text-ink">
                  <span className={r.size > 0 ? "text-up" : "text-down"}>{r.size > 0 ? "Long" : "Short"}</span> {qty(Math.abs(r.size), 4)} {r.symbol}
                  {tab !== "landed" && <span className="ml-1.5 text-xs text-ink-3">{r.world === 0 ? "if YES" : "if NO"}</span>}
                </span>
                {r.voided ? (
                  <span className="text-right">
                    <span className="block text-sm font-medium text-ink-2">Void (refunded)</span>
                    <span className="block text-xs text-ink-3">this world did not happen</span>
                  </span>
                ) : (
                  <span className="text-right">
                    <span className={`block text-sm font-medium ${r.closeNet >= 0 ? "text-up" : "text-down"}`}>{signedUsd(r.closeNet, 2)}</span>
                    <span className="block text-xs text-ink-3">if you close now</span>
                  </span>
                )}
              </div>
              {r.voided ? (
                <p className="mt-1.5 text-xs leading-[18px] text-ink-3">{VOID_LINE(r, voidedRefund)}</p>
              ) : (
              <div className="mt-1.5 grid grid-cols-4 gap-2 text-xs">
                <span className="min-w-0">
                  <span className="block text-ink-3">Mark P&amp;L</span>
                  <span className={`block truncate ${r.pnl >= 0 ? "text-up" : "text-down"}`}>{signedUsd(r.pnl, 2)}</span>
                </span>
                <span className="min-w-0">
                  <span className="block text-ink-3">Entry</span>
                  <span className="block truncate text-ink">{usd(r.entry)}</span>
                </span>
                <span className="min-w-0">
                  <span className="block text-ink-3">Mark</span>
                  <span className="block truncate text-ink">{usd(r.mark)}</span>
                </span>
                <span className="min-w-0">
                  <span className="block text-ink-3">Liq. price</span>
                  <span className="block truncate text-ink-2">{r.liq ? usd(r.liq) : "—"}</span>
                </span>
              </div>
              )}
              {canClose && !r.voided && (
                <button
                  type="button"
                  disabled={busy === "trade"}
                  onClick={() => tapClose(r, rowEvent)}
                  className={`mt-2.5 h-10 w-full rounded-[10px] border text-sm transition-colors disabled:opacity-50 ${
                    armed === r.key ? "border-ink bg-ink text-bg" : "border-line text-ink hover:border-line-2"
                  }`}
                >
                  {armed === r.key ? `Close for ${signedUsd(r.closeNet, 2)} net? Tap again` : `Close ${r.size > 0 ? "long" : "short"}`}
                </button>
              )}
            </li>
          ))}
        </ul>
        <div className="overflow-x-auto max-sm:hidden">
          <table className="w-full min-w-[720px] text-sm">
            <thead>
              <tr className="text-left text-xs text-ink-2">
                <th className="px-4 py-2.5 font-normal">Market</th>
                <th className="px-4 py-2.5 font-normal">Side</th>
                <th className="px-4 py-2.5 text-right font-normal">Size</th>
                <th className="px-4 py-2.5 text-right font-normal">Entry</th>
                <th className="px-4 py-2.5 text-right font-normal">Mark</th>
                <th className="px-4 py-2.5 text-right font-normal">
                  <Term tip="Profit or loss at this world's mark price, before the price impact and fee of closing.">Mark P&amp;L</Term>
                </th>
                <th className="px-4 py-2.5 text-right font-normal">
                  <Term tip="What closing the whole position now pays: P&L at the price you would close at (its price impact included) minus the 0.06% fee. This is what the close toast will show.">If you close now</Term>
                </th>
                <th className="px-4 py-2.5 text-right font-normal">Liq. price</th>
                <th className="px-4 py-2.5" />
              </tr>
            </thead>
            <tbody className="num">
              {rows.map((r) => (
                <tr key={r.key} className={`border-t border-line ${fresh.includes(r.key) ? "land-in" : ""}`}>
                  <td className="px-4 py-3 text-ink">
                    {r.symbol}
                    {tab !== "landed" && <span className="ml-1.5 text-xs text-ink-3">{r.world === 0 ? "if YES" : "if NO"}</span>}
                  </td>
                  <td className={`px-4 py-3 ${r.size > 0 ? "text-up" : "text-down"}`}>{r.size > 0 ? "Long" : "Short"}</td>
                  <td className="px-4 py-3 text-right text-ink">{qty(Math.abs(r.size), 4)}</td>
                  <td className="px-4 py-3 text-right text-ink">{usd(r.entry)}</td>
                  <td className="px-4 py-3 text-right text-ink">{usd(r.mark)}</td>
                  {r.voided ? (
                    <>
                      <td className="px-4 py-3 text-right text-ink-3">—</td>
                      <td className="px-4 py-3 text-right font-medium text-ink-2" title={VOID_LINE(r, voidedRefund)}>
                        Void (refunded)
                      </td>
                      <td className="px-4 py-3 text-right text-ink-3">—</td>
                    </>
                  ) : (
                    <>
                      <td className={`px-4 py-3 text-right ${r.pnl >= 0 ? "text-up" : "text-down"}`}>{signedUsd(r.pnl, 2)}</td>
                      <td className={`px-4 py-3 text-right font-medium ${r.closeNet >= 0 ? "text-up" : "text-down"}`} title={`Closes at about ${usd(r.exit)}`}>
                        {signedUsd(r.closeNet, 2)}
                      </td>
                      <td className="px-4 py-3 text-right text-ink-2">{r.liq ? usd(r.liq) : "—"}</td>
                    </>
                  )}
                  <td className="px-4 py-3 text-right">
                    {canClose && !r.voided && (
                      <button
                        type="button"
                        disabled={busy === "trade"}
                        onClick={() => tapClose(r, rowEvent)}
                        className={`rounded-[8px] border px-2.5 py-1 text-xs whitespace-nowrap transition-colors disabled:opacity-50 ${
                          armed === r.key ? "border-ink bg-ink text-bg" : "border-line text-ink-2 hover:border-line-2 hover:text-ink"
                        }`}
                      >
                        {armed === r.key ? "Tap again to close" : "Close"}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        </>
      )}
      {tab === "landed" && !isReality && landed.length > 0 && (
        <div className="border-t border-line px-4 py-2.5 text-xs text-ink-3">
          Landed positions trade in Reality. <Link href="/trade/0" className="link">Open Reality</Link>
        </div>
      )}
    </section>
  );
}

function Activity({ eventId, mode, symbols }: { eventId: number; mode: "mock" | "chain"; symbols: string[] }) {
  const { now } = useData();
  const { account } = useTrader();
  const owner = account.address;
  const bots = useBots();
  const [hide, setHide] = useHideBots();
  const [rows, setRows] = useState<ActivityRow[] | null>(null);
  const minute = Math.floor(now / 15);
  useEffect(() => {
    let stop = false;
    // fetch more than we show, so hiding bots still leaves a full list
    const load =
      mode === "mock"
        ? Promise.resolve(mockActivity({ eventId, limit: 12 }))
        : Promise.all([
            httpIndexer.activity({ eventId, limit: 60 }).catch(() => [] as ActivityRow[]),
            // the wallet's own recent transactions from RPC, for anything the indexer has not caught up on
            owner ? import("@/lib/tx/events").then(({ walletActivity }) => walletActivity(owner, { eventId, limit: 20 })).catch(() => [] as ActivityRow[]) : Promise.resolve([] as ActivityRow[]),
          ]).then(([idx, mine]) => mergeRows(idx, mine));
    load.then((r) => !stop && setRows(r)).catch(() => !stop && setRows([]));
    return () => {
      stop = true;
    };
  }, [eventId, mode, minute, owner]);
  const [mine, setMine] = useState(false);
  const shown = useMemo(
    () => (rows ?? []).filter((r) => (!hide || !bots.has(r.owner)) && (!mine || r.owner === owner)).slice(0, 12),
    [rows, hide, bots, mine, owner],
  );
  const botCount = useMemo(() => (rows ?? []).filter((r) => bots.has(r.owner)).length, [rows, bots]);
  const bar = (
    <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-2">
      <span className="text-xs text-ink-3 max-sm:hidden">
        {bots.size ? "Bots run by If Only are tagged. " : "Newest first. "}Times are {localZone()}.
      </span>
      <span className="flex items-center gap-2">
        {owner && (
          <button
            type="button"
            aria-pressed={mine}
            onClick={() => setMine((m) => !m)}
            className={`h-7 rounded-full border px-3 text-xs font-medium transition-colors ${mine ? "border-line-2 bg-raised text-ink" : "border-line text-ink-2 hover:text-ink"}`}
          >
            Only mine
          </button>
        )}
        {bots.size > 0 && <HideBotsToggle hide={hide} onChange={setHide} />}
      </span>
    </div>
  );
  if (!rows)
    return (
      <div className="flex flex-col gap-3 p-4">
        {[0, 1, 2, 3].map((i) => (
          <span key={i} className="skeleton block h-5 w-full" />
        ))}
      </div>
    );
  if (!rows.length) return <EmptyState title="No trades yet" body="Trades in this event appear here as they settle on devnet." />;
  return (
    <div>
      {bar}
      {!shown.length && mine ? (
        <EmptyState title="No trades from you here yet" body="Your splits, swaps and trades in this event show up here as soon as they confirm." />
      ) : !shown.length ? (
        <EmptyState
          title="Only bots have traded here so far"
          body={`${botCount} recent ${botCount === 1 ? "trade comes" : "trades come"} from bots. Turn off Hide bots to see them.`}
        />
      ) : (
        <ul className="num divide-y divide-[color:var(--line)] text-sm">
          {shown.map((r) => {
            const dotWorld = r.kind === "swap" && r.world !== null ? (r.world === 0 ? 1 : 0) : r.world;
            return (
              <li key={r.sig + r.t + r.kind} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-4 py-2.5 sm:grid-cols-[52px_minmax(0,1fr)_minmax(0,150px)_auto_auto]">
                <time dateTime={new Date(r.t * 1000).toISOString()} title={utcTimeFull(r.t)} className="text-xs text-ink-3 max-sm:hidden">
                  {localTime(r.t, now - r.t > 20 * 3600).replace(/ GMT.*$| [A-Z]{2,5}$/, "")}
                </time>
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="flex min-w-0 items-center gap-2 text-ink">
                    {dotWorld !== null && <span aria-hidden="true" className={`h-1.5 w-1.5 shrink-0 rounded-full ${dotWorld === 0 ? "bg-yes" : "bg-no"}`} />}
                    <span className="truncate">{activityLabel(r, eventId !== 0, r.marketIdx !== null ? symbols[r.marketIdx] : undefined)}</span>
                    {r.kind === "trade" && r.pnl !== null && (
                      <span className={`shrink-0 text-xs ${r.pnl - r.fee >= 0 ? "text-up" : "text-down"}`}>{signedUsd(r.pnl - r.fee, 2)} net</span>
                    )}
                  </span>
                  <Who address={r.owner} bots={bots} className="text-xs sm:hidden" />
                </span>
                <Who address={r.owner} bots={bots} link={mode === "chain"} className="text-sm max-sm:hidden" />
                <span className="text-right text-ink">{usd(r.notional, 0)}</span>
                {mode === "chain" ? (
                  <a href={explorerTx(r.sig)} target="_blank" rel="noreferrer" className="font-mono text-xs text-ink-3 hover:text-ink max-sm:hidden" aria-label="View the transaction">
                    {shortAddr(r.sig, 4)}
                  </a>
                ) : (
                  <span className="max-sm:hidden" />
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** Indexer rows plus the wallet's own rows the indexer does not have yet, newest first. */
export function mergeRows(idx: ActivityRow[], mine: ActivityRow[]): ActivityRow[] {
  const seen = new Set(idx.map((r) => `${r.sig}:${r.kind}:${r.world}:${r.marketIdx}`));
  const extra = mine.filter((r) => !seen.has(`${r.sig}:${r.kind}:${r.world}:${r.marketIdx}`) && !idx.some((x) => x.sig === r.sig));
  return [...idx, ...extra].sort((a, b) => b.t - a.t);
}
