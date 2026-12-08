"use client";

import { useState, type ReactNode } from "react";
import { useData } from "@/components/data/DataProvider";
import { Term } from "@/components/ui/primitives";
import { explorerAddr } from "@/components/ui/Toast";
import { compactUsd, shortAddr } from "@/lib/format";
import { LABEL, TEST_COUNT, TIP, useProof } from "@/lib/proof";

function Cell({ label, value, sub }: { label: ReactNode; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="min-w-0 px-4 py-4 md:px-6 md:py-5">
      <dt className="truncate text-xs text-ink-2">{label}</dt>
      <dd className="num mt-1 truncate text-lg font-semibold text-ink md:text-xl">{value}</dd>
      {sub && <dd className="mt-0.5 text-xs text-ink-3 md:truncate">{sub}</dd>}
    </div>
  );
}

function CopyProgram({ id }: { id: string }) {
  const [done, setDone] = useState(false);
  return (
    <span className="flex items-center gap-2">
      <a href={explorerAddr(id)} target="_blank" rel="noreferrer" className="font-mono text-base font-medium text-ink hover:underline hover:underline-offset-4 md:text-lg">
        {shortAddr(id, 4)}
      </a>
      <button
        type="button"
        onClick={() => {
          navigator.clipboard?.writeText(id).then(() => {
            setDone(true);
            setTimeout(() => setDone(false), 1400);
          });
        }}
        className="rounded-[8px] px-1.5 py-0.5 text-xs font-normal text-ink-2 transition-colors hover:bg-raised hover:text-ink"
        aria-label="Copy the program address"
      >
        {done ? "Copied" : "Copy"}
      </button>
    </span>
  );
}

type Wallets = NonNullable<NonNullable<ReturnType<typeof useProof>>["wallets"]>;

/** Beside the people figure: the house bots and the team's own test wallets, counted apart. Same source as /stats. */
function walletSub(w: Wallets): string {
  const s = w.split;
  if (!s) return `${w.bots} are house market makers`;
  const parts = [`${(s.bots ?? w.bots).toLocaleString("en-US")} bots`];
  if (s.team !== null) parts.push(`${s.team.toLocaleString("en-US")} team wallets`);
  return `Plus ${parts.join(", ")}`;
}

/** "17 · $14.8K volume" once the keeper separates people; else every wallet. */
function walletValue(w: Wallets): ReactNode {
  const s = w.split;
  if (!s) return w.total.toLocaleString("en-US");
  return (
    <>
      {s.outside.toLocaleString("en-US")}
      {s.outsideVolume !== null && <span className="ml-2 text-sm font-normal text-ink-2">{compactUsd(s.outsideVolume)} volume</span>}
    </>
  );
}

const PEOPLE_TIP =
  "Distinct wallets that traded at least once and are neither one of our labelled market-making bots nor one of the team's own test wallets, with their lifetime volume. Bots and team wallets are counted apart.";

/** Live figures right under the hero: volume, unique wallets, events landed, tests, program. */
export function ProofStrip() {
  const { snapshot, mode } = useData();
  const proof = useProof();
  const programId = process.env.NEXT_PUBLIC_IFONLY_PROGRAM_ID || (mode === "chain" ? snapshot?.programId : undefined);
  const sk = <span className="skeleton block h-6 w-20" />;
  return (
    <section aria-label="Live figures from the chain" className="border-y border-line bg-surface/40">
      <dl className="mx-auto grid max-w-[1280px] grid-cols-2 divide-line px-0 md:grid-cols-5 md:divide-x md:px-2 [&>div]:border-line max-md:[&>div:nth-child(odd)]:border-r max-md:[&>div:nth-child(-n+4)]:border-b">
        <Cell label={<Term tip={TIP.volume}>{LABEL.volume}</Term>} value={proof ? compactUsd(proof.volume) : sk} sub="Practice USDC" />
        <Cell
          label={proof?.wallets?.split ? <Term tip={PEOPLE_TIP}>People who traded</Term> : <Term tip={TIP.wallets}>{LABEL.wallets}</Term>}
          value={proof?.wallets ? walletValue(proof.wallets) : sk}
          sub={proof?.wallets ? walletSub(proof.wallets) : "From the indexer"}
        />
        <Cell label={<Term tip={TIP.landed}>{LABEL.landed}</Term>} value={proof ? proof.landed.toLocaleString("en-US") : sk} sub={proof ? `${proof.open} open now` : undefined} />
        <Cell label={<Term tip="Run against the compiled program with anchor-bankrun.">Program tests</Term>} value={TEST_COUNT} />
        <div className="col-span-2 min-w-0 px-4 py-4 md:col-span-1 md:px-6 md:py-5">
          <dt className="text-xs text-ink-2">Program on Solana</dt>
          <dd className="mt-1">{programId ? <CopyProgram id={programId} /> : sk}</dd>
          <dd className="mt-0.5 text-xs text-ink-3">The source of every figure</dd>
        </div>
      </dl>
    </section>
  );
}
