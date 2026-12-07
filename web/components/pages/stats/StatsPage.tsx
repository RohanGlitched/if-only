"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useData } from "@/components/data/DataProvider";
import { EmptyState, Segmented, Term } from "@/components/ui/primitives";
import { FEE_SPLIT } from "@/lib/math/perp";
import { ago, compactUsd, odds, signedUsd, usd } from "@/lib/format";
import type { ActivityRow, BotRow, LeaderboardRow, StatsPoint } from "@/lib/data/indexer";
import { BotTag, HideBotsToggle, useBots, useHideBots, Who } from "@/components/data/Bots";
import { explorerTx } from "@/components/ui/Toast";
import { PublicKey } from "@solana/web3.js";
import { activityLabel } from "@/lib/eventText";
import { PreviewNote, TableSkeleton, useIndexed } from "../common";
import { Header, HeroFigures, Sect as Section, Shell, SplitBar, Surface, WorldName } from "./kit";
import { TEAM_CUT_SHORT } from "@/lib/copy";
import { RELAYER_PAYS_RENT } from "@/lib/data/rent";
import { useStatsSummary } from "@/lib/statsSummary";
import { LABEL, TIP, useProof } from "@/lib/proof";
import { explorerAddr } from "@/components/ui/Toast";
import { FeesChart, FeesLegend, VolumeChart } from "./charts";
import { botBlurb } from "@/lib/botBlurbs";
import { houseShareFromLeaderboard, houseShareText, type HouseShare } from "@/lib/houseShare";

type Range = "48h" | "30d";

const TIPS = {
  volume: "Dollar value traded across both worlds of every event, the odds pools and Reality perps.",
  feesYes: "Fees paid inside YES worlds. They count only for events where YES happens.",
  feesNo: "Fees paid inside NO worlds. They count only for events where NO happens.",
  feesReality: "Fees from Reality perps. Reality already happened, so these are final.",
  expected: "p × fees in YES worlds + (1 − p) × fees in NO worlds, summed over events, plus Reality fees. This is the fee income the business expects to keep.",
  creator: "Event creators earn 10% of their event's fees. Today the If Only team creates every event, so this share goes to the team.",
  outside: "Distinct wallets that traded at least once and are not one of our labelled market-making bots. Many of these are our own test runs and judges' practice wallets.",
  peopleSplit:
    "Distinct wallets that traded at least once and are neither one of our labelled market-making bots nor one of the team's own test wallets. Both of those are labelled in the indexer and counted apart.",
  protocol: "The protocol keeps 20% of fees. The World Vault keeps 70%.",
  traders: "Wallets with an account in at least one event.",
};

