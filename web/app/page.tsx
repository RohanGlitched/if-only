import { Hero } from "@/components/landing/Hero";
import { ProofStrip } from "@/components/landing/ProofStrip";
import { HowItWorks } from "@/components/landing/HowItWorks";
import { OneDollar } from "@/components/landing/OneDollar";
import { LiveMarkets } from "@/components/landing/LiveMarkets";
import { WhySolana } from "@/components/landing/WhySolana";
import { Business } from "@/components/landing/Business";
import { Builders } from "@/components/landing/Builders";
import { Verify } from "@/components/landing/Verify";
import { Faq, ClosingCta } from "@/components/landing/Faq";

export default function Home() {
  return (
    <>
      <Hero />
      <ProofStrip />
      <HowItWorks />
      <OneDollar />
      <LiveMarkets />
      <WhySolana />
      <Business />
      <Builders />
      <Verify />
      <Faq />
      <ClosingCta />
    </>
  );
}
