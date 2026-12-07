"use client";

import { useEffect, useState } from "react";
import { useData } from "@/components/data/DataProvider";
import { ButtonLink, Segmented, Skeleton, Term } from "@/components/ui/primitives";
import { compactUsd, usd } from "@/lib/format";
import { LABEL, TIP, useProof } from "@/lib/proof";
import { useFacts } from "./WhySolana";
import { TEAM_CUT, PHOENIX_PLANNED, rentLine } from "@/lib/copy";
import { breakEvenAtTake, effectiveTake, feeParams, rentUsd, swapFeeRange } from "@/lib/economics";
import { asModel, referenceDemand, type VenueDemand } from "@/lib/modelView";
import { useStatsSummary } from "@/lib/statsSummary";
import { RELAYER_PAYS_RENT } from "@/lib/data/rent";
import { WhyNowDemand } from "./WhyNowDemand";
import { HouseShareLine } from "@/components/pages/stats/StatsPage";

const SIZES = [100, 1_000, 10_000] as const;
const fmt = (v: number) => (Math.abs(v) < 0.01 && v !== 0 ? `$${v.toFixed(4)}` : usd(v, 2));

function Line({ k, v, sub, strong }: { k: React.ReactNode; v: string; sub?: string; strong?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-t border-line py-3">
      <dt className="min-w-0 text-sm text-ink-2">
        {k}
        {sub && <span className="block text-xs text-ink-3">{sub}</span>}
      </dt>
      <dd className={`num shrink-0 text-right ${strong ? "text-base font-semibold text-ink" : "text-sm text-ink"}`}>{v}</dd>
    </div>
  );
}

const PLAN: { title: string; line: string; body: string }[] = [
  {
    title: "Why now",
    line: "Event days are when perp traders cut risk. Now they can trade the view.",
    body: "Before a Fed decision a view is conditional, and today it has nowhere to go: you either guess the event and the move together, or sit out. Prediction markets made events tradable; If Only makes the move after the event tradable too.",
  },
  {
    title: "Moat",
    line: "Conditional price history and liquidity that deepen with every event.",
    body: "Code can be copied. What compounds: a growing history of conditional prices (SOL if the Fed hikes) that gets deeper with every event; vault and catalogue liquidity that deepen together; and the SDK inside other venues, which routes their flow here.",
  },
  {
    title: "Go to market",
    line: "Macro events first, 20-minute price events for daily use.",
    body: "Scheduled macro events first (FOMC, CPI, payrolls), with 20-minute price events for daily use. Distribution through Solflare in-wallet browsing, Event Impact embeds for media and agents that link back, and, as a next step, the SDK inside other venues. " + PHOENIX_PLANNED,
  },
  {
    title: "Next 90 days",
    line: "Audit, multisig, a capped mainnet beta.",
    body: "An external audit and a multisig upgrade authority. A mainnet beta with a capped vault. Vault hedging on a perp venue. Public event listings behind an optimistic resolver with a dispute window. One-tap trades as Solana Actions.",
  },
];

