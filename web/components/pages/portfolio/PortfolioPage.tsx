"use client";

import Link from "next/link";
import { useMemo } from "react";
import { useData } from "@/components/data/DataProvider";
import { useActiveAccount, usePractice } from "@/components/wallet/WalletProviders";
import { useTrader, useUserState } from "@/lib/tx/useTrader";
import { deriveAccount, type AccountView, type EventView } from "@/lib/data/derive";
import type { World, WorldAccount } from "@/lib/data/types";
import { Button, ButtonLink, EmptyState, OddsBar, Term } from "@/components/ui/primitives";
import { explorerTx } from "@/components/ui/Toast";
import { odds, qty, shortAddr, shortCountdown, signedUsd, usd } from "@/lib/format";
import { Figures, PageHeader, PageShell, PnlText, PreviewNote, Section, SideTag, TableSkeleton, useIndexed } from "../common";
import { mergeRows } from "@/components/trade/Positions";
import { localTime, localZone, utcTimeFull } from "@/components/trade/common";
import { tradeWords } from "@/lib/eventText";

const MM = 0.05;

interface PosRow {
  marketIdx: number;
  symbol: string;
  size: number;
  entry: number;
  mark: number;
  pnl: number;
  liq: number | null;
}

/** Liquidation mark for one position, holding the rest of the world's equity fixed. */
function liqFor(size: number, entry: number, mark: number, equity: number): number | null {
  const other = equity - size * (mark - entry);
  if (size > 0) {
    const p = (size * entry - other) / (size * (1 - MM));
    return p > 0 ? p : null;
  }
  if (size < 0) {
    const s = -size;
    return (other + s * entry) / (s * (1 + MM));
  }
  return null;
}

function rowsFor(acct: WorldAccount, v: EventView, av: AccountView, w: World): PosRow[] {
  return acct.pos[w]
    .map((p, i) => {
      const m = v.markets[i];
      if (!m || Math.abs(p.size) < 1e-12) return null;
      const mark = m.worlds[w].mark;
      return { marketIdx: i, symbol: m.symbol, size: p.size, entry: p.entry, mark, pnl: p.size * (mark - p.entry), liq: liqFor(p.size, p.entry, mark, av.equity[w]) };
    })
    .filter(Boolean) as PosRow[];
}

const TIPS = {
  ev: "What your event balances are worth today, weighting each world by its odds: p times your YES-world equity plus (1 − p) times your NO-world equity, plus Reality.",
  equity: "Your dollars in this world plus the profit or loss on open positions, marked at this world's price.",
  margin: "The margin your open positions need in this world: 10% of their size before the event resolves.",
  liq: "The world's mark price at which this position would be closed by a liquidation, if nothing else changed.",
  upnl: "Profit or loss on open positions, with each world weighted by its odds of happening.",
};

