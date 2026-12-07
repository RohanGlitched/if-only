"use client";

import Link from "next/link";
import { useMemo } from "react";
import { useData } from "@/components/data/DataProvider";
import { useActiveAccount, usePractice } from "@/components/wallet/WalletProviders";
import { landSummary } from "@/lib/tx/landSummary";
import { useTrader, useUserState } from "@/lib/tx/useTrader";
import { deriveAccount, type AccountView, type EventView } from "@/lib/data/derive";
import type { World, WorldAccount } from "@/lib/data/types";
import { Button, ButtonLink, EmptyState, OddsBar, Term } from "@/components/ui/primitives";
import { explorerTx } from "@/components/ui/Toast";
import { odds, qty, shortAddr, shortCountdown, signedUsd, usd } from "@/lib/format";
import { PnlText, PreviewNote, SideTag, TableSkeleton, useIndexed } from "../common";
import { Header as PageHeader, HeroFigures, Sect as Section, Shell as PageShell, SplitBar, Surface, WorldName, worldLight } from "../stats/kit";
import { mergeRows } from "@/components/trade/Positions";
import { localTime, localZone, utcTimeFull } from "@/components/trade/common";
import { bestMarketIdx, tradeWords } from "@/lib/eventText";
import { liquidationPrice, marginUse } from "@/lib/data/trading";
import { emaSkewAt } from "@/lib/math/perp";

interface PosRow {
  marketIdx: number;
  symbol: string;
  size: number;
  entry: number;
  mark: number;
  pnl: number;
  liq: number | null;
}

/** The same positions, P&L and liquidation prices as the terminal (lib/data/trading liquidationPrice). */
function rowsFor(acct: WorldAccount, v: EventView, _av: AccountView, w: World): PosRow[] {
  const reality = v.event.kind === "reality";
  const live = acct.pos[w]
    .map((p, i) => ({ p, i, m: v.markets[i], mk: v.event.markets[i] }))
    .filter((x) => x.p && Math.abs(x.p.size) >= 1e-12 && x.m && x.mk);
  const nowSec = v.event.resolveTs - v.secondsToResolve;
  const margin = live.map(({ p, i, m, mk }) => ({
    size: p.size,
    entry: p.entry,
    spot: m.spot,
    skewScale: mk.skewScale,
    skew: mk.worlds[w].skew,
    emaSkew: emaSkewAt(v.event.emaPrem?.[w]?.[i], v.event.emaTs, mk.worlds[w].skew, mk.skewScale, nowSec),
  }));
  return live.map(({ p, i, m }, j) => {
    const mark = m.worlds[w].mark;
    return { marketIdx: i, symbol: m.symbol, size: p.size, entry: p.entry, mark, pnl: p.size * (mark - p.entry), liq: liquidationPrice(acct.bal[w], margin, j, reality ? 250 : 500) };
  });
}