export function StatsPage() {
  const { views, snapshot, now } = useData();
  const [range, setRange] = useState<Range>("48h");
  const bucket = range === "48h" ? "1h" : "1d";
  const span = range === "48h" ? 48 * 3600 : 30 * 86400;
  const hourKey = Math.floor((now || 0) / 3600);
  const { data: rawSeries, error } = useIndexed(
    (ix) => (now ? ix.stats({ bucket, fromSec: now - span, toSec: now }) : Promise.resolve(null as unknown as StatsPoint[])),
    [bucket, span, hourKey, !!now],
    60_000,
  );
  // the range starts at the first bucket with data, and quiet buckets after it count as zero, so a few points read as a timeline
  const series = useMemo(() => (rawSeries ? densify(rawSeries, bucket === "1h" ? 3600 : 86400, hourKey * 3600) : rawSeries), [rawSeries, bucket, hourKey]);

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
    <Shell>
      <Header
        title="Stats and revenue"
        lede="What trades, what it earns, and who earns it."
      />

      {!snapshot ? (
        <div className="skeleton mt-14 h-[220px] rounded-[12px]" />
      ) : (
        <section id="overview" data-rail="Overview" aria-labelledby="overview-h" className="scroll-mt-24">
          <h2 id="overview-h" className="sr-only">
            Overview
          </h2>
          <HeroFigures
            lead={{ label: <Term tip={TIP.feesWeighted}>{LABEL.feesWeighted}</Term>, value: proof ? usd(proof.fees.weighted, 2) : "—", sub: "By each world's odds" }}
            rest={[
              { label: <Term tip={TIP.protocol}>{LABEL.protocol}</Term>, value: proof ? usd(proof.fees.protocol, 2) : "—", sub: `${proof?.split.protocol ?? 20}%, odds-weighted` },
              { label: <Term tip={TIP.volume}>{LABEL.volume}</Term>, value: proof ? compactUsd(proof.volume) : "—", sub: `${n} events and Reality` },
              proof?.wallets?.split
                ? {
                    label: <Term tip={TIPS.peopleSplit}>People who traded</Term>,
                    value: (
                      <>
                        {proof.wallets.split.outside.toLocaleString("en-US")}
                        {proof.wallets.split.outsideVolume !== null && <span className="ml-[0.3em] text-[0.55em] text-ink-2">{compactUsd(proof.wallets.split.outsideVolume)} volume</span>}
                      </>
                    ),
                    sub: `Plus ${proof.wallets.split.bots ?? proof.wallets.bots} house bots${proof.wallets.split.team !== null ? ` and ${proof.wallets.split.team} team test wallets` : ""}`,
                  }
                : {
                    label: <Term tip={TIPS.outside}>Wallets other than our bots</Term>,
                    value: proof?.wallets ? proof.wallets.people.toLocaleString("en-US") : "—",
                    sub: proof?.wallets ? `Of ${proof.wallets.total}, ${proof.wallets.bots} house bots` : "From the indexer",
                  },
            ]}
          />
          {proof && <WorldFees yes={proof.fees.yes} no={proof.fees.no} reality={proof.fees.reality} />}
          {proof && <FeeSplit vault={proof.fees.vault} protocol={proof.fees.protocol} creator={proof.fees.creator} split={proof.split} />}
          <PreviewNote />
          <HouseShareLine />
          <BotsNote />
          <Ledgers />
        </section>
      )}

      <UnitEconomics />

      <Section
        id="fees"
        rail="Fees"
        title="Fees by world"
        lede="Per period, stacked by the world they were paid in."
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
        <Surface className="p-5 md:p-7">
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
        </Surface>
      </Section>

      <Section id="volume" rail="Volume" title="Volume" lede="Per period, across events, odds pools and Reality.">
        <Surface className="p-5 md:p-7">
          {seriesTotals && (
            <div className="num mb-6 flex flex-wrap items-baseline gap-x-10 gap-y-2">
              <span className="flex items-baseline gap-2">
                <span className="display-num text-[25px] text-ink md:text-[31px]">{usd(seriesTotals.volume, 0)}</span>
                <span className="text-sm text-ink-2">
                  <Term tip="History includes early test events that are no longer listed, so it can run a little above the total at the top.">traded</Term>
                </span>
              </span>
              <span className="flex items-baseline gap-2">
                <span className="display-num text-[25px] text-ink md:text-[31px]">{seriesTotals.trades.toLocaleString("en-US")}</span>
                <span className="text-sm text-ink-2">trades</span>
              </span>
            </div>
          )}
          {series ? series.length ? <VolumeChart points={series} bucket={bucket} /> : <EmptyState title="No volume in this range yet" /> : <div className="skeleton h-[220px]" />}
        </Surface>
      </Section>

      <Section id="by-event" rail="By event" title="Revenue by event" lede="Fees in both worlds, weighted by today's odds.">
        <Surface>
          <div className="hidden grid-cols-[minmax(0,1fr)_240px_80px_120px_110px] gap-6 border-b border-line px-6 py-3 text-xs text-ink-2 lg:grid">
            <span>Event</span>
            <span>Fees, YES and NO</span>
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
                      className="grid gap-3 px-5 py-4 transition-colors hover:bg-[color:color-mix(in_srgb,var(--raised)_60%,transparent)] lg:grid-cols-[minmax(0,1fr)_240px_80px_120px_110px] lg:items-center lg:gap-6 lg:px-6"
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
                      <div className="num min-w-0">
                        <div className="mb-2 flex justify-between gap-3 text-xs">
                          <span className={!open && v.event.outcome !== 0 ? "text-ink-3 line-through decoration-[color:var(--line-2)]" : "text-yes-ink"}>
                            <span className="lg:hidden">Fees, YES </span>
                            {usd(v.feesYes, 0)}
                          </span>
                          <span className={!open && v.event.outcome !== 1 ? "text-ink-3 line-through decoration-[color:var(--line-2)]" : "text-no-ink"}>
                            <span className="lg:hidden">Fees, NO </span>
                            {usd(v.feesNo, 0)}
                          </span>
                        </div>
                        <SplitBar yes={v.feesYes} no={v.feesNo} height={4} dimYes={!open && v.event.outcome !== 0} dimNo={!open && v.event.outcome !== 1} label={`Fees: YES world ${usd(v.feesYes, 0)}, NO world ${usd(v.feesNo, 0)}`} />
                      </div>
                      <div className="num grid grid-cols-3 gap-3 text-sm lg:contents">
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
        </Surface>
      </Section>

      <Leaderboard />

      <RecentActivity />

      <BotsSection />

      <Section id="why" rail="Why weighted" title="Why revenue is weighted by odds" lede="A fee lives in its world. If that world doesn't happen, the fee is void.">
        <WhyWeighted />
      </Section>
    </Shell>
  );
}

