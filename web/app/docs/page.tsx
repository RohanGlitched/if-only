import type { Metadata } from "next";
import { TerminalLink } from "@/components/shell/TerminalLink";
import Link from "next/link";
import { DocsToc, MobileToc, type TocItem } from "@/components/docs/DocsNav";
import { OverviewSection, MechanismSection } from "@/components/docs/sections/Intro";
import { MathSection } from "@/components/docs/sections/MathSection";
import { FeesSection, AccountsSection, InstructionsSection, OracleSection } from "@/components/docs/sections/Protocol";
import { SolanaSection } from "@/components/docs/sections/Solana";
import { PredictSection } from "@/components/docs/sections/Predict";
import { ImpactApiSection, ApiSection, SdkSection, PracticeWalletSection, RisksSection, FaqSection } from "@/components/docs/sections/Build";

export const metadata: Metadata = {
  title: "Docs",
  description: "How If Only works: conditional dollars, branch perps, the pm-AMM, landing, the math behind every number, the Event Impact API and the Branch Engine SDK.",
};

const TOC: TocItem[] = [
  { id: "overview", label: "Overview", group: "Concepts" },
  { id: "mechanism", label: "Mechanism", group: "Concepts" },
  { id: "math", label: "The math", group: "Concepts" },
  { id: "fees", label: "Fees", group: "Concepts" },
  { id: "accounts", label: "Program accounts", group: "Protocol" },
  { id: "instructions", label: "Instructions", group: "Protocol" },
  { id: "oracle", label: "Oracle", group: "Protocol" },
  { id: "why-solana", label: "Why Solana", group: "Protocol" },
  { id: "predict", label: "PREDICT pm-AMM", group: "Protocol" },
  { id: "impact-api", label: "Event Impact API", group: "Build" },
  { id: "api", label: "API reference", group: "Build" },
  { id: "sdk", label: "Branch Engine SDK", group: "Build" },
  { id: "practice-wallet", label: "Practice wallet", group: "Build" },
  { id: "risks", label: "Risks and limits", group: "Reference" },
  { id: "faq", label: "FAQ", group: "Reference" },
];

const START = [
  { href: "#mechanism", label: "Mechanism", body: "Conditional dollars, branch perps and landing." },
  { href: "#math", label: "The math", body: "Every number in the terminal, derived." },
  { href: "#impact-api", label: "Event Impact API", body: "What an event is worth to an asset." },
  { href: "#sdk", label: "Branch Engine SDK", body: "Add conditional worlds to a perp venue." },
];

export default function DocsPage() {
  return (
    <div className="relative isolate">
      {/* the header sits between the two worlds' light */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[520px]"
        style={{
          background:
            "radial-gradient(48% 70% at 0% 0%, var(--yes-glow), transparent 70%), radial-gradient(48% 70% at 100% 0%, var(--no-glow), transparent 70%)",
        }}
      />
      <div className="mx-auto w-full max-w-[1280px] px-4 md:px-6">
        <header className="pt-14 pb-12 md:pt-20 md:pb-16">
          <h1 className="display max-w-[18ch] text-[31px] text-balance text-ink md:text-[49px]">If Only documentation</h1>
          <p className="mt-5 max-w-[60ch] text-base text-pretty text-ink-2 md:text-lg md:leading-[30px]">
            How perps that only exist if an event happens work, the math behind every number in the terminal, and how to build on the program, the API and the SDK.
          </p>
          <ul className="mt-10 grid max-w-[1000px] gap-x-8 border-t border-line sm:grid-cols-2 lg:grid-cols-4">
            {START.map((x) => (
              <li key={x.href} className="border-b border-line lg:border-b-0">
                <a href={x.href} className="group block py-4">
                  <span className="block text-[15px] font-semibold text-ink underline decoration-transparent underline-offset-4 transition-colors group-hover:decoration-[color:var(--line-2)]">{x.label}</span>
                  <span className="mt-1 block text-sm leading-[1.5] text-ink-2">{x.body}</span>
                </a>
              </li>
            ))}
          </ul>
          <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
            <TerminalLink className="inline-flex h-9 items-center rounded-full bg-ink px-4 text-[13px] font-semibold text-bg transition-opacity hover:opacity-90">Open the terminal</TerminalLink>
            <Link href="/android" className="link text-ink-2">
              Android app
            </Link>
          </div>
        </header>

        <MobileToc items={TOC} />

        <div className="grid gap-12 pb-28 lg:grid-cols-[208px_minmax(0,1fr)] xl:grid-cols-[232px_minmax(0,1fr)] xl:gap-20">
          <aside className="hidden lg:block">
            <DocsToc items={TOC} />
          </aside>
          <article className="min-w-0 max-w-[820px] pt-8 lg:pt-0">
            <OverviewSection />
            <MechanismSection />
            <MathSection />
            <FeesSection />
            <AccountsSection />
            <InstructionsSection />
            <OracleSection />
            <SolanaSection />
            <PredictSection />
            <ImpactApiSection />
            <ApiSection />
            <SdkSection />
            <PracticeWalletSection />
            <RisksSection />
            <FaqSection />
          </article>
        </div>
      </div>
    </div>
  );
}
