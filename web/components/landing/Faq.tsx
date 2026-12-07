"use client";

import Link from "next/link";
import { SectionHeading, ButtonLink, Button } from "@/components/ui/primitives";
import { useFlagship } from "./Hero";
import { RELAYER_PAYS_RENT } from "@/lib/data/rent";
import { RESOLUTION_RULE, ADMIN_FALLBACK, BOND_LINE, TEAM_CUT, LANDING_RULE, COMPARE_FAQ, SWAP_FEE_SHORT } from "@/lib/copy";

const QA: { q: string; a: React.ReactNode }[] = [
  {
    q: "What happens to my money if the other world happens?",
    a: "Positions in the world that didn't happen are void, and so are the dollars in that world. The dollars you kept in the world that did happen are yours. If you only traded in the YES world and NO happens, your NO dollars are untouched, so you get your deposit back. That is the refund.",
  },
  {
    q: "Do I need a wallet?",
    a: `No. Start with a practice wallet in one click: a key is created in your browser, our relayer pays the network fees${RELAYER_PAYS_RENT ? " and account rent" : ""}, and you get practice USDC${RELAYER_PAYS_RENT ? "" : " plus a little devnet SOL for account rent while the faucet's hourly budget lasts"}. You can also connect Solflare, Phantom or Backpack.`,
  },
  {
    q: "Is this real money?",
    a: "No. If Only runs on Solana devnet with practice USDC that has no cash value. The program, prices and trades are real on-chain activity on devnet.",
  },
  {
    q: "Who resolves events?",
    a: (
      <>
        {RESOLUTION_RULE} {ADMIN_FALLBACK} Events such as the Fed decision are resolved by an allowlisted resolver, the If Only admin or keeper key;
        the admin key also holds the program&apos;s upgrade authority on devnet, with no timelock yet. The{" "}
        <Link href="/docs#risks" className="link">
          risks page
        </Link>{" "}
        lists every key and what it can do.
      </>
    ),
  },
  {
    q: "What is landing?",
    a: `When an event resolves, open positions in the winning world move into Reality, the normal perpetual market, at their original entry price. Their dollars move with them. A landing costs 0.02% of the balance moved. ${LANDING_RULE}`,
  },
  {
    q: "Can I be liquidated when my position lands?",
    a: "Yes. A landed position is marked to the oracle price straight away. If its margin is below maintenance at that price, it can be liquidated like any other position. Lower leverage gives more room.",
  },
  {
    q: "How are odds set?",
    a: "By trading in the odds pool, which swaps YES dollars for NO dollars; its price is the probability of YES. On devnet, house market makers quote every market toward a published model so there is always a price, and their wallets are labelled. Odds swaps stop shortly before resolution; after that the page shows the pool's closing odds next to the model's current odds. The perps in the two worlds give a second reading of the odds, shown only when it is within 15 points of the pool.",
  },
  {
    q: "What are the fees?",
    a: `0.06% on perp trades, ${SWAP_FEE_SHORT}, 0.02% on landing. Splitting and merging are free. ${TEAM_CUT}`,
  },
  {
    q: "Who is on the other side of my trade?",
    a: "The World Vault. Liquidity providers deposit USDC, the vault takes the other side of branch perps in both worlds, and it earns most of the fees. A solvency guard stops trades that add risk whenever a world's vault could not cover traders' open profits.",
  },
  {
    q: "Can I list my own event?",
    a: (
      <>
        You can propose one. {BOND_LINE} Creators earn 10% of their event&apos;s fees.{" "}
        <Link href="/events#propose" className="link">
          Propose an event
        </Link>
        .
      </>
    ),
  },
  ...COMPARE_FAQ,
];

export function Faq() {
  return (
    <section id="faq" aria-labelledby="faq-title" className="border-t border-line">
      <div className="mx-auto grid max-w-[1280px] gap-10 px-4 py-20 md:px-6 md:py-28 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-20">
        <div className="lg:sticky lg:top-24 lg:self-start">
          <SectionHeading id="faq-title" title="Questions" lede="Plain answers to what people ask first." />
          <p className="mt-6 text-sm text-ink-2">
            The full mechanism, the math and the program accounts are in the{" "}
            <Link href="/docs" className="link">
              docs
            </Link>
            .
          </p>
        </div>
        <div className="min-w-0 border-b border-line">
          {QA.map((x) => (
            <details key={x.q} className="group border-t border-line">
              <summary className="flex cursor-pointer items-center justify-between gap-6 py-5 text-base text-ink hover:text-ink">
                <span>{x.q}</span>
                <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true" className="shrink-0 text-ink-3 transition-transform duration-200 group-open:rotate-45">
                  <path d="M7 2v10M2 7h10" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                </svg>
              </summary>
              <div className="prose-measure pb-6 text-sm leading-[22px] text-ink-2">{x.a}</div>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}

export function ClosingCta() {
  const flag = useFlagship();
  const href = flag ? `/trade/${flag.view.event.id}` : "/events";
  return (
    <section aria-labelledby="cta-title" className="relative overflow-hidden border-t border-line">
      {/* the two worlds' light, one last time */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{ background: "radial-gradient(45% 110% at 0% 100%, var(--yes-glow), transparent 70%), radial-gradient(45% 110% at 100% 100%, var(--no-glow), transparent 70%)" }}
      />
      <span aria-hidden="true" className="meniscus-h absolute inset-x-0 top-0 opacity-70" />
      <div className="relative mx-auto flex max-w-[1280px] flex-col items-start gap-8 px-4 py-20 md:flex-row md:items-end md:justify-between md:px-6 md:py-28">
        <div className="max-w-[640px]">
          <svg width="56" height="40" viewBox="0 0 28 20" fill="none" aria-hidden="true" className="mb-6">
            <path d="M2 10H10.5" stroke="var(--ink)" strokeWidth="1.6" strokeLinecap="round" />
            <path d="M10.5 10C16 10 16.5 3 25.5 3" stroke="var(--yes)" strokeWidth="1.6" strokeLinecap="round" />
            <path d="M10.5 10C16 10 16.5 17 25.5 17" stroke="var(--no)" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
          <h2 id="cta-title" className="display text-[31px] text-balance text-ink md:text-[49px]">
            Trade the world you believe in.
          </h2>
          <p className="mt-3 text-base text-ink-2 md:text-lg md:leading-[30px]">
            A practice wallet takes one click and comes with practice USDC. Your first trade can be a minute away.
          </p>
        </div>
        <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row">
          <ButtonLink href={href} size="lg">
            Open the terminal
          </ButtonLink>
          <Button size="lg" variant="secondary" onClick={() => window.dispatchEvent(new Event("ifonly:open-wallet"))}>
            Start with a practice wallet
          </Button>
        </div>
      </div>
    </section>
  );
}
