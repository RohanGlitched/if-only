"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import type { EventView } from "@/lib/data/derive";
import { deriveAccount } from "@/lib/data/derive";
import type { World, WorldAccount } from "@/lib/data/types";
import { useData } from "@/components/data/DataProvider";
import { useTrader, useUserState } from "@/lib/tx/useTrader";
import { Button, EmptyState } from "@/components/ui/primitives";
import { mockActivity } from "@/lib/data/mock";
import { httpIndexer, type ActivityRow } from "@/lib/data/indexer";
import { ago, qty, signedUsd, usd, shortAddr } from "@/lib/format";
import { explorerTx } from "@/components/ui/Toast";
import { HideBotsToggle, useBots, useHideBots, Who } from "@/components/data/Bots";
import { activityLabel } from "@/lib/eventText";

type Tab = "yes" | "no" | "landed" | "activity";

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
}

function rowsFor(acct: WorldAccount | null, view: EventView | null, w: World, mmBps = 500): Row[] {
  if (!acct || !view) return [];
  const av = deriveAccount(acct, view);
  const rows: Row[] = [];
  acct.pos[w].forEach((p, i) => {
    if (!p || Math.abs(p.size) < 1e-12) return;
    const m = view.markets[i];
    if (!m) return;
    const mark = m.worlds[w].mark;
    // single-position estimate of the liquidation price using the world's equity
    const other = av.equity[w] - p.size * (mark - p.entry);
    const mm = mmBps / 10_000;
    let liq: number | null = null;
    if (p.size > 0) liq = (p.size * p.entry - other) / (p.size * (1 - mm));
    else liq = (other - p.size * p.entry) / (-p.size * (1 + mm));
    rows.push({ key: `${w}-${i}`, world: w, marketIdx: i, symbol: m.symbol, size: p.size, entry: p.entry, mark, pnl: p.size * (mark - p.entry), liq: liq && liq > 0 ? liq : null });
  });
  return rows;
}

export function Positions({ view }: { view: EventView }) {
  const { views, mode } = useData();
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

  const close = (r: Row, evId: number) =>
    run(
      { kind: "trade", eventId: evId, world: r.world, marketIdx: r.marketIdx, size: -r.size, maxSlippageBps: 100 },
      { pending: `Closing ${r.symbol} ${r.size > 0 ? "long" : "short"}…`, done: `Closed ${r.symbol} ${r.size > 0 ? "long" : "short"}` },
    );

  const rows = tab === "yes" ? yes : tab === "no" ? no : tab === "landed" ? landed : [];
  const rowEvent = tab === "landed" ? 0 : ev.id;

  return (
    <section aria-label="Your positions" className="rounded-[14px] border border-line bg-surface">
      <div role="tablist" aria-label="Positions" className="scroll-quiet flex gap-1 overflow-x-auto border-b border-line px-3 pt-2">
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
        <Activity eventId={ev.id} mode={mode} />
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
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr className="text-left text-xs text-ink-2">
                <th className="px-4 py-2.5 font-normal">Market</th>
                <th className="px-4 py-2.5 font-normal">Side</th>
                <th className="px-4 py-2.5 text-right font-normal">Size</th>
                <th className="px-4 py-2.5 text-right font-normal">Entry</th>
                <th className="px-4 py-2.5 text-right font-normal">Mark</th>
                <th className="px-4 py-2.5 text-right font-normal">P&amp;L</th>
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
                  <td className={`px-4 py-3 text-right ${r.pnl >= 0 ? "text-up" : "text-down"}`}>{signedUsd(r.pnl, 2)}</td>
                  <td className="px-4 py-3 text-right text-ink-2">{r.liq ? usd(r.liq) : "—"}</td>
                  <td className="px-4 py-3 text-right">
                    {(tab === "landed" || ev.status === "open") && (
                      <button
                        type="button"
                        disabled={busy === "trade"}
                        onClick={() => close(r, rowEvent)}
                        className="rounded-[8px] border border-line px-2.5 py-1 text-xs text-ink-2 hover:border-line-2 hover:text-ink disabled:opacity-50"
                      >
                        Close
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {tab === "landed" && !isReality && landed.length > 0 && (
        <div className="border-t border-line px-4 py-2.5 text-xs text-ink-3">
          Landed positions trade in Reality. <Link href="/trade/0" className="link">Open Reality</Link>
        </div>
      )}
    </section>
  );
}

function Activity({ eventId, mode }: { eventId: number; mode: "mock" | "chain" }) {
  const { now } = useData();
  const bots = useBots();
  const [hide, setHide] = useHideBots();
  const [rows, setRows] = useState<ActivityRow[] | null>(null);
  const minute = Math.floor(now / 15);
  useEffect(() => {
    let stop = false;
    // fetch more than we show, so hiding bots still leaves a full list
    const load = mode === "mock" ? Promise.resolve(mockActivity({ eventId, limit: 12 })) : httpIndexer.activity({ eventId, limit: 60 });
    load.then((r) => !stop && setRows(r)).catch(() => !stop && setRows([]));
    return () => {
      stop = true;
    };
  }, [eventId, mode, minute]);
  const shown = useMemo(() => (rows ?? []).filter((r) => !hide || !bots.has(r.owner)).slice(0, 12), [rows, hide, bots]);
  const botCount = useMemo(() => (rows ?? []).filter((r) => bots.has(r.owner)).length, [rows, bots]);
  const bar = (
    <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-2">
      <span className="text-xs text-ink-3">{bots.size ? "Bots run by If Only are tagged." : "Newest first."}</span>
      {bots.size > 0 && <HideBotsToggle hide={hide} onChange={setHide} />}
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
      {!shown.length ? (
        <EmptyState
          title="Only bots have traded here so far"
          body={`${botCount} recent ${botCount === 1 ? "trade comes" : "trades come"} from bots. Turn off Hide bots to see them.`}
        />
      ) : (
        <ul className="num divide-y divide-[color:var(--line)] text-sm">
          {shown.map((r) => {
            const dotWorld = r.kind === "swap" && r.world !== null ? (r.world === 0 ? 1 : 0) : r.world;
            return (
              <li key={r.sig + r.t + r.kind} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-4 py-2.5 sm:grid-cols-[64px_minmax(0,1fr)_minmax(0,170px)_auto_auto]">
                <span className="text-xs text-ink-3 max-sm:hidden">{ago(now - r.t)}</span>
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="flex min-w-0 items-center gap-2 text-ink">
                    {dotWorld !== null && <span aria-hidden="true" className={`h-1.5 w-1.5 shrink-0 rounded-full ${dotWorld === 0 ? "bg-yes" : "bg-no"}`} />}
                    <span className="truncate">{activityLabel(r, eventId !== 0)}</span>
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
