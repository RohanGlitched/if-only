"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useData } from "@/components/data/DataProvider";
import { EmptyState, Segmented, Term } from "@/components/ui/primitives";
import { FEE_SPLIT } from "@/lib/math/perp";
import { ago, compactUsd, odds, signedUsd, usd } from "@/lib/format";
import type { ActivityRow, BotRow, LeaderboardRow, StatsPoint } from "@/lib/data/indexer";
import { BotTag, HideBotsToggle, useBots, useHideBots, Who } from "@/components/data/Bots";
import { explorerTx } from "@/components/ui/Toast";
import { PublicKey } from "@solana/web3.js";
import { activityLabel } from "@/lib/eventText";
import { Figures, PageHeader, PageShell, PreviewNote, Section, TableSkeleton, useIndexed } from "../common";
import { LABEL, TIP, useProof } from "@/lib/proof";
import { explorerAddr } from "@/components/ui/Toast";
import { FeesChart, FeesLegend, VolumeChart } from "./charts";

type Range = "48h" | "30d";

const TIPS = {
  volume: "Dollar value traded across both worlds of every event, the odds pools and Reality perps.",
  feesYes: "Fees paid inside YES worlds. They count only for events where YES happens.",
  feesNo: "Fees paid inside NO worlds. They count only for events where NO happens.",
  feesReality: "Fees from Reality perps. Reality already happened, so these are final.",
  expected: "p × fees in YES worlds + (1 − p) × fees in NO worlds, summed over events, plus Reality fees. This is the fee income the business expects to keep.",
  creator: "Event creators earn 10% of their event's fees.",
  protocol: "The protocol keeps 20% of fees. The World Vault keeps 70%.",
  traders: "Wallets with an account in at least one event.",
};

