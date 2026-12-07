import { Hero, HeroPickProvider } from "@/components/landing/Hero";
import { ProofStrip } from "@/components/landing/ProofStrip";
import { HowItWorks } from "@/components/landing/HowItWorks";
import { OneDollar } from "@/components/landing/OneDollar";
import { LiveMarkets } from "@/components/landing/LiveMarkets";
import { WhySolana } from "@/components/landing/WhySolana";
import { Business } from "@/components/landing/Business";
import { Builders } from "@/components/landing/Builders";
import { Verify } from "@/components/landing/Verify";
import { Faq, ClosingCta } from "@/components/landing/Faq";
import { headers } from "next/headers";
import { deriveEvent } from "@/lib/data/derive";
import type { Snapshot } from "@/lib/data/source";
import { pickHero, type HeroPick } from "@/lib/hero";

/**
 * The hero's event and headline are picked on the server so the first paint already says the right sentence.
 * The snapshot comes from this site's own /api/snapshot (cached for 30 s), which keeps Anchor out of the page bundle.
 */
async function serverPick(): Promise<HeroPick | null> {
  try {
    const h = await headers();
    const host = h.get("x-forwarded-host") ?? h.get("host");
    if (!host) return null;
    const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https");
    const res = await fetch(`${proto}://${host}/api/snapshot`, { next: { revalidate: 30 }, signal: AbortSignal.timeout(4000) });
    if (!res.ok) return null;
    const snap = (await res.json()) as Snapshot;
    return pickHero(
      snap.events.map((e) => deriveEvent(e, snap.oracles, snap.now)),
      snap.now,
      snap.flagship ?? [],
    );
  } catch {
    return null;
  }
}

export default async function Home() {
  const pick = await serverPick();
  return (
    <HeroPickProvider pick={pick}>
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
    </HeroPickProvider>
  );
}
