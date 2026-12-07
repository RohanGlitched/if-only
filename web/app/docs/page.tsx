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
  { id: "overview", label: "Overview" },
  { id: "mechanism", label: "Mechanism" },
  { id: "math", label: "The math" },
  { id: "fees", label: "Fees" },
  { id: "accounts", label: "Program accounts" },
  { id: "instructions", label: "Instructions" },
  { id: "oracle", label: "Oracle" },
  { id: "why-solana", label: "Why Solana" },
  { id: "predict", label: "PREDICT pm-AMM" },
  { id: "impact-api", label: "Event Impact API" },
  { id: "api", label: "API reference" },
  { id: "sdk", label: "Branch Engine SDK" },
  { id: "practice-wallet", label: "Practice wallet" },
  { id: "risks", label: "Risks and limits" },
  { id: "faq", label: "FAQ" },
];

export default function DocsPage() {
  return (
    <div className="mx-auto w-full max-w-[1280px] px-4 md:px-6">
      <header className="max-w-[760px] pt-12 pb-10 md:pt-16 md:pb-14">
        <h1 className="display text-[31px] text-ink md:text-[39px]">If Only documentation</h1>
        <p className="mt-4 text-base text-ink-2 md:text-lg md:leading-[30px]">
          How perps that only exist if an event happens work, the math behind every number in the terminal, and how to build on the program, the API and the SDK.
        </p>
        <div className="mt-6 flex flex-wrap gap-x-5 gap-y-2 text-sm">
          <a href="#mechanism" className="link">
            Mechanism
          </a>
          <a href="#math" className="link">
            The math
          </a>
          <a href="#impact-api" className="link">
            Event Impact API
          </a>
          <a href="#sdk" className="link">
            SDK
          </a>
          <TerminalLink className="link">Open the terminal</TerminalLink>
        </div>
      </header>

      <MobileToc items={TOC} />

      <div className="grid gap-12 pb-24 lg:grid-cols-[200px_minmax(0,1fr)] xl:grid-cols-[220px_minmax(0,1fr)] xl:gap-16">
        <aside className="hidden lg:block">
          <DocsToc items={TOC} />
        </aside>
        <article className="min-w-0 max-w-[860px] pt-6 lg:pt-0">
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
  );
}
