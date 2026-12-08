"use client";

import { useEffect, useState, type ReactNode } from "react";
import { LandingSection } from "./Section";
import { Term } from "@/components/ui/primitives";
import { useData } from "@/components/data/DataProvider";
import { useOrigin } from "@/lib/useOrigin";
import { STALENESS_LINE, LANDING_RULE, rentLine } from "@/lib/copy";
import { RELAYER_PAYS_RENT } from "@/lib/data/rent";

export interface Facts {
  generated_at: number;
  slot_time_s: number | null;
  tps: number | null;
  sampled_txs: number;
  window_s: number | null;
  by_kind: Record<string, { n: number; fee_lamports: number; cu: number }>;
  fee_lamports_median: number | null;
  cu_median: number | null;
  upgrade_authority: string | null;
  program: string | null;
  /** median over relayed (two-signature) user trades */
  relayed_trade?: { n: number; fee_lamports: number; signatures: number } | null;
  /** trader account size and its rent-exempt minimum, read from chain */
  world_account?: { bytes: number; rent_lamports: number } | null;
  /** the last measured landing, kept so the figure never goes blank */
  land_last?: { fee_lamports: number; cu: number; n: number; ts: number } | null;
}

let memo: Promise<Facts | null> | null = null;

/** Measured chain facts from /api/facts (cached server-side for five minutes). */
export function useFacts(): Facts | null {
  const [f, setF] = useState<Facts | null>(null);
  useEffect(() => {
    if (!memo) memo = fetch("/api/facts").then((r) => (r.ok ? (r.json() as Promise<Facts>) : null)).catch(() => null);
    let stop = false;
    memo.then((x) => {
      if (!stop) setF(x);
      if (!x) memo = null;
    });
    return () => {
      stop = true;
    };
  }, []);
  return f;
}

const LAMPORTS = 1_000_000_000;

export function lamportsUsd(lamports: number, sol: number | undefined): string | null {
  if (!sol) return null;
  const v = (lamports / LAMPORTS) * sol;
  return v < 0.0001 ? "<$0.0001" : `$${v.toFixed(4)}`;
}

function Fact({ title, figure, sub, children }: { title: string; figure?: ReactNode; sub?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col border-t border-line pt-6">
      <h3 className="text-sm font-medium text-ink-2">{sub ? <Term tip={sub}>{title}</Term> : title}</h3>
      {figure !== undefined && (
        <div className="display-num mt-2 text-[39px] text-ink">
          {figure ?? <span className="skeleton block h-[46px] w-28" />}
        </div>
      )}
      <p className="mt-2 text-sm leading-[22px] text-pretty text-ink-2">{children}</p>
    </div>
  );
}

/** A quiet one-liner: name and what it means, for facts that have no figure. */
function Line({ title, tip, children }: { title: string; tip?: string; children: ReactNode }) {
  return (
    <li className="grid gap-1 border-t border-line py-4 sm:grid-cols-[200px_minmax(0,1fr)] sm:gap-6">
      <span className="text-sm font-medium text-ink">{tip ? <Term tip={tip}>{title}</Term> : title}</span>
      <span className="text-sm text-pretty text-ink-2">{children}</span>
    </li>
  );
}

