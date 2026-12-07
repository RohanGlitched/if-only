"use client";

import Link from "next/link";
import { SectionHeading, ButtonLink, Button } from "@/components/ui/primitives";

const QA: { q: string; a: React.ReactNode }[] = [
  {
    q: "What happens to my money if the other world happens?",
    a: "Positions in the world that didn't happen are void, and so are the dollars in that world. The dollars you kept in the world that did happen are yours. If you only traded in the YES world and NO happens, your NO dollars are untouched, so you get your deposit back. That is the refund.",
  },
  {
    q: "Do I need a wallet?",
    a: "No. Start with a practice wallet in one click: a key is created in your browser, our relayer pays the network fees, and you get practice USDC. You can also connect Solflare, Phantom or Backpack.",
  },
  {
    q: "Is this real money?",
    a: "No. If Only runs on Solana devnet with practice USDC that has no cash value. The program, prices and trades are real on-chain activity on devnet.",
  },
  {
    q: "Who resolves events?",
    a: "Price events resolve themselves: anyone can trigger resolution after the resolve time, and the program reads the Pyth price sample in the five minutes after it. Other events name a resolver and a public source when they are listed, and only that resolver can settle them.",
  },
  {
    q: "What is landing?",
    a: "When an event resolves, open positions in the winning world move into Reality, the normal perpetual market, at their original entry price. Their dollars move with them. A landing costs 0.02% of the balance moved.",
  },
  {
    q: "Can I be liquidated when my position lands?",
    a: "Yes. A landed position is marked to the oracle price straight away. If its margin is below maintenance at that price, it can be liquidated like any other position. Lower leverage gives more room.",
  },
  {
    q: "How are odds set?",
    a: "By trading. The odds pool trades YES dollars against NO dollars, and its price is the probability of YES. The branch perps give a second reading. When the two disagree, traders can profit by pulling them together.",
  },
  {
    q: "What are the fees?",
    a: "0.06% on perp trades, 0.30% on odds swaps, 0.02% on landing. Splitting and merging are free. Fees go 70% to the World Vault, 20% to the protocol and 10% to the event's creator.",
  },
  {
    q: "Who is on the other side of my trade?",
    a: "The World Vault. Liquidity providers deposit USDC, the vault takes the other side of branch perps in both worlds, and it earns most of the fees. A solvency guard stops trades that add risk whenever a world's vault could not cover traders' open profits.",
  },
  {
    q: "How do I create an event?",
    a: (
      <>
        Write a question, pick how it resolves (a price condition or a named resolver with a public source), set the times and starting odds, and post a bond. You earn 10% of the event&apos;s fees.{" "}
        <Link href="/events#create" className="link">
          Create an event
        </Link>
        .
      </>
    ),
  },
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
  return (
    <section aria-labelledby="cta-title" className="border-t border-line">
      <div className="mx-auto flex max-w-[1280px] flex-col items-start gap-8 px-4 py-20 md:flex-row md:items-end md:justify-between md:px-6 md:py-28">
        <div className="max-w-[560px]">
          <svg width="56" height="40" viewBox="0 0 28 20" fill="none" aria-hidden="true" className="mb-6">
            <path d="M2 10H10.5" stroke="var(--ink)" strokeWidth="1.6" strokeLinecap="round" />
            <path d="M10.5 10C16 10 16.5 3 25.5 3" stroke="var(--yes)" strokeWidth="1.6" strokeLinecap="round" />
            <path d="M10.5 10C16 10 16.5 17 25.5 17" stroke="var(--no)" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
          <h2 id="cta-title" className="display text-2xl text-ink md:text-3xl">
            Pick a world.
          </h2>
          <p className="mt-3 text-base text-ink-2 md:text-lg md:leading-[30px]">
            A practice wallet takes one click and comes with practice USDC. Your first trade can be a minute away.
          </p>
        </div>
        <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row">
          <ButtonLink href="/trade/1" size="lg">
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