const TIPS = {
  total: "Everything this wallet holds today: practice USDC in the wallet, plus each event at its odds (p × YES-world equity + (1 − p) × NO-world equity), plus Reality. Splitting moves dollars into an event; it does not spend them.",
  ev: "What your event balances are worth today, weighting each world by its odds: p times your YES-world equity plus (1 − p) times your NO-world equity, plus Reality.",
  equity: "Your dollars in this world plus the profit or loss on open positions, marked at this world's price.",
  margin: "The part of this balance your open positions use: 10% of their size at the oracle price, the price impact of closing them and any loss at the oracle price. Margin used plus what is free is the balance; it is the same In use the trade ticket shows.",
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
        return { a, v, av: deriveAccount(a, v, snapshot?.config.imBps, snapshot?.config.mmBps, snapshot?.config.liqEmaSecs) };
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
        <div className="relative mt-12 overflow-hidden rounded-[12px] border border-line px-6 py-16 text-center md:py-24">
          <span aria-hidden="true" className="absolute inset-y-0 left-0 w-1/2" style={worldLight(0)} />
          <span aria-hidden="true" className="absolute inset-y-0 right-0 w-1/2" style={worldLight(1)} />
          <div className="relative">
          <svg width="56" height="40" viewBox="0 0 28 20" fill="none" aria-hidden="true" className="mx-auto">
            <path d="M2 10H10.5" stroke="var(--ink)" strokeWidth="1.6" strokeLinecap="round" />
            <path d="M10.5 10C16 10 16.5 3 25.5 3" stroke="var(--yes)" strokeWidth="1.6" strokeLinecap="round" />
            <path d="M10.5 10C16 10 16.5 17 25.5 17" stroke="var(--no)" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
          <h2 className="display mt-6 text-[25px] text-ink md:text-[31px]">Connect to see your portfolio</h2>
          <p className="mx-auto mt-3 max-w-[460px] text-sm text-ink-2 md:text-base">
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
        </div>
        <Explainer />
        <SplitPreview />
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
          <div className="inline-flex items-center gap-3 rounded-full border border-line bg-[color:color-mix(in_srgb,var(--surface)_70%,transparent)] py-1.5 pr-4 pl-1.5">
            <span aria-hidden="true" className="h-7 w-7 rounded-full" style={{ background: "conic-gradient(from 180deg, var(--yes), var(--no), var(--yes))" }} />
            <span className="md:text-right">
              <span className="block text-xs text-ink-2">{acct.label}</span>
              <span className="block font-mono text-[13px] text-ink">{shortAddr(acct.address, 6)}</span>
            </span>
          </div>
        }
      />

      <HeroFigures
        lead={{ label: <Term tip={TIPS.total}>Total value</Term>, value: usd(usdc + totals.ev, 2), sub: `${usd(usdc, 2)} USDC plus ${usd(totals.ev, 2)} in events and Reality` }}
        rest={[
          { label: <Term tip={TIPS.ev}>In events and Reality</Term>, value: usd(totals.ev, 2), sub: `${eventRows.length} ${eventRows.length === 1 ? "event" : "events"}, odds-weighted` },
          { label: "Practice USDC in wallet", value: usd(usdc, 2), sub: "Ready to split into worlds" },
          { label: <Term tip={TIPS.upnl}>Unrealized P&amp;L</Term>, value: <PnlText v={totals.upnl} format={(n) => signedUsd(n, 2)} />, sub: `Odds-weighted. Fees paid ${usd(totals.fees, 2)}` },
        ]}
      />
      <PreviewNote />

      <Section id="worlds" title="Events you are in" lede="Each event shows both worlds side by side. Only one of them will happen.">
        {loading ? (
          <Surface>
            <TableSkeleton rows={4} />
          </Surface>
        ) : eventRows.length === 0 ? (
          <Surface>
            <EmptyState
              title="You are not in any event yet"
              body={usdc > 0 ? "Split practice USDC into an event to get one dollar in each world, then trade in the world you expect." : "Get practice USDC from the wallet menu, then split it into an event."}
              action={<ButtonLink href="/events">Browse events</ButtonLink>}
            />
          </Surface>
        ) : null}
        {!loading && eventRows.length === 0 ? (
          <SplitPreview inline />
        ) : loading ? null : (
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
    <div className={`relative h-full min-w-0 p-5 md:p-6 ${void_ ? "opacity-55" : ""}`}>
      {!void_ && <span aria-hidden="true" className="pointer-events-none absolute inset-0" style={worldLight(w, won ? 1 : 0.75)} />}
      <div className="relative flex items-center justify-between gap-3">
        <div className="text-sm font-semibold">
          <WorldName w={w}>{name} world</WorldName>
        </div>
        <div className="num text-xs text-ink-2">
          {st === "open" ? `${odds(w === 0 ? v.pAmm : v.pAmm != null ? 1 - v.pAmm : null)} likely` : won ? "Happened" : "Void"}
        </div>
      </div>
      <dl className="num relative mt-4 grid grid-cols-3 gap-3 text-sm">
        <div className="min-w-0">
          <dt className="text-xs text-ink-2">{name}$ balance</dt>
          <dd className="display-num mt-1 truncate text-[20px] text-ink">{usd(a.bal[w], 2)}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-xs text-ink-2">
            <Term tip={TIPS.equity}>Equity</Term>
          </dt>
          <dd className="display-num mt-1 truncate text-[20px] text-ink">{void_ ? "—" : usd(av.equity[w], 2)}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-xs text-ink-2">
            <Term tip={TIPS.margin}>Margin used</Term>
          </dt>
          <dd className="display-num mt-1 truncate text-[20px] text-ink">{void_ ? "—" : usd(marginUse(a.bal[w], av.free[w]).inUse, 2)}</dd>
        </div>
      </dl>
      <div className="relative mt-5">
        {rows.length === 0 ? (
          <p className="text-sm text-ink-3">No open positions in this world.</p>
        ) : (
          <PositionList rows={rows} voided={void_} />
        )}
      </div>
    </div>
  );
}