export function PortfolioPage() {
  const acct = useActiveAccount();
  const practice = usePractice();
  const { views, snapshot, mode } = useData();
  const { usdc, accounts, loading } = useUserState();

  const rows = useMemo(() => {
    return accounts
      .map((a) => {
        const v = views.find((x) => x.event.id === a.eventId);
        if (!v) return null;
        return { a, v, av: deriveAccount(a, v, snapshot?.config.imBps, snapshot?.config.mmBps) };
      })
      .filter(Boolean) as { a: WorldAccount; v: EventView; av: AccountView }[];
  }, [accounts, views, snapshot]);

  const reality = rows.find((r) => r.v.event.id === 0) ?? null;
  const eventRows = rows
    .filter((r) => r.v.event.id !== 0 && !r.a.landed)
    .filter((r) => r.a.bal[0] !== 0 || r.a.bal[1] !== 0 || r.a.pos.some((ws) => ws.some((p) => p.size !== 0)))
    .sort((x, y) => (x.v.event.status === "open" ? 0 : 1) - (y.v.event.status === "open" ? 0 : 1) || x.v.event.resolveTs - y.v.event.resolveTs);

  const totals = useMemo(() => {
    let ev = 0;
    let upnl = 0;
    let fees = 0;
    for (const r of rows) {
      fees += r.a.feesPaid;
      if (r.v.event.id === 0) {
        ev += r.av.equity[0];
        upnl += r.av.upnl[0];
        continue;
      }
      if (r.a.landed) continue;
      const st = r.v.event.status;
      const p = st === "open" ? (r.v.pAmm ?? 0.5) : r.v.event.outcome === 0 ? 1 : 0;
      ev += p * r.av.equity[0] + (1 - p) * r.av.equity[1];
      upnl += p * r.av.upnl[0] + (1 - p) * r.av.upnl[1];
    }
    return { ev, upnl, fees };
  }, [rows]);

  if (!acct.address) {
    return (
      <PageShell>
        <PageHeader title="Portfolio" lede="Your dollars and positions in every world, and what lands in Reality." />
        <div className="mt-12 rounded-[14px] border border-line bg-surface px-6 py-16 text-center md:py-20">
          <svg width="56" height="40" viewBox="0 0 28 20" fill="none" aria-hidden="true" className="mx-auto">
            <path d="M2 10H10.5" stroke="var(--ink)" strokeWidth="1.6" strokeLinecap="round" />
            <path d="M10.5 10C16 10 16.5 3 25.5 3" stroke="var(--yes)" strokeWidth="1.6" strokeLinecap="round" />
            <path d="M10.5 10C16 10 16.5 17 25.5 17" stroke="var(--no)" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
          <h2 className="mt-5 text-lg font-semibold text-ink">Connect to see your portfolio</h2>
          <p className="mx-auto mt-2 max-w-[440px] text-sm text-ink-2">
            The practice wallet takes one click and needs no install. It comes with 1,000 practice USDC, and fees are paid for you.
          </p>
          <div className="mt-6 flex flex-col justify-center gap-3 sm:flex-row">
            <Button size="lg" onClick={() => window.dispatchEvent(new Event("ifonly:open-wallet"))}>
              {practice.keypair ? "Use your practice wallet" : "Start with a practice wallet"}
            </Button>
            <ButtonLink href="/trade/1" variant="secondary" size="lg">
              Look around the terminal
            </ButtonLink>
          </div>
        </div>
        <Explainer />
        <StartHere />
      </PageShell>
    );
  }

  return (
    <PageShell>
      <PageHeader
        title="Portfolio"
        lede="Your dollars and positions in every world. When an event resolves, the world that happened lands here in Reality."
        aside={
          <div className="md:text-right">
            <div className="text-xs text-ink-2">{acct.label}</div>
            <div className="mt-0.5 font-mono text-[13px] text-ink">{shortAddr(acct.address, 6)}</div>
          </div>
        }
      />

      <div className="mt-10">
        <Figures
          cols={4}
          items={[
            { label: "Practice USDC in wallet", value: <span className="num">{usd(usdc, 2)}</span>, sub: "Ready to split into worlds" },
            { label: <Term tip={TIPS.ev}>Expected value in events</Term>, value: <span className="num">{usd(totals.ev, 2)}</span>, sub: `${eventRows.length} open ${eventRows.length === 1 ? "event" : "events"}` },
            { label: <Term tip={TIPS.upnl}>Unrealized P&amp;L</Term>, value: <PnlText v={totals.upnl} format={(n) => signedUsd(n, 2)} />, sub: "Odds-weighted across worlds" },
            { label: "Fees paid", value: <span className="num">{usd(totals.fees, 2)}</span>, sub: "Across every event" },
          ]}
        />
        <PreviewNote />
      </div>

      <Section id="worlds" title="Events you are in" lede="Each event shows both worlds side by side. Only one of them will happen.">
        {loading ? (
          <div className="rounded-[14px] border border-line bg-surface">
            <TableSkeleton rows={4} />
          </div>
        ) : eventRows.length === 0 ? (
          <div className="rounded-[14px] border border-line bg-surface">
            <EmptyState
              title="You are not in any event yet"
              body={usdc > 0 ? "Split practice USDC into an event to get one dollar in each world, then trade in the world you expect." : "Get practice USDC from the wallet menu, then split it into an event."}
              action={<ButtonLink href="/events">Browse events</ButtonLink>}
            />
          </div>
        ) : (
          <div className="flex flex-col gap-6">
            {eventRows.map((r) => (
              <EventBlock key={r.v.event.id} a={r.a} v={r.v} av={r.av} />
            ))}
          </div>
        )}
      </Section>

      <Section
        id="landed"
        title="Landed in Reality"
        lede="Positions from worlds that happened, carried over at their original entry price, next to anything you trade on plain perps."
        aside={<ButtonLink href="/trade/0" variant="secondary" size="sm">Trade Reality</ButtonLink>}
      >
        <RealityBlock r={reality} loading={loading} />
      </Section>

      <Section id="activity" title="Activity" lede={`Your trades, splits, swaps and landings, newest first. Times are ${localZone()}.`}>
        <Activity owner={acct.address} mode={mode} />
      </Section>
    </PageShell>
  );
}