export function Business() {
  const { snapshot, mode } = useData();
  const proof = useProof();
  const facts = useFacts();
  const cfg = snapshot?.config;
  const split = cfg?.feeSplit ?? { vault: 70, protocol: 20, creator: 10 };
  const taker = cfg?.takerFeeBps ?? 6;
  const swapFee = swapFeeRange(cfg);
  const sol = snapshot?.oracles.find((o) => o.assetId === 0)?.price;
  const [size, setSize] = useState<(typeof SIZES)[number]>(1_000);

  const fee = (size * taker) / 10_000;
  const relayed = facts?.relayed_trade ?? null;
  const lamports = relayed?.fee_lamports ?? facts?.by_kind.Trade?.fee_lamports ?? facts?.fee_lamports_median ?? null;
  const rent = rentUsd(facts?.world_account?.rent_lamports, sol);
  const net = lamports != null && sol ? (lamports / 1e9) * sol : null;
  const protocol = (fee * split.protocol) / 100;

  return (
    <section id="business" data-rail="Business" aria-labelledby="business-title" className="border-t border-line">
      <BreakEvenBand />
      <div className="mx-auto max-w-[1280px] px-4 pt-16 pb-20 md:px-6 md:pt-20 md:pb-28">
      <div className="mb-12 flex flex-col gap-6 md:mb-14 md:flex-row md:items-end md:justify-between">
        <figure className="w-full max-w-[560px]" aria-label={`Every fee splits ${split.vault}% to the World Vault, ${split.protocol}% to the protocol, ${split.creator}% to the creator`}>
          <figcaption className="text-sm text-ink-2">
            Every fee, split on chain. <Term tip="No token and no emissions. The protocol's share carries no market risk.">No token.</Term>
          </figcaption>
          <div className="mt-3 flex h-9 w-full gap-[3px] overflow-hidden rounded-[8px] text-xs font-semibold">
            <span className="flex items-center bg-ink px-3 text-bg" style={{ width: `${split.vault}%` }}>
              <span className="num">{split.vault}%</span>&nbsp;<span className="font-normal opacity-80 max-sm:hidden">World Vault</span>
            </span>
            <span className="flex items-center bg-ink-2 px-2 text-bg" style={{ width: `${split.protocol}%` }}>
              <span className="num">{split.protocol}%</span>
            </span>
            <span className="flex flex-1 items-center bg-ink-3 px-2 text-bg">
              <span className="num">{split.creator}%</span>
            </span>
          </div>
          <div className="mt-1.5 flex text-xs text-ink-3">
            <span style={{ width: `${split.vault}%` }} className="sm:invisible">World Vault</span>
            <span style={{ width: `${split.protocol}%` }}>Protocol</span>
            <span className="flex-1">Creator</span>
          </div>
        </figure>
        <ButtonLink href="/stats" variant="secondary" size="sm">
          Open the stats
        </ButtonLink>
      </div>
      <div className="grid gap-14 lg:grid-cols-[minmax(0,6fr)_minmax(0,6fr)] lg:gap-20">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-base font-semibold text-ink">One trade</h3>
            <Segmented
              label="Trade size"
              size="sm"
              value={size}
              onChange={setSize}
              options={SIZES.map((s) => ({ value: s, label: `$${s.toLocaleString("en-US")}` }))}
            />
          </div>
          <dl className="mt-5 border-b border-line">
            <Line k={`A ${usd(size, 0)} branch trade pays`} sub={`${taker} bps taker fee`} v={fmt(fee)} strong />
            <Line k={`World Vault, ${split.vault}%`} v={fmt((fee * split.vault) / 100)} />
            <Line k={`Protocol, ${split.protocol}%`} v={fmt(protocol)} />
            <Line k={`Event creator, ${split.creator}%`} v={fmt((fee * split.creator) / 100)} />
            <Line
              k="Network cost, paid by the relayer"
              sub={lamports != null ? `${lamports.toLocaleString("en-US")} lamports, ${relayed ? `median of ${relayed.n} relayed trades` : "recent median"}` : "Measured"}
              v={net != null ? fmt(net) : "—"}
            />
            <Line k="Protocol keeps, after network cost" v={net != null ? `$${(protocol - net).toFixed(4)}` : fmt(protocol)} strong />
            {rent && (
              <Line
                k="First trade in an event: account rent"
                sub={RELAYER_PAYS_RENT ? "Paid by the relayer, refunded on close" : "Refunded on close"}
                v={`${rent.sol.toFixed(4)} SOL${rent.usd !== null ? ` (${fmt(rent.usd)})` : ""}`}
              />
            )}
          </dl>
          <details className="group mt-4">
            <summary className="cursor-pointer list-none text-xs text-ink-2 transition-colors hover:text-ink [&::-webkit-details-marker]:hidden">
              Swap fees and rent <span aria-hidden="true" className="inline-block transition-transform group-open:rotate-90">›</span>
            </summary>
            <p className="mt-2 text-xs leading-[18px] text-ink-3">
            A {usd(size, 0)} odds swap pays {fmt((size * swapFee.open) / 10_000)} ({swapFee.open} bps) when its pool opens
            {swapFee.max > swapFee.open ? `, rising toward ${fmt((size * swapFee.max) / 10_000)} (a ${Math.round(swapFee.max)} bps cap) on macro events; price events stop swaps earlier, at about ${fmt((size * (swapFee.open + (swapFee.max - swapFee.open) * 0.75)) / 10_000)} (${Math.round(swapFee.open + (swapFee.max - swapFee.open) * 0.75)} bps)` : ""}, split the same way. A fee is booked in the world where it is paid and becomes USDC only if that world happens, which is why live revenue is
            counted odds-weighted. {TEAM_CUT} {rentLine(rent?.sol ?? null, rent?.usd ?? null, RELAYER_PAYS_RENT)}
          </p>
          </details>
        </div>

        <div className="min-w-0">
          <div className="flex items-center justify-between gap-4">
            <h3 className="text-base font-semibold text-ink">Live from devnet</h3>
            <span className="text-xs text-ink-3">{mode === "chain" ? "Practice USDC" : "Preview data"}</span>
          </div>
          <div className="mt-5">
            <div className="text-sm text-ink-2">
              <Term tip={TIP.feesWeighted}>{LABEL.feesWeighted}</Term>
            </div>
            {proof ? <div className="display-num mt-1 text-[31px] text-ink">{usd(proof.fees.weighted, 2)}</div> : <Skeleton className="mt-2 h-10 w-48" />}
          </div>
          <dl className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-3 sm:gap-4">
            {[
              { k: LABEL.protocol, tip: TIP.protocol, v: proof?.fees.protocol, dot: "bg-ink-2" },
              { k: LABEL.vault, tip: TIP.vault, v: proof?.fees.vault, dot: "bg-ink" },
              { k: LABEL.creator, tip: TIP.creator, v: proof?.fees.creator, dot: "bg-ink-3" },
            ].map((r) => (
              <div key={r.k} className="flex min-w-0 items-baseline justify-between gap-3 sm:block">
                <dt className="flex items-center gap-2 text-xs text-ink-2">
                  <span className={`h-2 w-2 shrink-0 rounded-full ${r.dot}`} aria-hidden="true" />
                  <Term tip={r.tip}>{r.k}</Term>
                </dt>
                <dd className="num text-base font-medium text-ink sm:mt-1">{r.v != null ? usd(r.v, 2) : <Skeleton className="h-6 w-16" />}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-6 text-xs leading-[18px] text-ink-3">Mostly house market-maker volume: proof the split works on chain.</p>
          <HouseShareLine />
        </div>
      </div>

      <div className="mt-16 grid gap-10 border-t border-line pt-10 md:grid-cols-2 md:gap-x-16 lg:grid-cols-4 lg:gap-x-10">
        {PLAN.map((c) => (
          <div key={c.title} className="min-w-0">
            <h3 className="text-base font-semibold text-ink">{c.title}</h3>
            <p className="mt-2 text-sm leading-[22px] text-pretty text-ink-2">{c.line}</p>
            <details className="group mt-2">
              <summary className="cursor-pointer list-none text-xs text-ink-3 transition-colors hover:text-ink [&::-webkit-details-marker]:hidden">
                Learn more <span aria-hidden="true" className="inline-block transition-transform group-open:rotate-90">›</span>
              </summary>
              <p className="mt-2 text-xs leading-[18px] text-ink-2">{c.body}</p>
              {c.title === "Why now" && <WhyNowDemand />}
            </details>
          </div>
        ))}
      </div>
      </div>
    </section>
  );
}

const EXAMPLE_MONTHLY = 25_000;

/** Kalshi and Polymarket volume for the open macro questions, from the published model's reference inputs. */
function useVenueDemand(): { question: string; venues: VenueDemand[]; day: number }[] {
  const { views } = useData();
  const ids = views
    .filter((v) => v.event.kind === "manual" && v.event.status === "open")
    .map((v) => v.event.id)
    .slice(0, 3)
    .join(",");
  const [rows, setRows] = useState<{ question: string; venues: VenueDemand[]; day: number }[]>([]);
  useEffect(() => {
    if (!ids) return;
    let stop = false;
    Promise.all(
      ids.split(",").map((id) =>
        fetch(`/api/indexer/model?event=${id}`)
          .then((r) => (r.ok ? r.json() : null))
          .then((j) => {
            const venues = referenceDemand(asModel(j)).filter((v) => v.volume24h !== null && v.volume24h > 0);
            return { question: (j?.model?.question as string | undefined) ?? "", venues, day: venues.reduce((a, v) => a + (v.volume24h ?? 0), 0) };
          })
          .catch(() => ({ question: "", venues: [] as VenueDemand[], day: 0 })),
      ),
    ).then((r) => !stop && setRows(r.filter((x) => x.day > 0).sort((a, b) => b.day - a.day)));
    return () => {
      stop = true;
    };
  }, [ids]);
  return rows;
}

const bpsText = (b: number) => `${b.toFixed(b < 10 ? 1 : 0)} bps`;

/**
 * The section's opener: break-even volume from the take that actually settles (odds-weighted fees over reported
 * volume, live), against a monthly cost the visitor types, next to what the same macro questions trade elsewhere today.
 */
function BreakEvenBand() {
  const { snapshot } = useData();
  const proof = useProof();
  const facts = useFacts();
  const summary = useStatsSummary();
  const demand = useVenueDemand();
  const [cost, setCost] = useState(EXAMPLE_MONTHLY.toLocaleString("en-US"));
  const monthly = Math.max(0, Number(cost.replace(/[^0-9.]/g, "")) || 0);
  const p = feeParams(snapshot?.config);
  const take = proof ? effectiveTake(proof.fees.weighted, proof.volume, p) : null;
  const sol = snapshot?.oracles.find((o) => o.assetId === 0)?.price ?? 0;
  const lamports = facts?.relayed_trade?.fee_lamports ?? facts?.fee_lamports_median ?? 0;
  const avgTrade = summary?.lifetime && summary.lifetime.trades > 0 ? summary.lifetime.volume / summary.lifetime.trades : 1_000;
  const be = take ? breakEvenAtTake(take.teamBps, monthly, avgTrade, lamports, sol) : null;
  const top = demand[0] ?? null;
  const ratio = be && top ? top.day / be : null;
  const isExample = Math.abs(monthly - EXAMPLE_MONTHLY) < 1;

  return (
    <div className="relative overflow-hidden border-b border-line bg-[color:color-mix(in_srgb,var(--surface)_55%,transparent)]">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0" style={{ background: "radial-gradient(40% 90% at 0% 0%, var(--yes-glow), transparent 70%), radial-gradient(40% 90% at 100% 100%, var(--no-glow), transparent 70%)", opacity: 0.6 }} />
      <div className="relative mx-auto grid max-w-[1280px] gap-10 px-4 py-16 md:px-6 md:py-20 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:gap-16">
        <div className="min-w-0">
          <h2 id="business-title" className="display text-[25px] text-balance text-ink md:text-[39px]">
            {be ? (
              <>
                Breaks even at <span className="num">{compactUsd(be)}</span> of volume a day.
              </>
            ) : (
              "Break-even, from the take that actually settles."
            )}
          </h2>
          <p className="mt-4 max-w-[60ch] text-base text-ink-2">
            {take ? (
              <>
                <Term tip="A fee is booked inside a world, and only the world that happens pays out, so the take that counts is odds-weighted, over reported volume.">Take so far</Term>{" "}
                <span className="num font-semibold text-ink">{bpsText(take.bps)}</span>, team keeps{" "}
                <Term tip={`The protocol's ${Math.round(p.split.protocol * 100)}% plus the creator's ${Math.round(p.split.creator * 100)}%, while the team lists every event.`}>
                  <span className="num font-semibold text-ink">{bpsText(take.teamBps)}</span>
                </Term>
                .
              </>
            ) : (
              <Skeleton className="inline-block h-5 w-40 align-middle" />
            )}
          </p>
          {top && (
            <div className="mt-8 max-w-[640px]">
              <p className="text-sm text-ink-2">
                <span className="text-ink">{top.question}</span> traded{" "}
                {top.venues.map((v, i) => (
                  <span key={v.venue}>
                    {i > 0 && " and "}
                    <a href={v.page} target="_blank" rel="noreferrer" className="link num text-ink">
                      {compactUsd(v.volume24h)}
                    </a>{" "}
                    on {v.venue}
                    {v.unit.startsWith("contracts") ? " ($1 contracts)" : ""}
                  </span>
                ))}{" "}
                in the last 24 hours.
                {ratio !== null && ratio >= 1 ? ` That one question is ${ratio >= 10 ? Math.round(ratio) : ratio.toFixed(1)}× the break-even volume.` : ""}
              </p>
              {be && (
                <figure className="mt-4" aria-label={`Break-even ${compactUsd(be)} a day against ${compactUsd(top.day)} traded in 24 hours`}>
                  <DemandBar label="Break-even a day" value={be} max={Math.max(be, top.day)} tone="ink" />
                  <DemandBar label="This question, 24 h elsewhere" value={top.day} max={Math.max(be, top.day)} tone="world" />
                </figure>
              )}
            </div>
          )}
        </div>

        <form className="min-w-0 self-start rounded-[12px] border border-line bg-[color:color-mix(in_srgb,var(--bg)_55%,transparent)] p-5 backdrop-blur-sm md:p-6" onSubmit={(e) => e.preventDefault()} aria-label="Break-even calculator">
          <label htmlFor="be-cost" className="flex items-baseline justify-between gap-3 text-sm">
            <span className="font-medium text-ink">Monthly costs</span>
            <span className="text-xs text-ink-3">{isExample ? "Example figure. Type your own" : "Your figure"}</span>
          </label>
          <div className="mt-2 flex h-14 items-center rounded-[8px] border border-line bg-[color:color-mix(in_srgb,var(--raised)_70%,transparent)] px-4 focus-within:border-line-2">
            <span className="display-num text-[25px] text-ink-3">$</span>
            <input
              id="be-cost"
              inputMode="decimal"
              value={cost}
              onChange={(e) => {
                const digits = e.target.value.replace(/[^0-9]/g, "").slice(0, 10);
                setCost(digits ? Number(digits).toLocaleString("en-US") : "");
              }}
              className="display-num ml-1 h-full w-full bg-transparent text-[25px] text-ink outline-none"
            />
          </div>
          <p className="mt-2 text-xs text-ink-3">People, infra, oracle and RPC. An assumption.</p>
          <dl className="num mt-5 border-t border-line text-sm">
            <BeRow k="Team take per $1,000 traded" v={take ? `$${((take.teamBps / 10_000) * 1000).toFixed(3)}` : "…"} />
            <BeRow k="Network fee per relayed trade" v={lamports && sol ? `$${((lamports / 1e9) * sol).toFixed(4)}` : "…"} sub={`Average trade ${compactUsd(avgTrade)}${summary?.lifetime ? ", lifetime" : ", assumed"}`} />
            <BeRow k="Break-even volume a day" v={be ? compactUsd(be) : monthly === 0 ? "$0" : "…"} strong />
            <BeRow k="Break-even volume a month" v={be ? compactUsd(be * 30) : monthly === 0 ? "$0" : "…"} />
          </dl>
          <p className="mt-4 text-xs leading-[18px] text-ink-3">
            <Term tip="Odds-weighted fees over all volume traded on devnet, read live from the program. It lifts later with an event-day taker fee on macro events and an integrator fee once the SDK ships.">The take is measured live.</Term>
          </p>
        </form>
      </div>
    </div>
  );
}

function BeRow({ k, v, sub, strong }: { k: string; v: string; sub?: string; strong?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-line py-3">
      <dt className="min-w-0 text-ink-2">
        {k}
        {sub && <span className="block text-xs text-ink-3">{sub}</span>}
      </dt>
      <dd className={`shrink-0 text-right ${strong ? "text-base font-semibold text-ink" : "text-ink"}`}>{v}</dd>
    </div>
  );
}

function DemandBar({ label, value, max, tone }: { label: string; value: number; max: number; tone: "ink" | "world" }) {
  const w = max > 0 ? Math.max(1.5, (value / max) * 100) : 0;
  return (
    <div className="mt-2 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 text-xs">
      <span className="text-ink-2">{label}</span>
      <span className="num text-ink">{compactUsd(value)}</span>
      <span className="col-span-2 block h-2 overflow-hidden rounded-full bg-line">
        <span
          className="block h-full rounded-full"
          style={{ width: `${w}%`, background: tone === "ink" ? "var(--ink)" : "linear-gradient(90deg, var(--yes), var(--no))" }}
        />
      </span>
    </div>
  );
}