function PositionList({ rows, voided = false }: { rows: PosRow[]; voided?: boolean }) {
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
              {voided ? (
                <span className="text-ink-2" title="This world did not happen, so the position never existed: no P&L, no fee. The dollars behind it come back in the winning world.">
                  Void (refunded)
                </span>
              ) : (
                <PnlText v={r.pnl} format={(n) => signedUsd(n, 2)} />
              )}
            </td>
            <td className="hidden py-2.5 text-right text-ink-2 md:table-cell">{voided ? "—" : r.liq ? usd(r.liq) : "—"}</td>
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
    <article className="overflow-hidden rounded-[12px] border border-line bg-[color:color-mix(in_srgb,var(--surface)_70%,transparent)]">
      <header className="flex flex-col gap-4 border-b border-line p-5 md:flex-row md:items-center md:justify-between md:p-6">
        <div className="min-w-0 max-w-[760px]">
          <Link href={`/trade/${v.event.id}`} className="text-base leading-[24px] font-medium text-ink hover:underline hover:decoration-[color:var(--line-2)] hover:underline-offset-4">
            {v.event.question}
          </Link>
          <div className="num mt-3 grid max-w-[460px] gap-1.5">
            <div className="flex justify-between text-xs text-ink-2">
              <span>
                Your <span className="text-yes-ink">YES$ {usd(a.bal[0], 2)}</span>
              </span>
              <span>
                <span className="text-no-ink">NO$ {usd(a.bal[1], 2)}</span>
                {open && <span className="text-ink-3">, odds {odds(v.pAmm)} YES</span>}
              </span>
            </div>
            <SplitBar
              yes={a.bal[0]}
              no={a.bal[1]}
              height={4}
              dimYes={!open && v.event.outcome !== 0}
              dimNo={!open && v.event.outcome !== 1}
              label={`Your dollars: YES$ ${usd(a.bal[0], 2)}, NO$ ${usd(a.bal[1], 2)}`}
            />
          </div>
        </div>
        <div className="flex shrink-0 gap-2">
          {!open && (
            <Button
              size="sm"
              loading={busy === "land"}
              onClick={() => run({ kind: "land", eventId: v.event.id }, { pending: "Landing your positions…", done: "Landed", describe: landSummary })}
            >
              Land position
            </Button>
          )}
          <ButtonLink href={`/trade/${v.event.id}`} variant="secondary" size="sm">
            {open ? "Trade" : "View event"}
          </ButtonLink>
        </div>
      </header>
      <div className="grid md:grid-cols-[minmax(0,1fr)_1px_minmax(0,1fr)]">
        <WorldColumn w={0} a={a} v={v} av={av} />
        <span aria-hidden="true" className="bg-[color:color-mix(in_srgb,var(--ink)_35%,var(--line))] max-md:h-px" />
        <WorldColumn w={1} a={a} v={v} av={av} />
      </div>
    </article>
  );
}

