"use client";

import type { ReactNode } from "react";
import { LandingSection } from "./Section";
import { useData } from "@/components/data/DataProvider";
import { explorerAddr } from "@/components/ui/Toast";
import { shortAddr } from "@/lib/format";
import { TESTS, TEST_COUNT } from "@/lib/proof";
import { stalenessText } from "@/lib/copy";

const PYTH = [
  { symbol: "SOL", account: "7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE" },
  { symbol: "BTC", account: "4cSM2e6rvbGQUFiJbqytoVMi5GgghSMr8LwVrT9VPSPo" },
  { symbol: "ETH", account: "42amVS4KgzR9rA28tkVYqVXjq9Qa8dcZQMbH5EYFX6XC" },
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
  const total = TEST_COUNT;
  const st = stalenessText(snapshot?.config);

  return (
    <LandingSection
      id="verify"
      variant="center"
      rail="Verify"
      title="Verify it yourself"
      lede="One Solana program and Pyth prices. Chart history before now is from Binance."
    >
      <dl className="border-b border-line">
        <Row label="The program">
          {programId ? (
            <>
              <a href={explorerAddr(programId)} target="_blank" rel="noreferrer" className="link break-all font-mono text-xs">
                {programId}
              </a>
              <p className="mt-2">An Anchor program on devnet. Every account and trade is on the explorer.</p>
            </>
          ) : (
            <p>The program address appears here once the program is live on devnet. Until then this page shows preview data from a built-in simulator, and says so in the top bar.</p>
          )}
        </Row>
        <Row label="Conservation">
          <p>Every dollar is accounted for in both worlds, always:</p>
          <p className="mt-3 rounded-[8px] border border-line bg-raised px-4 py-3 text-ink">
            <span className="num">escrow USDC = Σ trader balances + vault + protocol + creator + pool reserve</span>
          </p>
          <p className="mt-3">Program-wide, escrows plus the vault equal the USDC that came in.</p>
        </Row>
        <Row label="Tests">
          <p>
            <span className="num text-ink">{total}</span> tests in {TESTS.length} groups, against the compiled program.
          </p>
          <details className="group mt-2">
            <summary className="cursor-pointer list-none text-xs text-ink-3 transition-colors hover:text-ink [&::-webkit-details-marker]:hidden">
              See the groups <span aria-hidden="true" className="inline-block transition-transform group-open:rotate-90">›</span>
            </summary>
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
          </details>
        </Row>
        <Row label="Prices">
          <p>Pyth&apos;s sponsored devnet accounts, read directly. Prices older than the limit are refused{st.risk ? ` (${st.risk} for trades that add risk, ${st.loose} for closing and liquidations)` : st.loose ? ` (${st.loose} on devnet)` : ""}.</p>
          <ul className="mt-3 flex flex-col gap-2">
            {PYTH.map((p) => (
              <li key={p.symbol} className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                <span className="w-10 text-ink">{p.symbol}</span>
                <a href={explorerAddr(p.account)} target="_blank" rel="noreferrer" className="link font-mono text-xs">
                  <span className="hidden sm:inline">{p.account}</span>
                  <span className="sm:hidden">{shortAddr(p.account, 8)}</span>
                </a>
              </li>
            ))}
          </ul>
        </Row>
        <Row label="Open data">
          <p>
            Same JSON as this page:{" "}
            <a href="/api/v1/events" className="link font-mono text-xs">
              /api/v1/events
            </a>
            .
          </p>
        </Row>
      </dl>
    </LandingSection>
  );
}