export function WhySolana() {
  const f = useFacts();
  const { snapshot } = useData();
  const origin = useOrigin();
  const sol = snapshot?.oracles.find((o) => o.assetId === 0)?.price;
  const land = f?.by_kind.Land ?? f?.land_last ?? f?.by_kind.LandVault;
  const landTs = f?.by_kind.Land ? f.generated_at : f?.land_last?.ts;
  const relayed = f?.relayed_trade ?? null;
  const trade = f?.by_kind.Trade;
  const fee = relayed?.fee_lamports ?? trade?.fee_lamports ?? f?.fee_lamports_median ?? null;
  const rent = f?.world_account?.rent_lamports ?? null;
  const solflare = `https://solflare.com/ul/v1/browse/${encodeURIComponent(origin)}?ref=${encodeURIComponent(origin)}`;
  const loading = f === null;

  return (
    <LandingSection
      id="why-solana"
      rail="Solana"
      variant="split"
      title="Why Solana"
      lede="Two worlds double the accounts. A trade still costs a fraction of a cent and confirms about 2.5 seconds after the click."
    >
      <div className="grid gap-x-10 gap-y-10 md:grid-cols-3">
        <Fact
          title="Slot time"
          figure={loading ? null : f?.slot_time_s ? `${f.slot_time_s.toFixed(2)} s` : "—"}
          sub={f?.slot_time_s ? "Slot time, measured from the cluster's recent performance samples." : undefined}
        >
          Every split, trade, swap and merge is one transaction.
        </Fact>
        <Fact
          title="Network cost per trade"
          figure={loading ? null : fee != null ? (lamportsUsd(fee, sol) ?? `${fee.toLocaleString("en-US")} lamports`) : "—"}
          sub={
            fee != null ? (
              <>
                {relayed
                  ? `Median of the last ${relayed.n} relayed user trades (${relayed.signatures} signatures): ${fee.toLocaleString("en-US")} lamports${sol ? ` at SOL $${sol.toFixed(2)}` : ""}.`
                  : `Median fee of our last ${trade?.n ?? f?.sampled_txs} ${trade ? "trades" : "transactions"}: ${fee.toLocaleString("en-US")} lamports${sol ? ` at SOL $${sol.toFixed(2)}` : ""}.`}{" "}
                {rentLine(rent !== null ? rent / 1e9 : null, rent !== null && sol ? (rent / 1e9) * sol : null, RELAYER_PAYS_RENT)}
              </>
            ) : undefined
          }
        >
          Paid by the relayer. A $1,000 trade pays ${(((snapshot?.config.takerFeeBps ?? 6) * 1000) / 10_000).toFixed(2)} in fees.
        </Fact>
        <Fact
          title="Landing cost per account"
          figure={
            loading
              ? null
              : land
                ? (lamportsUsd(land.fee_lamports, sol) ?? `${land.fee_lamports} lamports`)
                : f?.fee_lamports_median != null
                  ? (lamportsUsd(f.fee_lamports_median, sol) ?? `${f.fee_lamports_median} lamports`)
                  : "—"
          }
          sub={
            land ? (
              <>
                {`${Math.round(land.cu / 1000)}k compute units, from our own land transactions${landTs ? `, measured ${new Date(landTs * 1000).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false })}` : ""}.`} {LANDING_RULE}
              </>
            ) : (
              <>
                {f?.fee_lamports_median != null
                  ? `A land is one transaction: ${f.fee_lamports_median.toLocaleString("en-US")} lamports, the median fee of our last ${f.sampled_txs} transactions.`
                  : ""}{" "}
                {LANDING_RULE}
              </>
            )
          }
        >
          Flash events resolve as often as every 20 minutes. Anyone can run the crank.
        </Fact>
      </div>

      <ul className="mt-12 border-b border-line">
        <Line title="Pyth in every trade" tip={STALENESS_LINE}>
          The program checks the price account&apos;s owner, feed and verification first.
        </Line>
        <Line title="Token-2022 collateral">The USDC collateral is a Token-2022 mint, so another stablecoin drops straight in.</Line>
        <Line title="Conditional tokens">YES and NO dollars in the style of Gnosis and MetaDAO, plus a pm-AMM and perps inside each world.</Line>
        <Line title="Solflare on mobile">
          One link opens If Only in Solflare.{" "}
          <a href={solflare} className="link text-ink">
            Open in Solflare
          </a>
        </Line>
        <Line title="Next: vault hedging" tip="The World Vault is the other side of every branch trade. Next, it hedges its net exposure in each asset on a venue such as Phoenix, so LPs earn fees without carrying the direction.">
          The World Vault will hedge its net exposure on a Solana perp venue.
        </Line>
      </ul>
      <p className="mt-5 text-xs text-ink-3">
        Measured from this deployment:{" "}
        <a href="/api/facts" className="link text-ink-2">
          /api/facts
        </a>
      </p>
    </LandingSection>
  );
}