function WorldColumn({ w, a, v, av }: { w: World; a: WorldAccount; v: EventView; av: AccountView }) {
  const st = v.event.status;
  const void_ = st !== "open" && v.event.outcome !== w;
  const won = st !== "open" && v.event.outcome === w;
  const rows = rowsFor(a, v, av, w);
  const name = w === 0 ? "YES" : "NO";
  return (
    <div className={`h-full min-w-0 p-5 md:p-6 ${void_ ? "opacity-55" : ""}`} style={{ background: w === 0 ? "var(--yes-tint)" : "var(--no-tint)" }}>
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-sm font-medium text-ink">
          <span className={`h-2 w-2 rounded-full ${w === 0 ? "bg-yes" : "bg-no"}`} aria-hidden="true" />
          {name} world
        </div>
        <div className="num text-xs text-ink-2">
          {st === "open" ? `${odds(w === 0 ? v.pAmm : v.pAmm != null ? 1 - v.pAmm : null)} likely` : won ? "Happened" : "Void"}
        </div>
      </div>
      <dl className="num mt-4 grid grid-cols-3 gap-3 text-sm">
        <div className="min-w-0">
          <dt className="text-xs text-ink-2">{name}$ balance</dt>
          <dd className="mt-0.5 truncate font-semibold text-ink">{usd(a.bal[w], 2)}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-xs text-ink-2">
            <Term tip={TIPS.equity}>Equity</Term>
          </dt>
          <dd className="mt-0.5 truncate font-semibold text-ink">{usd(av.equity[w], 2)}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-xs text-ink-2">
            <Term tip={TIPS.margin}>Margin used</Term>
          </dt>
          <dd className="mt-0.5 truncate font-semibold text-ink">{usd(av.im[w], 2)}</dd>
        </div>
      </dl>
      <div className="mt-5">
        {rows.length === 0 ? (
          <p className="text-sm text-ink-3">No open positions in this world.</p>
        ) : (
          <PositionList rows={rows} />
        )}
      </div>
    </div>
  );
}

