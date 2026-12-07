"use client";

import { useEffect, useState, type ReactNode } from "react";
import { LandingSection } from "./Section";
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
      <h3 className="text-base font-semibold text-ink">{title}</h3>
      {figure !== undefined && (
        <div className="display-num mt-4 text-[39px] text-ink">
          {figure ?? <span className="skeleton block h-8 w-28" />}
        </div>
      )}
      {sub && <div className="mt-1 text-xs text-ink-3">{sub}</div>}
      <p className="mt-3 text-sm leading-[22px] text-ink-2">{children}</p>
    </div>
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
      variant="split"
      eyebrow="Why Solana"
      title="Two worlds need a chain where a trade costs a fraction of a cent"
      lede="Every event doubles the accounts, reads a price on every trade and lands every position with a crank. Slots come every quarter of a second, and a trade confirms about 2.5 seconds after the click."
    >
      <div className="grid gap-x-12 gap-y-12 md:grid-cols-2">
        <Fact
          title="One slot per action"
          figure={loading ? null : f?.slot_time_s ? `${f.slot_time_s.toFixed(2)} s` : "—"}
          sub={f?.slot_time_s ? "Devnet slot time, measured from the cluster's recent performance samples" : undefined}
        >
          Every split, trade, swap and merge on this site is a single transaction, and each toast links it on the explorer so you can see when it landed.
        </Fact>
        <Fact
          title="Network cost of a trade"
          figure={loading ? null : fee != null ? (lamportsUsd(fee, sol) ?? `${fee.toLocaleString("en-US")} lamports`) : "—"}
          sub={
            fee != null
              ? relayed
                ? `Median of the last ${relayed.n} relayed user trades (${relayed.signatures} signatures): ${fee.toLocaleString("en-US")} lamports${sol ? ` at SOL $${sol.toFixed(2)}` : ""}`
                : `Median fee of our last ${trade?.n ?? f?.sampled_txs} ${trade ? "trades" : "transactions"}: ${fee.toLocaleString("en-US")} lamports${sol ? ` at SOL $${sol.toFixed(2)}` : ""}`
              : undefined
          }
        >
          The relayer pays it. {rentLine(rent !== null ? rent / 1e9 : null, rent !== null && sol ? (rent / 1e9) * sol : null, RELAYER_PAYS_RENT)} A $1,000 trade pays ${(((snapshot?.config.takerFeeBps ?? 6) * 1000) / 10_000).toFixed(2)} in fees, so the network cost is a rounding error.
        </Fact>
        <Fact
          title="A landing crank after every flash event"
          figure={loading ? null : land ? (lamportsUsd(land.fee_lamports, sol) ?? `${land.fee_lamports} lamports`) : "Measured at the next landing"}
          sub={
            land
              ? `Per landed account, ${Math.round(land.cu / 1000)}k compute units, from our own land transactions${landTs ? `, measured ${new Date(landTs * 1000).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false })}` : ""}`
              : undefined
          }
        >
          Flash events resolve through the day, as often as every 20 minutes, and every trader account is landed one by one. {LANDING_RULE} At these fees anyone can run it.
        </Fact>
        <Fact title="Pyth, read in the same transaction">
          Each trade passes Pyth&apos;s PriceUpdateV2 account, and the program checks its owner, feed id and verification before it prices anything. {STALENESS_LINE}
        </Fact>
        <Fact title="Token-2022 collateral">
          Practice USDC is a Token-2022 mint. Escrows, the vault and every transfer go through the token interface, so a real Token-2022 dollar drops straight in.
        </Fact>
        <Fact title="Conditional tokens, made tradable">
          The YES dollar and the NO dollar follow Gnosis&apos;s conditional tokens and MetaDAO&apos;s conditional vaults on Solana. What is new: a pm-AMM between the two dollars, and leveraged perps inside each world.
        </Fact>
      </div>

      <div className="mt-10 grid gap-6 md:grid-cols-2">
        <div className="flex items-start gap-4 rounded-[12px] border border-line bg-[color:color-mix(in_srgb,var(--surface)_50%,transparent)] p-5 md:p-6">
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-[12px] border border-line bg-raised text-ink-2" aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
              <rect x="4" y="1.5" width="8" height="13" rx="2" stroke="currentColor" strokeWidth="1.3" />
              <path d="M7 12.2h2" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
            </svg>
          </span>
          <div className="min-w-0">
            <div className="text-sm font-medium text-ink">Solflare, one tap on mobile</div>
            <p className="mt-1 text-sm text-ink-2">Open If Only inside Solflare&apos;s in-app browser with one link. You sign as the owner and the relayer pays the fee.</p>
            <a href={solflare} className="link mt-2 inline-block text-sm">
              Open in Solflare
            </a>
          </div>
        </div>
        <div className="flex items-start gap-4 rounded-[12px] border border-line bg-[color:color-mix(in_srgb,var(--surface)_50%,transparent)] p-5 md:p-6">
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-[12px] border border-line bg-raised text-ink-2" aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
              <path d="M2 10.5l3.5-3.5 2.5 2.5L14 3.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M2 13.5h12" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
            </svg>
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-sm font-medium text-ink">
              Hedge the vault on a Solana perp venue
              <span className="rounded-full border border-line px-2 py-0.5 text-xs font-normal text-ink-2">Roadmap</span>
            </div>
            <p className="mt-1 text-sm text-ink-2">
              The World Vault is the other side of every branch trade. Next, it hedges its net exposure in each asset on a venue such as Phoenix, so LPs earn fees without carrying the direction.
            </p>
          </div>
        </div>
      </div>
      <p className="mt-5 text-xs text-ink-3">
        Figures are measured from this deployment and refresh every few minutes:{" "}
        <a href="/api/facts" className="link text-ink-2">
          /api/facts
        </a>
        .
      </p>
    </LandingSection>
  );
}
