"use client";

import type { ReactNode } from "react";
import { LandingSection } from "./Section";
import { useData } from "@/components/data/DataProvider";
import { explorerAddr } from "@/components/ui/Toast";
import { shortAddr } from "@/lib/format";

const PYTH = [
  { symbol: "SOL", account: "7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE" },
  { symbol: "BTC", account: "4cSM2e6rvbGQUFiJbqytoVMi5GgghSMr8LwVrT9VPSPo" },
  { symbol: "ETH", account: "42amVS4KgzR9rA28tkVYqVXjq9Qa8dcZQMbH5EYFX6XC" },
];

/** Test files in iff/tests and their case counts, run with anchor-bankrun against the compiled program. */
const TESTS = [
  { name: "Branch perps", n: 10, what: "skew pricing, the 70/20/10 fee split, P&L round trips, flips, slippage and margin rejects, the premium cap, liquidation, the vault guard, stale prices" },
  { name: "pm-AMM", n: 8, what: "seeding at p0, swap quotes against the TypeScript math, invariant after swaps, time decay, min_out, 1/p margin, close time" },
  { name: "Resolution and landing", n: 10, what: "oracle sample window, manual resolver rights, the void world, landing at entry price, land_vault conservation, fee claims, bonds, LP withdrawals" },
  { name: "Hostile accounts", n: 5, what: "wrong mint, mismatched PDAs, bad price accounts, unauthorised price posts, pause rules" },
  { name: "Conservation fuzz", n: 1, what: "240 random steps across events and worlds, checking every ledger against its escrow after each step" },
];

function Row({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="grid gap-2 border-t border-line py-6 md:grid-cols-[240px_minmax(0,1fr)] md:gap-10">
      <dt className="text-sm font-medium text-ink">{label}</dt>
      <dd className="min-w-0 text-sm text-ink-2">{children}</dd>
    </div>
  );
}

export function Verify() {
  const { snapshot, mode } = useData();
  const programId = process.env.NEXT_PUBLIC_IFONLY_PROGRAM_ID || (mode === "chain" ? snapshot?.programId : undefined);
  const total = TESTS.reduce((s, t) => s + t.n, 0);

  return (
    <LandingSection
      id="verify"
      title="Verify it yourself"
      lede="Everything on this site reads from one Solana program and public price feeds. Here is where to check."
    >
      <dl className="border-b border-line">
        <Row label="The program">
          {programId ? (
            <>
              <a href={explorerAddr(programId)} target="_blank" rel="noreferrer" className="link break-all font-mono text-[13px]">
                {programId}
              </a>
              <p className="mt-2">An Anchor program on Solana devnet. Every account, balance and trade on this site can be looked up on the explorer.</p>
            </>
          ) : (
            <p>The program address appears here once the program is live on devnet. Until then this page shows preview data from a built-in simulator, and says so in the top bar.</p>
          )}
        </Row>
        <Row label="Conservation">
          <p>Every dollar in an event is accounted for in both worlds at all times. For each event and each world:</p>
          <p className="mt-3 rounded-[8px] border border-line bg-raised px-4 py-3 text-ink">
            <span className="num">escrow USDC = Σ trader balances + vault + protocol + creator + pool reserve</span>
          </p>
          <p className="mt-3">
            Across the whole program, escrows plus the vault equal the USDC that came in. A split adds one dollar to each world; a merge takes one from each.
          </p>
        </Row>
        <Row label="Tests">
          <p>
            <span className="num text-ink">{total}</span> tests in {TESTS.length} groups run against the compiled program with anchor-bankrun.
          </p>
          <ul className="mt-3 flex flex-col gap-2">
            {TESTS.map((t) => (
              <li key={t.name} className="grid grid-cols-[minmax(0,180px)_minmax(0,1fr)] gap-4 max-sm:grid-cols-1 max-sm:gap-0.5">
                <span className="text-ink">
                  {t.name} <span className="num text-ink-3">{t.n}</span>
                </span>
                <span>{t.what}</span>
              </li>
            ))}
          </ul>
        </Row>
        <Row label="Prices">
          <p>Pyth&apos;s sponsored price accounts on devnet. The program reads them directly, rejects prices older than the configured limit (600 seconds on devnet), and keeps a ring of recent samples to resolve price events.</p>
          <ul className="mt-3 flex flex-col gap-2">
            {PYTH.map((p) => (
              <li key={p.symbol} className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                <span className="w-10 text-ink">{p.symbol}</span>
                <a href={explorerAddr(p.account)} target="_blank" rel="noreferrer" className="link font-mono text-[13px]">
                  <span className="hidden sm:inline">{p.account}</span>
                  <span className="sm:hidden">{shortAddr(p.account, 8)}</span>
                </a>
              </li>
            ))}
          </ul>
        </Row>
        <Row label="Open data">
          <p>
            The odds, gaps and impact on this page come from the same JSON anyone can read at{" "}
            <a href="/api/v1/events" className="link font-mono text-[13px]">
              /api/v1/events
            </a>
            .
          </p>
        </Row>
      </dl>
    </LandingSection>
  );
}