/** The fees booked so far, as one split: Reality (final), then the YES worlds and the NO worlds, the seam between them. */
function WorldFees({ yes, no, reality }: { yes: number; no: number; reality: number }) {
  const t = yes + no + reality;
  if (!(t > 0)) return null;
  return (
    <figure className="mt-10" aria-label={`Fees booked: Reality ${usd(reality, 2)}, YES worlds ${usd(yes, 2)}, NO worlds ${usd(no, 2)}`}>
      <figcaption className="num mb-3 grid grid-cols-1 gap-1.5 text-sm sm:grid-cols-3 sm:items-baseline sm:gap-4">
        <span className="flex items-center gap-2 text-ink-2">
          <span aria-hidden="true" className="h-2 w-2 rounded-full bg-ink-3" />
          Reality <span className="text-ink">{usd(reality, 2)}</span>
        </span>
        <span className="sm:justify-self-center">
          <WorldName w={0}>
            YES worlds <span className="text-ink">{usd(yes, 2)}</span>
          </WorldName>
        </span>
        <span className="sm:justify-self-end sm:text-right">
          <WorldName w={1}>
            NO worlds <span className="text-ink">{usd(no, 2)}</span>
          </WorldName>
        </span>
      </figcaption>
      <SplitBar yes={yes} no={no} reality={reality} height={10} />
    </figure>
  );
}

/** Fills empty buckets with zeros from the first point to `until`, when the points sit on bucket boundaries. */
function densify(points: StatsPoint[], step: number, until: number): StatsPoint[] {
  if (points.length < 2 || points.some((p) => p.t % step !== 0)) return points;
  const by = new Map(points.map((p) => [p.t, p]));
  const out: StatsPoint[] = [];
  const end = Math.max(points[points.length - 1].t, Math.floor(until / step) * step);
  if ((end - points[0].t) / step > 1000) return points;
  for (let t = points[0].t; t <= end; t += step) out.push(by.get(t) ?? { t, feesYes: 0, feesNo: 0, feesReality: 0, volume: 0, trades: 0, wallets: 0 });
  return out;
}

