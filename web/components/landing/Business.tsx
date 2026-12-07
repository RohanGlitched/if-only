"use client";

import { useState } from "react";
import { LandingSection } from "./Section";
import { useData } from "@/components/data/DataProvider";
import { ButtonLink, Segmented, Skeleton, Term } from "@/components/ui/primitives";
import { usd } from "@/lib/format";
import { LABEL, TIP, useProof } from "@/lib/proof";
import { useFacts } from "./WhySolana";
import { TEAM_CUT, PHOENIX_PLANNED, rentLine } from "@/lib/copy";
import { rentUsd } from "@/lib/economics";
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

const PLAN = [
  {
    title: "Why now",
    body: "Event days are when perp traders cut risk. Before a Fed decision a view is conditional, and today it has nowhere to go: you either guess the event and the move together, or sit out. Prediction markets made events tradable; If Only makes the move after the event tradable too.",
  },
  {
    title: "Moat",
    body: "Code can be copied. What compounds: the only history of conditional prices (SOL if the Fed hikes) that grows with every event; vault and catalogue liquidity that deepen together; and the SDK inside other venues, which routes their flow here.",
  },
  {
    title: "Go to market",
    body: "Scheduled macro events first (FOMC, CPI, payrolls), with 20-minute price events for daily use. Distribution through Solflare in-wallet browsing, Event Impact embeds for media and agents that link back, and, as a next step, the SDK inside other venues. " + PHOENIX_PLANNED,
  },
  {
    title: "Next 90 days",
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
  const swap = cfg?.swapFeeBps ?? 30;
  const sol = snapshot?.oracles.find((o) => o.assetId === 0)?.price;
  const [size, setSize] = useState<(typeof SIZES)[number]>(1_000);

  const fee = (size * taker) / 10_000;
  const relayed = facts?.relayed_trade ?? null;
  const lamports = relayed?.fee_lamports ?? facts?.by_kind.Trade?.fee_lamports ?? facts?.fee_lamports_median ?? null;
  const rent = rentUsd(facts?.world_account?.rent_lamports, sol);
  const net = lamports != null && sol ? (lamports / 1e9) * sol : null;
  const protocol = (fee * split.protocol) / 100;

  return (
    <LandingSection
      id="business"
      title="The business"
      lede="Three fees, split by the program from the first trade: 70% to the World Vault, 20% to the protocol and 10% to the event's creator. No token and no emissions, and the protocol's share carries no market risk."
      aside={
        <ButtonLink href="/stats" variant="secondary" size="sm">
          Open the stats
        </ButtonLink>
      }
    >
      <div className="grid gap-14 lg:grid-cols-[minmax(0,6fr)_minmax(0,6fr)] lg:gap-20">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-base font-semibold text-ink">One trade, from the program&apos;s parameters</h3>
            <Segmented
              label="Trade size"
              size="sm"
              value={size}
              onChange={setSize}
              options={SIZES.map((s) => ({ value: s, label: `$${s.toLocaleString("en-US")}` }))}
            />
          </div>
          <dl className="mt-5 border-b border-line">
            <Line k={`A ${usd(size, 0)} branch trade pays`} sub={`${taker} bps taker fee, read from the Config account`} v={fmt(fee)} strong />
            <Line k={`World Vault, ${split.vault}%`} v={fmt((fee * split.vault) / 100)} />
            <Line k={`Protocol, ${split.protocol}%`} v={fmt(protocol)} />
            <Line k={`Event creator, ${split.creator}%`} v={fmt((fee * split.creator) / 100)} />
            <Line
              k="Network cost, paid by the relayer"
              sub={
                lamports != null
                  ? `${lamports.toLocaleString("en-US")} lamports, ${relayed ? `median of the last ${relayed.n} relayed user trades (${relayed.signatures} signatures)` : "median of our recent trades"}${sol ? `, at SOL $${sol.toFixed(2)}` : ""}`
                  : "Measured from our recent transactions"
              }
              v={net != null ? fmt(net) : "—"}
            />
            <Line k="Protocol keeps, after network cost" v={net != null ? `$${(protocol - net).toFixed(4)}` : fmt(protocol)} strong />
            {rent && (
              <Line
                k="First trade in an event: account rent"
                sub={`${facts?.world_account?.bytes ?? ""} byte trader account, rent read from chain; ${RELAYER_PAYS_RENT ? "paid by the relayer and refunded to it" : "refunded"} when the account closes`}
                v={`${rent.sol.toFixed(4)} SOL${rent.usd !== null ? ` (${fmt(rent.usd)})` : ""}`}
              />
            )}
          </dl>
          <p className="mt-4 text-xs leading-[18px] text-ink-3">
            A {usd(size, 0)} odds swap pays {fmt((size * swap) / 10_000)} ({swap} bps), split the same way. A fee is booked in the world where it is paid and becomes USDC only if that world happens, which is why live revenue is
            counted odds-weighted. {TEAM_CUT} {rentLine(rent?.sol ?? null, rent?.usd ?? null, RELAYER_PAYS_RENT)}
          </p>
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
            {proof ? <div className="num mt-1 text-3xl font-semibold text-ink">{usd(proof.fees.weighted, 2)}</div> : <Skeleton className="mt-2 h-10 w-48" />}
          </div>
          <div className="mt-6 flex h-2 w-full gap-[2px] overflow-hidden rounded-full" aria-hidden="true">
            <span className="h-full bg-ink" style={{ width: `${split.vault}%` }} />
            <span className="h-full bg-ink-2" style={{ width: `${split.protocol}%` }} />
            <span className="h-full flex-1 bg-ink-3" />
          </div>
          <dl className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3 sm:gap-4">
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
          <p className="mt-6 text-xs leading-[18px] text-ink-3">
            Volume on devnet comes mostly from house market makers that quote every market toward a published model, so read these as proof that the fee split works on chain, not as traction.
          </p>
          <HouseShareLine />
        </div>
      </div>

      <div className="mt-16 grid gap-10 border-t border-line pt-10 md:grid-cols-2 md:gap-x-16 lg:grid-cols-4 lg:gap-x-10">
        {PLAN.map((c) => (
          <div key={c.title} className="min-w-0">
            <h3 className="text-base font-semibold text-ink">{c.title}</h3>
            <p className="mt-2 text-sm leading-[22px] text-ink-2">{c.body}</p>
            {c.title === "Why now" && <WhyNowDemand />}
          </div>
        ))}
      </div>
    </LandingSection>
  );
}