export function StatsPage() {
  const { views, snapshot, now } = useData();
  const [range, setRange] = useState<Range>("48h");
  const bucket = range === "48h" ? "1h" : "1d";
  const span = range === "48h" ? 48 * 3600 : 30 * 86400;
  const hourKey = Math.floor((now || 0) / 3600);
  const { data: series, error } = useIndexed(
    (ix) => (now ? ix.stats({ bucket, fromSec: now - span, toSec: now }) : Promise.resolve(null as unknown as StatsPoint[])),
    [bucket, span, hourKey, !!now],
    60_000,
  );

  const proof = useProof();
  const n = views.filter((v) => v.event.id !== 0).length;

  const rows = useMemo(
    () =>
      views
        .filter((v) => v.event.id !== 0)
        .map((v) => ({ v, p: v.event.status === "open" ? (v.pAmm ?? 0.5) : v.event.outcome === 0 ? 1 : 0 }))
        .sort((a, b) => b.v.expectedRevenue - a.v.expectedRevenue),
    [views],
  );

  const seriesTotals = useMemo(() => {
    if (!series) return null;
    return series.reduce(
      (a, p) => ({ fees: a.fees + p.feesReality + p.feesYes + p.feesNo, volume: a.volume + p.volume, trades: a.trades + p.trades }),
      { fees: 0, volume: 0, trades: 0 },
    );
  }, [series]);

  return (
    <PageShell>
      <PageHeader
        title="Stats and revenue"
        lede="How much trades, what it earns and who earns it. Fees are booked per world, so revenue is counted the way it will settle: weighted by the odds of each world."
      />

      <div className="mt-10">
        {!snapshot ? (
          <div className="skeleton h-[184px] rounded-[14px]" />
        ) : (
          <Figures
            cols={4}
            items={[
              { label: <Term tip={TIP.feesWeighted}>{LABEL.feesWeighted}</Term>, value: <span className="num">{proof ? usd(proof.fees.weighted, 2) : "—"}</span>, sub: "By each world's odds" },
              { label: <Term tip={TIP.protocol}>{LABEL.protocol}</Term>, value: <span className="num">{proof ? usd(proof.fees.protocol, 2) : "—"}</span>, sub: `${proof?.split.protocol ?? 20}%, odds-weighted` },
              { label: <Term tip={TIP.volume}>{LABEL.volume}</Term>, value: <span className="num">{proof ? compactUsd(proof.volume) : "—"}</span>, sub: `${n} events and Reality` },
              {
                label: <Term tip={TIP.wallets}>{LABEL.wallets}</Term>,
                value: <span className="num">{proof?.wallets ? proof.wallets.total.toLocaleString("en-US") : "—"}</span>,
                sub: proof?.wallets ? `${proof.wallets.people} people, ${proof.wallets.bots} market makers` : "From the indexer",
              },
              { label: <Term tip={TIPS.feesYes}>Fees in YES worlds</Term>, value: <span className="num">{proof ? usd(proof.fees.yes, 2) : "—"}</span>, sub: "Kept where YES happens" },
              { label: <Term tip={TIPS.feesNo}>Fees in NO worlds</Term>, value: <span className="num">{proof ? usd(proof.fees.no, 2) : "—"}</span>, sub: "Kept where NO happens" },
              { label: <Term tip={TIPS.feesReality}>Fees in Reality</Term>, value: <span className="num">{proof ? usd(proof.fees.reality, 2) : "—"}</span>, sub: "Final" },
              { label: <Term tip={TIP.creator}>{LABEL.creator}</Term>, value: <span className="num">{proof ? usd(proof.fees.creator, 2) : "—"}</span>, sub: `${proof?.split.creator ?? 10}%, odds-weighted` },
            ]}
          />
        )}
        <PreviewNote />
        <BotsNote />
        <Ledgers />
      </div>

      <Section
        id="fees"
        title="Fees by world"
        lede="Fees booked in each period, stacked by where they were paid. Hover a column for the split."
        aside={
          <Segmented
            label="Time range"
            size="sm"
            value={range}
            onChange={setRange}
            options={[
              { value: "48h", label: "48 hours" },
              { value: "30d", label: "30 days" },
            ]}
          />
        }
      >
        <div className="rounded-[14px] border border-line bg-surface p-5 md:p-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <FeesLegend />
            {seriesTotals && <div className="num text-xs text-ink-2">{usd(seriesTotals.fees, 0)} in this range</div>}
          </div>
          <div className="mt-5">
            {series ? (
              series.length ? (
                <FeesChart points={series} bucket={bucket} />
              ) : (
                <EmptyState title="No fees in this range yet" body="Fees appear here as soon as the first trade settles." />
              )
            ) : error ? (
              <EmptyState title="Fee history is not available right now" body={error} />
            ) : (
              <div className="skeleton h-[280px]" />
            )}
          </div>
          {series && series.length > 0 && <SeriesTable points={series} bucket={bucket} />}
        </div>
      </Section>

      <Section id="volume" title="Volume" lede="Dollar volume per period across events, odds pools and Reality. History includes early test events that are no longer listed, so it can run a little above the total at the top.">
        <div className="rounded-[14px] border border-line bg-surface p-5 md:p-6">
          {seriesTotals && (
            <div className="num mb-4 flex flex-wrap gap-x-6 gap-y-1 text-sm">
              <span className="text-ink">
                {usd(seriesTotals.volume, 0)} <span className="text-ink-2">traded</span>
              </span>
              <span className="text-ink">
                {seriesTotals.trades.toLocaleString("en-US")} <span className="text-ink-2">trades</span>
              </span>
            </div>
          )}
          {series ? series.length ? <VolumeChart points={series} bucket={bucket} /> : <EmptyState title="No volume in this range yet" /> : <div className="skeleton h-[220px]" />}
        </div>
      </Section>

      <Section id="by-event" title="Revenue by event" lede="Each event's fees in both worlds, today's odds, and its fees odds-weighted. Every event's ledgers live in its own account; the link opens it on the explorer.">
        <div className="overflow-hidden rounded-[14px] border border-line bg-surface">
          <div className="hidden grid-cols-[minmax(0,1fr)_100px_100px_80px_120px_110px] gap-6 border-b border-line px-6 py-3 text-xs text-ink-2 lg:grid">
            <span>Event</span>
            <span className="text-right">Fees, YES</span>
            <span className="text-right">Fees, NO</span>
            <span className="text-right">Odds</span>
            <span className="text-right">
              <Term tip={TIP.feesWeighted}>Odds-weighted</Term>
            </span>
            <span className="text-right">
              <Term tip={TIPS.creator}>Creator</Term>
            </span>
          </div>
          {!snapshot ? (
            <TableSkeleton rows={6} />
          ) : (
            <ul>
              {rows.map(({ v, p }) => {
                const open = v.event.status === "open";
                return (
                  <li key={v.event.id} className="border-b border-line last:border-b-0">
                    <Link
                      href={`/trade/${v.event.id}`}
                      className="grid gap-3 px-5 py-4 transition-colors hover:bg-raised/60 lg:grid-cols-[minmax(0,1fr)_100px_100px_80px_120px_110px] lg:items-center lg:gap-6 lg:px-6"
                    >
                      <div className="min-w-0">
                        <div className="text-sm text-ink lg:truncate">{v.event.question}</div>
                        <div className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-ink-3">
                          <span>{open ? `${compactUsd(v.volume)} volume` : v.event.outcome === 0 ? "Resolved YES, YES fees kept" : "Resolved NO, NO fees kept"}</span>
                          {v.event.address && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                window.open(explorerAddr(v.event.address), "_blank", "noopener");
                              }}
                              className="underline decoration-dotted underline-offset-[3px] hover:text-ink"
                            >
                              Ledger account
                            </button>
                          )}
                        </div>
                      </div>
                      <div className="num grid grid-cols-3 gap-3 text-sm sm:grid-cols-5 lg:contents">
                        <Cell label="Fees, YES" v={usd(v.feesYes, 0)} dim={!open && v.event.outcome !== 0} dot="yes" />
                        <Cell label="Fees, NO" v={usd(v.feesNo, 0)} dim={!open && v.event.outcome !== 1} dot="no" />
                        <Cell label="Odds" v={open ? odds(p) : p === 1 ? "YES" : "NO"} />
                        <Cell label="Odds-weighted" v={usd(v.expectedRevenue, 2)} strong />
                        <Cell label="Creator" v={usd(v.creatorExpected, 2)} />
                      </div>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </Section>

      <Leaderboard />

      <RecentActivity />

      <BotsSection />

      <Section id="why" title="Why revenue is weighted by odds" lede="A fee paid inside a world is paid in that world's dollars. If the world does not happen, those dollars, and the fee, are void.">
        <WhyWeighted />
      </Section>
    </PageShell>
  );
}

function Cell({ label, v, strong, dim, dot }: { label: string; v: string; strong?: boolean; dim?: boolean; dot?: "yes" | "no" }) {
  return (
    <div className="min-w-0 lg:text-right">
      <div className="text-xs text-ink-3 lg:hidden">{label}</div>
      <div className={`flex items-center gap-1.5 truncate lg:justify-end ${strong ? "font-semibold text-ink" : dim ? "text-ink-3 line-through decoration-[color:var(--line-2)]" : "text-ink"}`}>
        {dot && <span className={`h-1.5 w-1.5 shrink-0 rounded-full lg:hidden ${dot === "yes" ? "bg-yes" : "bg-no"}`} aria-hidden="true" />}
        {v}
      </div>
    </div>
  );
}

function SeriesTable({ points, bucket }: { points: StatsPoint[]; bucket: "1h" | "1d" }) {
  return (
    <details className="mt-5 border-t border-line pt-4">
      <summary className="cursor-pointer text-sm text-ink-2 hover:text-ink">Show as a table</summary>
      <div className="scroll-quiet mt-3 max-h-[320px] overflow-auto">
        <table className="num w-full text-sm">
          <thead className="sticky top-0 bg-surface">
            <tr className="text-left text-xs text-ink-2">
              <th className="py-2 font-normal">{bucket === "1h" ? "Hour" : "Day"}</th>
              <th className="py-2 text-right font-normal">YES worlds</th>
              <th className="py-2 text-right font-normal">NO worlds</th>
              <th className="py-2 text-right font-normal">Reality</th>
              <th className="hidden py-2 text-right font-normal sm:table-cell">Volume</th>
            </tr>
          </thead>
          <tbody>
            {[...points].reverse().map((p) => (
              <tr key={p.t} className="border-t border-line">
                <td className="py-2 text-ink-2">
                  {new Date(p.t * 1000).toLocaleString("en-US", bucket === "1h" ? { month: "short", day: "numeric", hour: "2-digit", hour12: false } : { month: "short", day: "numeric" })}
                </td>
                <td className="py-2 text-right text-ink">{usd(p.feesYes, 2)}</td>
                <td className="py-2 text-right text-ink">{usd(p.feesNo, 2)}</td>
                <td className="py-2 text-right text-ink">{usd(p.feesReality, 2)}</td>
                <td className="hidden py-2 text-right text-ink sm:table-cell">{compactUsd(p.volume)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

function WhyWeighted() {
  const [p, setP] = useState(0.6);
  const [fy, setFy] = useState("1200");
  const [fn, setFn] = useState("800");
  const a = Number(fy) || 0;
  const b = Number(fn) || 0;
  const e = p * a + (1 - p) * b;
  const inCls = "num h-10 w-full rounded-[10px] border border-line bg-raised px-3 text-sm text-ink outline-none focus-visible:border-line-2";
  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,6fr)_minmax(0,6fr)] lg:gap-12">
      <div className="flex flex-col gap-4 text-sm leading-[22px] text-ink-2 md:text-base md:leading-[26px]">
        <p>
          Traders in the YES world pay fees in YES dollars, and traders in the NO world pay in NO dollars. Both are booked as they happen. At resolution only one world becomes real, so only that world&apos;s fees turn into USDC.
        </p>
        <p>
          Before an event resolves, the honest estimate of what the business earns is the probability-weighted sum. The odds pool supplies that probability live, so the number updates with every trade.
        </p>
        <p className="rounded-[10px] border border-line bg-surface px-4 py-3 font-mono text-xs text-ink">expected = p × fees_yes + (1 − p) × fees_no</p>
        <p>
          Volume in both worlds grows the expected number either way: the business earns whichever world happens.
        </p>
      </div>
      <div className="rounded-[14px] border border-line bg-surface p-5 md:p-6">
        <div className="text-sm font-medium text-ink">Try it</div>
        <p className="mt-1 text-xs text-ink-3">An example with numbers you choose.</p>
        <div className="mt-5 grid grid-cols-2 gap-4">
          <label className="block text-xs text-ink-2">
            <span className="flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-yes" aria-hidden="true" />
              Fees in the YES world
            </span>
            <input inputMode="decimal" value={fy} onChange={(ev) => setFy(ev.target.value.replace(/[^0-9.]/g, ""))} className={`${inCls} mt-1.5`} />
          </label>
          <label className="block text-xs text-ink-2">
            <span className="flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-no" aria-hidden="true" />
              Fees in the NO world
            </span>
            <input inputMode="decimal" value={fn} onChange={(ev) => setFn(ev.target.value.replace(/[^0-9.]/g, ""))} className={`${inCls} mt-1.5`} />
          </label>
        </div>
        <label htmlFor="why-p" className="mt-5 flex items-baseline justify-between text-xs text-ink-2">
          <span>Odds of YES</span>
          <span className="num text-sm text-ink">{odds(p)}</span>
        </label>
        <input
          id="why-p"
          type="range"
          min={0}
          max={100}
          value={Math.round(p * 100)}
          onChange={(ev) => setP(Number(ev.target.value) / 100)}
          className="range mt-1"
          style={{ ["--accent" as string]: "var(--yes)", ["--fill" as string]: `${p * 100}%` }}
        />
        <dl className="num mt-5 flex flex-col gap-2 border-t border-line pt-4 text-sm">
          <div className="flex justify-between">
            <dt className="text-ink-2">If YES happens</dt>
            <dd className="text-ink">{usd(a, 2)}</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-ink-2">If NO happens</dt>
            <dd className="text-ink">{usd(b, 2)}</dd>
          </div>
          <div className="flex justify-between">
            <dt className="font-medium text-ink">Expected revenue</dt>
            <dd className="text-base font-semibold text-ink">{usd(e, 2)}</dd>
          </div>
          <div className="flex justify-between text-xs">
            <dt className="text-ink-3">Vault 70%, protocol 20%, creator 10%</dt>
            <dd className="text-ink-2">
              {usd(e * FEE_SPLIT.vault, 2)}, {usd(e * FEE_SPLIT.protocol, 2)}, {usd(e * FEE_SPLIT.creator, 2)}
            </dd>
          </div>
        </dl>
      </div>
    </div>
  );
}


function BotsNote() {
  const { mode } = useData();
  if (mode === "mock") return null;
  return (
    <p className="mt-4 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-3">
      <BotTag />
      <span>
        House market makers quote these markets from a published model. Their wallets carry a bot tag, and{" "}
        <a href="#leaderboard" className="link">
          Hide bots
        </a>{" "}
        removes them from the leaderboard and activity.
      </span>
    </p>
  );
}

function Leaderboard() {
  const bots = useBots();
  const [hide, setHide] = useHideBots();
  const { data, error } = useIndexed((ix) => ix.leaderboard({ limit: 100 }), [], 30_000);
  // the leaderboard rows carry their own bot flag and name; merge them with /bots so every bot is labelled
  const known = useMemo(() => {
    const m = new Map(bots);
    for (const r of data ?? []) if (r.bot && !m.has(r.owner)) m.set(r.owner, { address: r.owner, name: r.name || "Bot", style: "", blurb: "An automated wallet run by If Only.", bot: true });
    return m;
  }, [bots, data]);
  const rows = useMemo(() => (data ?? []).filter((r) => !hide || !known.has(r.owner)).slice(0, 20), [data, hide, known]);
  const people = (data ?? []).filter((r) => !known.has(r.owner)).length;
  return (
    <Section
      id="leaderboard"
      title="Leaderboard"
      lede="Wallets by lifetime volume across every event, the odds pools and Reality. P&L is realised: closed trades, liquidations and landings."
      aside={<HideBotsToggle hide={hide} onChange={setHide} />}
    >
      <div className="overflow-hidden rounded-[14px] border border-line bg-surface">
        <div className="hidden grid-cols-[28px_minmax(0,1fr)_96px_64px_80px_96px_56px] gap-4 border-b border-line px-6 py-3 text-xs text-ink-2 lg:grid">
          <span>#</span>
          <span>Wallet</span>
          <span className="text-right">Volume</span>
          <span className="text-right">Trades</span>
          <span className="text-right">Fees paid</span>
          <span className="text-right">Realised P&amp;L</span>
          <span className="text-right">Events</span>
        </div>
        {!data ? (
          error ? (
            <EmptyState title="The leaderboard is not available right now" body={error} />
          ) : (
            <TableSkeleton rows={6} />
          )
        ) : !rows.length ? (
          <EmptyState
            title={hide && data.length ? "No people on the board yet" : "No trades yet"}
            body={hide && data.length ? "Every wallet so far is a bot run by If Only. Turn off Hide bots to see them, or make the first trade yourself." : "Wallets appear here after their first trade."}
          />
        ) : (
          <ol>
            {rows.map((r, i) => (
              <LbRow key={r.owner} r={r} rank={i + 1} bots={known} />
            ))}
          </ol>
        )}
      </div>
      {data && data.length > 0 && (
        <p className="num mt-3 text-xs text-ink-3">
          {data.length.toLocaleString("en-US")} wallets, {people.toLocaleString("en-US")} of them people. Updates every few seconds from the indexer.
        </p>
      )}
    </Section>
  );
}

const plural = (n: number, w: string) => `${n.toLocaleString("en-US")} ${w}${n === 1 ? "" : "s"}`;

function LbRow({ r, rank, bots }: { r: LeaderboardRow; rank: number; bots: Map<string, BotRow> }) {
  const pnl = Math.abs(r.pnl) < 0.005 ? 0 : r.pnl;
  const pnlCls = pnl > 0 ? "text-up" : pnl < 0 ? "text-down" : "text-ink-2";
  return (
    <li className="border-b border-line last:border-b-0">
      <div className="grid grid-cols-[28px_minmax(0,1fr)_auto] items-center gap-3 px-5 py-3.5 lg:grid-cols-[28px_minmax(0,1fr)_96px_64px_80px_96px_56px] lg:gap-4 lg:px-6">
        <span className="num text-xs text-ink-3">{rank}</span>
        <span className="min-w-0">
          <Who address={r.owner} bots={bots} link n={5} className="text-sm" />
          <span className="num mt-0.5 block text-xs text-ink-3 lg:hidden">
            {plural(r.trades, "trade")}, {usd(r.fees, 2)} fees, {plural(r.events, "event")}
          </span>
        </span>
        <span className="num text-right text-sm text-ink">
          {usd(r.volume, 0)}
          <span className={`block text-xs lg:hidden ${pnlCls}`}>{signedUsd(pnl, 2)}</span>
        </span>
        <span className="num hidden text-right text-sm text-ink lg:block">{r.trades.toLocaleString("en-US")}</span>
        <span className="num hidden text-right text-sm text-ink lg:block">{usd(r.fees, 2)}</span>
        <span className={`num hidden text-right text-sm lg:block ${pnlCls}`}>{signedUsd(pnl, 2)}</span>
        <span className="num hidden text-right text-sm text-ink lg:block">{r.events}</span>
      </div>
    </li>
  );
}

function RecentActivity() {
  const { views, now, mode } = useData();
  const bots = useBots();
  const [hide, setHide] = useHideBots();
  const { data, error } = useIndexed((ix) => ix.activity({ limit: 120 }), [], 10_000);
  const names = useMemo(() => new Map(views.map((v) => [v.event.id, v.event.id === 0 ? "Reality" : v.event.question])), [views]);
  const rows = useMemo(() => (data ?? []).filter((r) => (!hide || !bots.has(r.owner)) && names.has(r.eventId)).slice(0, 20), [data, hide, bots, names]);
  return (
    <Section
      id="activity"
      title="Recent activity"
      lede="The newest trades, odds swaps, splits and landings across every listed event, straight from devnet."
      aside={<HideBotsToggle hide={hide} onChange={setHide} />}
    >
      <div className="overflow-hidden rounded-[14px] border border-line bg-surface">
        {!data ? (
          error ? (
            <EmptyState title="Activity is not available right now" body={error} />
          ) : (
            <TableSkeleton rows={6} />
          )
        ) : !rows.length ? (
          <EmptyState
            title={hide && data.length ? "Only bots have traded recently" : "No activity yet"}
            body={hide && data.length ? "Turn off Hide bots to see market-making activity, or make the first trade yourself." : "Trades appear here as they settle on devnet."}
          />
        ) : (
          <ul className="num divide-y divide-[color:var(--line)] text-sm">
            {rows.map((r) => (
              <ActRow key={r.sig + r.t + r.kind} r={r} now={now} bots={bots} name={names.get(r.eventId) ?? `Event ${r.eventId}`} live={mode === "chain"} />
            ))}
          </ul>
        )}
      </div>
    </Section>
  );
}

function ActRow({ r, now, bots, name, live }: { r: ActivityRow; now: number; bots: Map<string, BotRow>; name: string; live: boolean }) {
  const dotWorld = r.kind === "swap" && r.world !== null ? (r.world === 0 ? 1 : 0) : r.world;
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-5 py-3 md:grid-cols-[72px_minmax(0,1fr)_minmax(0,170px)_90px_auto] md:gap-4 md:px-6 lg:grid-cols-[72px_minmax(0,1.1fr)_minmax(0,1fr)_minmax(0,180px)_90px_auto]">
      <span className="text-xs text-ink-3 max-md:hidden">{ago(Math.max(0, now - r.t))}</span>
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="flex min-w-0 items-center gap-2 text-ink">
          {dotWorld !== null && <span aria-hidden="true" className={`h-1.5 w-1.5 shrink-0 rounded-full ${dotWorld === 0 ? "bg-yes" : "bg-no"}`} />}
          <span className="truncate">{activityLabel(r)}</span>
        </span>
        <span className="truncate text-xs text-ink-3 lg:hidden">{name}</span>
        <Who address={r.owner} bots={bots} className="text-xs md:hidden" />
      </span>
      <Link href={`/trade/${r.eventId}`} className="truncate text-xs text-ink-2 hover:text-ink max-lg:hidden" title={name}>
        {name}
      </Link>
      <Who address={r.owner} bots={bots} link={live} className="text-sm max-md:hidden" />
      <span className="text-right text-ink">{usd(r.notional, 0)}</span>
      {live ? (
        <a href={explorerTx(r.sig)} target="_blank" rel="noreferrer" className="font-mono text-xs text-ink-3 hover:text-ink max-md:hidden" aria-label="View the transaction">
          {r.sig.slice(0, 4)}…
        </a>
      ) : (
        <span className="max-md:hidden" />
      )}
    </li>
  );
}

function BotsSection() {
  const { mode } = useData();
  const { data } = useIndexed((ix) => ix.bots(), [], 10 * 60_000);
  if (mode === "mock" || !data || !data.length) return null;
  return (
    <Section id="bots" title="The bots" lede="House market makers quote every market from a published model so there is always a price. Each wallet is listed here and tagged wherever it appears.">
      <ul className="grid gap-px overflow-hidden rounded-[14px] border border-line bg-line sm:grid-cols-2 lg:grid-cols-4">
        {data.map((b) => (
          <li key={b.address} className="min-w-0 bg-surface px-5 py-4">
            <div className="flex items-center gap-2">
              <span className="truncate text-sm font-medium text-ink">{b.name}</span>
              <BotTag />
            </div>
            <p className="mt-1.5 text-xs leading-5 text-ink-2">{b.blurb}</p>
            <div className="mt-2">
              <Who address={b.address} bots={new Map()} link n={5} />
            </div>
          </li>
        ))}
      </ul>
    </Section>
  );
}

/** Where the fee balances sit on chain, each linked to the explorer. */
function Ledgers() {
  const { snapshot, mode } = useData();
  if (mode === "mock" || !snapshot) return null;
  let vault: string | null = null;
  try {
    vault = PublicKey.findProgramAddressSync([new TextEncoder().encode("vault")], new PublicKey(snapshot.programId))[0].toBase58();
  } catch {}
  const items: { k: string; a: string | null; note: string }[] = [
    { k: "Protocol fee recipient", a: snapshot.config.protocol, note: "Claims the 20% protocol share from each event's ledgers" },
    { k: "World Vault account", a: vault, note: "Shares, free USDC, allocations and fees earned" },
    { k: "Practice USDC mint", a: snapshot.config.usdcMint, note: "Token-2022" },
  ];
  return (
    <dl className="mt-6 grid gap-px overflow-hidden rounded-[14px] border border-line bg-line sm:grid-cols-3">
      {items.map((it) => (
        <div key={it.k} className="min-w-0 bg-surface px-4 py-3.5 md:px-6">
          <dt className="text-xs text-ink-2">{it.k}</dt>
          <dd className="mt-1 truncate">
            {it.a ? (
              <a href={explorerAddr(it.a)} target="_blank" rel="noreferrer" className="link font-mono text-xs">
                {it.a.slice(0, 6)}…{it.a.slice(-6)}
              </a>
            ) : (
              "—"
            )}
          </dd>
          <dd className="mt-0.5 truncate text-xs text-ink-3">{it.note}</dd>
        </div>
      ))}
    </dl>
  );
}
