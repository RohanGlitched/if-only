import { Hero } from "@/components/landing/Hero";
import { HowItWorks } from "@/components/landing/HowItWorks";
import { OneDollar } from "@/components/landing/OneDollar";
import { OddsTwoWays } from "@/components/landing/OddsTwoWays";
import { LiveMarkets } from "@/components/landing/LiveMarkets";
import { Business } from "@/components/landing/Business";
import { Builders } from "@/components/landing/Builders";
import { Verify } from "@/components/landing/Verify";
import { Faq, ClosingCta } from "@/components/landing/Faq";

export default function Home() {
  return (
    <>
      <Hero />
      <HowItWorks />
      <OneDollar />
      <OddsTwoWays />
      <LiveMarkets />
      <Business />
      <Builders />
      <Verify />
      <Faq />
      <ClosingCta />
    </>
  );
}