function RealityBlock({ r, loading }: { r: { a: WorldAccount; v: EventView; av: AccountView } | null; loading: boolean }) {
  if (loading)
    return (
      <Surface>
        <TableSkeleton rows={3} />
      </Surface>
    );
  const rows = r ? rowsFor(r.a, r.v, r.av, 0) : [];
  if (!r || (rows.length === 0 && Math.abs(r.a.bal[0]) < 0.005))
    return (
      <Surface>
        <EmptyState
          title="Nothing has landed yet"
          body="When an event you hold resolves, the winning world's dollars and positions move here at their entry prices. You can also trade Reality perps directly."
          action={<ButtonLink href="/trade/0" variant="secondary">Open Reality perps</ButtonLink>}
        />
      </Surface>
    );
  return (
    <Surface>
      <dl className="num grid grid-cols-3 border-b border-line text-sm [&>*+*]:border-l [&>*]:border-line">
        {[
          ["Balance", usd(r.a.bal[0], 2)],
          ["Equity", usd(r.av.equity[0], 2)],
          ["Margin used", usd(marginUse(r.a.bal[0], r.av.free[0]).inUse, 2)],
        ].map(([k, val]) => (
          <div key={k} className="min-w-0 px-5 py-4 md:px-6">
            <dt className="text-xs text-ink-2">{k}</dt>
            <dd className="display-num mt-1.5 truncate text-[20px] text-ink md:text-[25px]">{val}</dd>
          </div>
        ))}
      </dl>
      <div className="p-5 md:p-6">{rows.length ? <PositionList rows={rows} /> : <p className="text-sm text-ink-3">No open Reality positions.</p>}</div>
    </Surface>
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
      <Surface>
        <TableSkeleton rows={4} />
      </Surface>
    );
  if (rows.length === 0)
    return (
      <Surface>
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
      </Surface>
    );
  return (
    <ul className="overflow-hidden rounded-[12px] border border-line bg-[color:color-mix(in_srgb,var(--surface)_70%,transparent)]">
      {rows.map((r) => {
        const v = views.find((x) => x.event.id === r.eventId);
        const q = v?.event.question ?? `Event ${r.eventId}`;
        const sym = r.marketIdx !== null ? v?.markets[r.marketIdx]?.symbol : undefined;
        const t = r.kind === "trade" ? tradeWords(r) : null;
        return (
          <li key={`${r.sig}:${r.kind}:${r.world}:${r.marketIdx}`} className="grid grid-cols-[1fr_auto] gap-4 border-b border-line px-5 py-3.5 last:border-b-0 md:px-6">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-sm text-ink">
                {r.world !== null && <span className={`h-2 w-2 shrink-0 rounded-full ${r.world === 0 ? "bg-yes shadow-[0_0_6px_var(--yes)]" : "bg-no shadow-[0_0_6px_var(--no)]"}`} aria-hidden="true" />}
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
      <ol className="grid border-y border-line md:grid-cols-3 max-md:[&>*+*]:border-t md:[&>*+*]:border-l [&>*]:border-line">
        {[
          ["Split", "One practice USDC becomes one YES$ and one NO$. Both count as margin in their own world."],
          ["Trade in a world", "Positions in each world sit side by side, each with its own equity, margin and liquidation price."],
          ["Land", "When the event resolves, the world that happened moves into Reality at your entry prices. The other world is void."],
        ].map(([t, b], i) => (
          <li key={t} className="py-6 md:px-8 md:py-8 md:first:pl-0">
            <span className="num flex h-7 w-7 items-center justify-center rounded-full border border-line-2 text-xs font-medium text-ink-2">{i + 1}</span>
            <h3 className="display mt-5 text-[20px] text-ink">{t}</h3>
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
        <div className="skeleton h-[180px] rounded-[12px]" />
      ) : (
        <ul className="overflow-hidden rounded-[12px] border border-line bg-[color:color-mix(in_srgb,var(--surface)_70%,transparent)]">
          {open.map((v) => (
            <li key={v.event.id} className="border-b border-line last:border-b-0">
              <Link href={`/trade/${v.event.id}`} className="grid gap-3 px-5 py-4 transition-colors hover:bg-[color:color-mix(in_srgb,var(--raised)_60%,transparent)] md:grid-cols-[minmax(0,1fr)_240px_110px] md:items-center md:gap-8 md:px-6">
                <span className="min-w-0 text-sm text-ink">{v.event.question}</span>
                <span className="block">
                  <span className="num mb-1.5 flex justify-between text-xs">
                    <span className="text-yes-ink">YES {odds(v.pAmm)}</span>
                    <span className="text-no-ink">NO {odds(v.pAmm != null ? 1 - v.pAmm : null)}</span>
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

/**
 * What one split looks like on a live event: an example amount ($100, labelled as one), with the event's live odds and
 * live world prices. Nothing here is a position; it shows what a split would give.
 */
function SplitPreview({ inline = false }: { inline?: boolean }) {
  const { views } = useData();
  const v = views
    .filter((x) => x.event.id !== 0 && x.event.status === "open" && x.tradable && x.pAmm != null && x.markets.length > 0)
    .sort((a, b) => b.volume - a.volume)[0];
  if (!v) return null;
  const m = v.markets[bestMarketIdx(v)] ?? v.m0;
  if (!m) return null;
  const p = v.pAmm ?? 0.5;
  const share = Math.min(0.7, Math.max(0.3, p));
  const body = (
    <figure className="overflow-hidden rounded-[12px] border border-line">
      <div className="flex flex-col border-b border-line px-5 py-4 md:flex-row md:items-baseline md:justify-between md:gap-6 md:px-6">
        <Link href={`/trade/${v.event.id}`} className="text-sm font-medium text-ink hover:underline hover:decoration-[color:var(--line-2)] hover:underline-offset-4">
          {v.event.question}
        </Link>
        <span className="num mt-1 shrink-0 text-xs text-ink-3 md:mt-0">Example: split $100 into this event</span>
      </div>
      <div className="flex max-md:flex-col">
        {([0, 1] as World[]).map((w) => {
          const prob = w === 0 ? p : 1 - p;
          const mark = m.worlds[w].mark;
          return (
            <div key={w} className={`relative min-w-0 px-5 py-6 md:px-7 md:py-8 ${w === 1 ? "md:text-right" : ""}`} style={{ flexBasis: `${(w === 0 ? share : 1 - share) * 100}%` }}>
              <span aria-hidden="true" className="pointer-events-none absolute inset-0" style={worldLight(w)} />
              <div className={`relative flex flex-col ${w === 1 ? "md:items-end" : ""}`}>
                <div className="flex items-baseline gap-3 text-sm font-semibold">
                  <WorldName w={w} />
                  <span className="num font-normal text-ink-2">{odds(prob)} likely</span>
                </div>
                <div className="display-num mt-4 text-[39px] text-ink md:text-[49px]">100 {w === 0 ? "YES$" : "NO$"}</div>
                <p className="num mt-2 text-sm text-ink-2">
                  Margin in this world, where {m.symbol} trades at <span className="text-ink">{usd(mark)}</span>
                </p>
              </div>
            </div>
          );
        })}
      </div>
      <figcaption className="border-t border-line px-5 py-3 text-xs text-ink-3 md:px-6">
        Both balances exist at once. When the event resolves, the world that happened redeems 1:1 and the other is void.
      </figcaption>
    </figure>
  );
  if (inline) return <div className="mt-6">{body}</div>;
  return (
    <Section id="split" title="One dollar, two worlds" lede="A split gives you a dollar in each world. Live odds and prices from the most traded open event.">
      {body}
    </Section>
  );
}