function PositionList({ rows }: { rows: PosRow[] }) {
  return (
    <table className="num w-full text-sm">
      <thead>
        <tr className="text-left text-xs text-ink-2">
          <th className="pb-2 font-normal">Market</th>
          <th className="pb-2 text-right font-normal">Size</th>
          <th className="hidden pb-2 text-right font-normal sm:table-cell">Entry</th>
          <th className="pb-2 text-right font-normal">P&amp;L</th>
          <th className="hidden pb-2 text-right font-normal md:table-cell">
            <Term tip={TIPS.liq}>Liq.</Term>
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.marketIdx} className="border-t border-line/70">
            <td className="py-2.5 pr-2">
              <div className="text-ink">{r.symbol}</div>
              <SideTag size={r.size} />
            </td>
            <td className="py-2.5 text-right text-ink">{qty(Math.abs(r.size), 4)}</td>
            <td className="hidden py-2.5 text-right text-ink-2 sm:table-cell">{usd(r.entry)}</td>
            <td className="py-2.5 text-right">
              <PnlText v={r.pnl} format={(n) => signedUsd(n, 2)} />
            </td>
            <td className="hidden py-2.5 text-right text-ink-2 md:table-cell">{r.liq ? usd(r.liq) : "—"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function EventBlock({ a, v, av }: { a: WorldAccount; v: EventView; av: AccountView }) {
  const open = v.event.status === "open";
  const { run, busy } = useTrader();
  return (
    <article className="overflow-hidden rounded-[14px] border border-line bg-surface">
      <header className="flex flex-col gap-4 border-b border-line p-5 md:flex-row md:items-center md:justify-between md:p-6">
        <div className="min-w-0 max-w-[720px]">
          <Link href={`/trade/${v.event.id}`} className="text-base leading-[24px] text-ink hover:underline hover:decoration-[color:var(--line-2)] hover:underline-offset-4">
            {v.event.question}
          </Link>
          {open && (
            <div className="mt-3 max-w-[360px]">
              <OddsBar p={v.pAmm} thin />
            </div>
          )}
        </div>
        <div className="flex shrink-0 gap-2">
          {!open && (
            <Button
              size="sm"
              loading={busy === "land"}
              onClick={() => run({ kind: "land", eventId: v.event.id }, { pending: "Landing your positions…", done: "Landed in Reality" })}
            >
              Land position
            </Button>
          )}
          <ButtonLink href={`/trade/${v.event.id}`} variant="secondary" size="sm">
            {open ? "Trade" : "View event"}
          </ButtonLink>
        </div>
      </header>
      <div className="grid gap-px bg-line md:grid-cols-2">
        <div className="bg-surface">
          <WorldColumn w={0} a={a} v={v} av={av} />
        </div>
        <div className="bg-surface">
          <WorldColumn w={1} a={a} v={v} av={av} />
        </div>
      </div>
    </article>
  );
}

function RealityBlock({ r, loading }: { r: { a: WorldAccount; v: EventView; av: AccountView } | null; loading: boolean }) {
  if (loading)
    return (
      <div className="rounded-[14px] border border-line bg-surface">
        <TableSkeleton rows={3} />
      </div>
    );
  const rows = r ? rowsFor(r.a, r.v, r.av, 0) : [];
  if (!r || (rows.length === 0 && Math.abs(r.a.bal[0]) < 0.005))
    return (
      <div className="rounded-[14px] border border-line bg-surface">
        <EmptyState
          title="Nothing has landed yet"
          body="When an event you hold resolves, the winning world's dollars and positions move here at their entry prices. You can also trade Reality perps directly."
          action={<ButtonLink href="/trade/0" variant="secondary">Open Reality perps</ButtonLink>}
        />
      </div>
    );
  return (
    <div className="overflow-hidden rounded-[14px] border border-line bg-surface">
      <dl className="num grid grid-cols-3 gap-px border-b border-line bg-line text-sm">
        {[
          ["Balance", usd(r.a.bal[0], 2)],
          ["Equity", usd(r.av.equity[0], 2)],
          ["Margin used", usd(r.av.im[0], 2)],
        ].map(([k, val]) => (
          <div key={k} className="min-w-0 bg-surface px-5 py-4 md:px-6">
            <dt className="text-xs text-ink-2">{k}</dt>
            <dd className="mt-1 truncate text-base font-semibold text-ink">{val}</dd>
          </div>
        ))}
      </dl>
      <div className="p-5 md:p-6">{rows.length ? <PositionList rows={rows} /> : <p className="text-sm text-ink-3">No open Reality positions.</p>}</div>
    </div>
  );
}

const KIND_LABEL: Record<string, string> = {
  trade: "Trade",
  swap: "Bought odds",
  split: "Split",
  merge: "Merged",
  liquidate: "Liquidated",
  land: "Landed",
  resolve: "Resolved",
  create: "Created event",
};

function Activity({ owner, mode }: { owner: string; mode: string }) {
  const { views, now } = useData();
  // The indexer's rows, plus the wallet's own recent transactions read from RPC for anything it has not caught up on.
  const { data, error } = useIndexed(
    (ix) =>
      Promise.all([
        ix.activity({ owner, limit: 40 }).catch(() => null),
        mode === "chain" ? import("@/lib/tx/events").then(({ walletActivity }) => walletActivity(owner, { limit: 20 })).catch(() => []) : Promise.resolve([]),
      ]).then(([idx, mine]) => {
        if (idx === null && mine.length === 0) throw new Error("unavailable");
        return mergeRows(idx ?? [], mine);
      }),
    [owner, mode],
  );
  const rows = (data ?? []).filter((r) => r.owner === owner);
  if (!data && !error)
    return (
      <div className="rounded-[14px] border border-line bg-surface">
        <TableSkeleton rows={4} />
      </div>
    );
  if (rows.length === 0)
    return (
      <div className="rounded-[14px] border border-line bg-surface">
        <EmptyState
          title={error ? "Activity is not available right now" : "No activity yet"}
          body={
            error
              ? error
              : mode === "mock"
                ? "Preview trades are not indexed. With the devnet program connected, every trade, split and swap appears here with a link to Solana Explorer."
                : "Every trade, split, swap and landing you make appears here with a link to Solana Explorer."
          }
        />
      </div>
    );
  return (
    <ul className="overflow-hidden rounded-[14px] border border-line bg-surface">
      {rows.map((r) => {
        const v = views.find((x) => x.event.id === r.eventId);
        const q = v?.event.question ?? `Event ${r.eventId}`;
        const sym = r.marketIdx !== null ? v?.markets[r.marketIdx]?.symbol : undefined;
        const t = r.kind === "trade" ? tradeWords(r) : null;
        return (
          <li key={`${r.sig}:${r.kind}:${r.world}:${r.marketIdx}`} className="grid grid-cols-[1fr_auto] gap-4 border-b border-line px-5 py-3.5 last:border-b-0 md:px-6">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-sm text-ink">
                {r.world !== null && <span className={`h-2 w-2 rounded-full ${r.world === 0 ? "bg-yes" : "bg-no"}`} aria-hidden="true" />}
                {t ? (
                  <span className="num">
                    <span className={t.closes ? "text-ink" : t.long ? "text-up" : "text-down"}>{t.verb}</span> {qty(Math.abs(r.size), Math.abs(r.size) >= 1 ? 2 : 4)}
                    {sym ? ` ${sym}` : ""}
                    {r.world !== null && r.eventId !== 0 ? <span className="text-ink-2"> in {r.world === 0 ? "YES" : "NO"} world</span> : null}
                  </span>
                ) : (
                  (KIND_LABEL[r.kind] ?? r.kind)
                )}
                {t?.closes && r.pnl !== null && (
                  <span className={`num text-xs ${r.pnl - r.fee >= 0 ? "text-up" : "text-down"}`}>{signedUsd(r.pnl - r.fee, 2)} net</span>
                )}
              </div>
              <div className="mt-0.5 truncate text-xs text-ink-3">{q}</div>
            </div>
            <div className="num text-right text-sm">
              <div className="text-ink">{usd(r.notional, 2)}</div>
              <a href={explorerTx(r.sig)} target="_blank" rel="noreferrer" title={`${utcTimeFull(r.t)}. View on Solana Explorer`} className="text-xs text-ink-3 hover:text-ink-2">
                {localTime(r.t, now - r.t > 20 * 3600)}
              </a>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function Explainer() {
  return (
    <Section id="how" title="What you will see here" lede="Your portfolio follows one dollar through both worlds.">
      <ol className="grid gap-px overflow-hidden rounded-[14px] border border-line bg-line md:grid-cols-3">
        {[
          ["Split", "One practice USDC becomes one YES$ and one NO$. Both count as margin in their own world."],
          ["Trade in a world", "Positions in each world sit side by side, each with its own equity, margin and liquidation price."],
          ["Land", "When the event resolves, the world that happened moves into Reality at your entry prices. The other world is void."],
        ].map(([t, b], i) => (
          <li key={t} className="bg-surface p-6">
            <span className="num flex h-7 w-7 items-center justify-center rounded-full border border-line text-xs font-medium text-ink-2">{i + 1}</span>
            <h3 className="mt-4 text-base font-semibold text-ink">{t}</h3>
            <p className="mt-2 text-sm text-ink-2">{b}</p>
          </li>
        ))}
      </ol>
    </Section>
  );
}

function StartHere() {
  const { views, now } = useData();
  const open = views
    .filter((v) => v.event.id !== 0 && v.event.status === "open" && v.tradable)
    .sort((a, b) => b.volume - a.volume)
    .slice(0, 3);
  return (
    <Section id="start" title="Good places to start" lede="The most traded open events right now." aside={<ButtonLink href="/events" variant="secondary" size="sm">All events</ButtonLink>}>
      {open.length === 0 ? (
        <div className="skeleton h-[180px] rounded-[14px]" />
      ) : (
        <ul className="overflow-hidden rounded-[14px] border border-line bg-surface">
          {open.map((v) => (
            <li key={v.event.id} className="border-b border-line last:border-b-0">
              <Link href={`/trade/${v.event.id}`} className="grid gap-3 px-5 py-4 transition-colors hover:bg-raised/60 md:grid-cols-[minmax(0,1fr)_220px_110px] md:items-center md:gap-8 md:px-6">
                <span className="min-w-0 text-sm text-ink">{v.event.question}</span>
                <span className="block">
                  <span className="num mb-1.5 flex justify-between text-xs">
                    <span className="text-ink">YES {odds(v.pAmm)}</span>
                    <span className="text-ink-2">NO {odds(v.pAmm != null ? 1 - v.pAmm : null)}</span>
                  </span>
                  <OddsBar p={v.pAmm} thin />
                </span>
                <span className="num text-xs text-ink-3 md:text-right md:text-sm md:text-ink-2">{shortCountdown(v.event.resolveTs - now)} left</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