function Cell({ label, v, strong, dim, dot }: { label: string; v: string; strong?: boolean; dim?: boolean; dot?: "yes" | "no" }) {
  return (
    <div className="min-w-0 lg:text-right">
      <div className="text-xs text-ink-3 lg:hidden">{label}</div>
      <div className={`flex items-center gap-1.5 truncate lg:justify-end ${strong ? "font-semibold text-ink" : dim ? "text-ink-3 line-through decoration-[color:var(--line-2)]" : v === "YES" ? "font-medium text-yes-ink" : v === "NO" ? "font-medium text-no-ink" : "text-ink"}`}>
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
        <p className="rounded-[8px] border border-line bg-[color:color-mix(in_srgb,var(--raised)_60%,transparent)] px-4 py-3 font-mono text-xs text-ink">expected = p × fees_yes + (1 − p) × fees_no</p>
        <p>YES-world fees are paid in YES dollars, NO-world fees in NO dollars. Only the world that happens turns into USDC, so before resolution the honest estimate is weighted by the pool&apos;s live odds.</p>
        <p>Volume in either world grows it: the business earns whichever world happens.</p>
      </div>
      <Surface className="p-5 md:p-7">
        <div className="text-sm font-medium text-ink">Try it</div>
        <p className="mt-1 text-xs text-ink-3">Your numbers.</p>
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
        <div className="mt-5">
          <div className="relative flex h-16 overflow-hidden rounded-[8px] border border-line">
            <div className="relative flex min-w-0 items-end px-3 pb-2 transition-[width] duration-300" style={{ width: `${p * 100}%` }}>
              <span aria-hidden="true" className="absolute inset-0" style={{ background: "radial-gradient(140% 140% at 0% 50%, var(--yes-glow), transparent 75%)" }} />
              <span className="num relative truncate text-xs text-yes-ink">{p > 0.12 ? usd(a, 0) : ""}</span>
            </div>
            <span aria-hidden="true" className="w-[2px] shrink-0 bg-ink shadow-[0_0_10px_color-mix(in_srgb,var(--ink)_50%,transparent)]" />
            <div className="relative flex min-w-0 flex-1 items-end justify-end px-3 pb-2">
              <span aria-hidden="true" className="absolute inset-0" style={{ background: "radial-gradient(140% 140% at 100% 50%, var(--no-glow), transparent 75%)" }} />
              <span className="num relative truncate text-xs text-no-ink">{p < 0.88 ? usd(b, 0) : ""}</span>
            </div>
          </div>
          <p className="mt-2 text-xs text-ink-3">The seam sits at the odds.</p>
        </div>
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
            <dd className="display-num text-[25px] text-ink">{usd(e, 2)}</dd>
          </div>
          <div className="flex justify-between text-xs">
            <dt className="text-ink-3">Vault 70%, protocol 20%, creator 10%</dt>
            <dd className="text-ink-2">
              {usd(e * FEE_SPLIT.vault, 2)}, {usd(e * FEE_SPLIT.protocol, 2)}, {usd(e * FEE_SPLIT.creator, 2)}
            </dd>
          </div>
        </dl>
      </Surface>
    </div>
  );
}


/** The 70/20/10 split as one bar, with each share's odds-weighted fees. The team-cut fact sits in the tooltip. */
function FeeSplit({ vault, protocol, creator, split }: { vault: number; protocol: number; creator: number; split: { vault: number; protocol: number; creator: number } }) {
  const parts = [
    { k: LABEL.vault, tip: TIP.vault, v: vault, w: split.vault, cls: "bg-ink" },
    { k: LABEL.protocol, tip: `${TIP.protocol} ${TEAM_CUT_SHORT}`, v: protocol, w: split.protocol, cls: "bg-ink-2" },
    { k: LABEL.creator, tip: `${TIP.creator} ${TEAM_CUT_SHORT}`, v: creator, w: split.creator, cls: "bg-ink-3" },
  ];
  return (
    <figure className="mt-8" aria-label={`Fee split: vault ${split.vault}%, protocol ${split.protocol}%, creator ${split.creator}%`}>
      <div className="flex h-2 w-full gap-[2px] overflow-hidden rounded-full" aria-hidden="true">
        {parts.map((p) => (
          <span key={p.k} className={`h-full ${p.cls}`} style={{ width: `${p.w}%` }} />
        ))}
      </div>
      <dl className="mt-3 grid grid-cols-3 gap-3">
        {parts.map((p, i) => (
          <div key={p.k} className={`min-w-0 ${i === 1 ? "text-center" : i === 2 ? "text-right" : ""}`}>
            <dt className="truncate text-xs text-ink-2">
              <span className="num text-ink">{p.w}%</span> <Term tip={p.tip}>{p.k}</Term>
            </dt>
            <dd className="num mt-0.5 text-sm text-ink">{usd(p.v, 2)}</dd>
          </div>
        ))}
      </dl>
    </figure>
  );
}

interface FactsLite {
  generated_at: number;
  relayed_trade: { n: number; fee_lamports: number; signatures: number } | null;
  world_account: { bytes: number; rent_lamports: number } | null;
  land_last: { fee_lamports: number; cu: number; n: number; ts: number } | null;
}

/** Measured network costs from /api/facts (read from devnet, cached five minutes on the server). undefined while loading. */
function useFactsLite(): FactsLite | null | undefined {
  const [f, setF] = useState<FactsLite | null | undefined>(undefined);
  useEffect(() => {
    let stop = false;
    fetch("/api/facts")
      .then((r) => (r.ok ? (r.json() as Promise<FactsLite>) : null))
      .catch(() => null)
      .then((x) => {
        if (!stop) setF(x);
      });
    return () => {
      stop = true;
    };
  }, []);
  return f;
}

const LAMPORTS = 1_000_000_000;

/** What one $1,000 trade earns and costs, end to end, from Config and measured chain costs. */
function UnitEconomics() {
  const { snapshot, now } = useData();
  const f = useFactsLite();
  if (!snapshot) return null;
  const sol = snapshot.oracles.find((o) => o.assetId === 0)?.price ?? 0;
  const c = snapshot.config;
  const size = 1000;
  const fee = (size * c.takerFeeBps) / 10_000;
  const split = c.feeSplit;
  const tot = split.vault + split.protocol + split.creator || 100;
  const solUsd = (lamports: number) => (sol ? `$${((lamports / LAMPORTS) * sol).toFixed(4)}` : null);
  const solAmt = (lamports: number) => `${(lamports / LAMPORTS).toLocaleString("en-US", { maximumFractionDigits: 6 })} SOL`;
  const rt = f?.relayed_trade;
  const wa = f?.world_account;
  const land = f?.land_last;
  const loading = f === undefined;
  const rows: { k: string; v: string; note: string }[] = [
    { k: `Taker fee on a $${size.toLocaleString("en-US")} trade`, v: `$${fee.toFixed(2)}`, note: `${c.takerFeeBps} bps, from Config` },
    {
      k: "Who keeps it",
      v: `$${((fee * split.vault) / tot).toFixed(2)} / $${((fee * split.protocol) / tot).toFixed(2)} / $${((fee * split.creator) / tot).toFixed(2)}`,
      note: `Vault ${split.vault}%, protocol ${split.protocol}%, creator ${split.creator}%; the last two go to the team today`,
    },
    {
      k: "Network fee of a relayed user trade",
      v: rt ? (solUsd(rt.fee_lamports) ?? solAmt(rt.fee_lamports)) : loading ? "…" : "Measured at the next user trade",
      note: rt
        ? `${rt.fee_lamports.toLocaleString("en-US")} lamports, ${rt.signatures} signatures, median of ${rt.n} user trades. The relayer pays it`
        : "Measured from recent two-signature trades",
    },
    {
      k: "Account rent, first trade in an event",
      v: wa ? `${solAmt(wa.rent_lamports)}${sol ? ` (${solUsd(wa.rent_lamports)})` : ""}` : loading ? "…" : "Read on the next refresh",
      note: wa
        ? `One ${wa.bytes}-byte account per event, read from devnet. Refunded when it closes`
        : "Read with getMinimumBalanceForRentExemption",
    },
    {
      k: "Network fee of one landing",
      v: land ? (solUsd(land.fee_lamports) ?? solAmt(land.fee_lamports)) : loading ? "…" : "Measured at the next landing",
      note: land
        ? `${land.fee_lamports.toLocaleString("en-US")} lamports, ${Math.round(land.cu / 1000)}k compute units, ${ago(Math.max(0, (now || land.ts) - land.ts))}`
        : "Landings run in bursts after each resolution",
    },
  ];
  return (
    <Section id="unit" rail="Unit costs" title="What one trade costs and earns" lede="Fees from the program's Config; network costs measured on devnet.">
      <dl className="border-t border-line">
        {rows.map((r) => (
          <div key={r.k} className="grid gap-1 border-b border-line py-4 md:grid-cols-[minmax(0,5fr)_minmax(0,3fr)_minmax(0,7fr)] md:items-baseline md:gap-8 md:py-5">
            <dt className="text-sm text-ink">{r.k}</dt>
            <dd className="display-num text-[20px] text-ink md:text-right">{r.v}</dd>
            <dd className="text-xs text-ink-3">{r.note}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-3 text-xs text-ink-3">
        {RELAYER_PAYS_RENT
          ? "The relayer pays this rent inside the trade (open_account_v2, program v4) and gets it back on close, within hourly budgets, so a trader needs no SOL."
          : "The faucet tops up rent for practice wallets while its hourly budget lasts; past it, a first trade in a new event needs devnet SOL."}{" "}
        Source:{" "}
        <a href="/api/facts" className="link text-ink-2">
          /api/facts
        </a>
        .
      </p>
    </Section>
  );
}

/** "House market makers: X% of volume, Y% of fees", from the indexer summary, else the leaderboard. */
export function HouseShareLine() {
  const { mode } = useData();
  const bots = useBots();
  const { data: board } = useIndexed((ix) => ix.leaderboard({ limit: 200 }), [], 60_000);
  const summary = useStatsSummary(mode === "chain");
  const fromSummary: HouseShare | null = summary?.houseShare ?? null;
  const h = fromSummary ?? (board ? houseShareFromLeaderboard(board, (o) => bots.has(o)) : null);
  if (mode === "mock" || !h) return null;
  return (
    <p className="num mt-4 text-sm text-ink-2">
      {houseShareText(h)}
      <span className="text-xs text-ink-3">. Lifetime.</span>
    </p>
  );
}

function BotsNote() {
  const { mode } = useData();
  if (mode === "mock") return null;
  return (
    <p className="mt-4 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-3">
      <BotTag />
      <span>
        House market makers quote toward a published model.{" "}
        <a href="#leaderboard" className="link">
          Hide bots
        </a>{" "}
        to see everyone else.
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
  const proof = useProof();
  return (
    <Section
      id="leaderboard"
      rail="Leaderboard"
      title="Leaderboard"
      lede={<>By lifetime volume. <Term tip="Closed trades, liquidations and landings.">P&amp;L is realised</Term>.</>}
      aside={<HideBotsToggle hide={hide} onChange={setHide} />}
    >
      <Surface>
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
            title={hide && data.length ? "No wallets other than our bots yet" : "No trades yet"}
            body={hide && data.length ? "Every wallet so far is a bot run by If Only. Turn off Hide bots to see them, or make the first trade yourself." : "Wallets appear here after their first trade."}
          />
        ) : (
          <ol>
            {rows.map((r, i) => (
              <LbRow key={r.owner} r={r} rank={i + 1} bots={known} />
            ))}
          </ol>
        )}
      </Surface>
      {data && data.length > 0 && (
        <p className="num mt-3 text-xs text-ink-3">
          Top {data.length.toLocaleString("en-US")}: {(data.length - people).toLocaleString("en-US")} bots, {people.toLocaleString("en-US")} other wallets
          {proof?.wallets?.source === "summary" ? `, of ${proof.wallets.total.toLocaleString("en-US")} that have traded` : ""}.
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
        <span className={`num text-xs ${rank <= 3 ? "font-semibold text-ink" : "text-ink-3"}`}>{rank}</span>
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
      rail="Activity"
      title="Recent activity"
      lede="Newest trades, swaps, splits and landings, live from devnet."
      aside={<HideBotsToggle hide={hide} onChange={setHide} />}
    >
      <Surface>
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
      </Surface>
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
    <Section id="bots" rail="Bots" title="The bots" lede="So there is always a price. Each is tagged wherever it appears.">
      <ul className="border-t border-line">
        {data.map((b) => (
          <li key={b.address} className="grid gap-2 border-b border-line py-4 md:grid-cols-[minmax(0,3fr)_minmax(0,7fr)_auto] md:items-baseline md:gap-8">
            <div className="flex min-w-0 items-center gap-2">
              <span className="truncate text-[15px] font-semibold text-ink">{b.name}</span>
              <BotTag />
            </div>
            <p className="max-w-[72ch] text-sm leading-[22px] text-ink-2">{botBlurb(b.name, b.blurb)}</p>
            <div className="md:text-right">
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
    { k: "Protocol fee recipient", a: snapshot.config.protocol, note: "Team key, claims the 20% share" },
    { k: "World Vault account", a: vault, note: "Shares, USDC, allocations, fees" },
    { k: "Practice USDC mint", a: snapshot.config.usdcMint, note: "Token-2022" },
  ];
  return (
    <dl className="mt-8 grid border-y border-line sm:grid-cols-3 max-sm:[&>*+*]:border-t sm:[&>*+*]:border-l [&>*]:border-line">
      {items.map((it) => (
        <div key={it.k} className="min-w-0 py-4 sm:px-6 sm:first:pl-0">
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
