import { headers } from "next/headers";
import { SplitHero, type HeroInitial } from "@/components/hero/SplitHero";
import { heroCandidates } from "@/components/hero/heroData";
import { JustResolved } from "@/components/hero/JustResolved";
import { ProofStrip } from "@/components/landing/ProofStrip";
import { HowItWorks } from "@/components/landing/HowItWorks";
import { OneDollar } from "@/components/landing/OneDollar";
import { LiveMarkets } from "@/components/landing/LiveMarkets";
import { WhySolana } from "@/components/landing/WhySolana";
import { Business } from "@/components/landing/Business";
import { Builders } from "@/components/landing/Builders";
import { Verify } from "@/components/landing/Verify";
import { Faq, ClosingCta } from "@/components/landing/Faq";
import { HeroPickProvider } from "@/components/landing/Hero";
import { deriveEvent } from "@/lib/data/derive";
import type { Snapshot } from "@/lib/data/source";
import { pickHero, heroMarket } from "@/lib/hero";
import { ASSETS } from "@/lib/data/types";

/**
 * The split hero is server-rendered with live numbers: the snapshot comes from this site's own /api/snapshot
 * (cached for 30 s, which keeps Anchor out of the page bundle) and the featured market's spot history from /api/klines.
 */
async function serverHero(): Promise<HeroInitial & { pick: ReturnType<typeof pickHero> }> {
  const empty = { snapshot: null, history: [], pickId: null, pick: null };
  try {
    const h = await headers();
    const host = h.get("x-forwarded-host") ?? h.get("host");
    if (!host) return empty;
    const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https");
    const res = await fetch(`${proto}://${host}/api/snapshot`, { next: { revalidate: 30 }, signal: AbortSignal.timeout(4000) });
    if (!res.ok) return empty;
    const snap = (await res.json()) as Snapshot;
    const views = snap.events.map((e) => deriveEvent(e, snap.oracles, snap.now));
    const pick = pickHero(views, snap.now, snap.flagship ?? []);
    const first = heroCandidates(views, snap.now, snap.flagship ?? [])[0];
    const pickId = first?.event.id ?? pick?.eventId ?? null;
    let history: HeroInitial["history"] = [];
    const v = views.find((x) => x.event.id === pickId);
    if (v) {
      const m = v.markets[heroMarket(v).idx];
      const sym = m ? ASSETS[m.assetId].binance : null;
      if (sym) {
        const k = await fetch(`${proto}://${host}/api/klines?symbol=${sym}&interval=1m&limit=360`, { next: { revalidate: 20 }, signal: AbortSignal.timeout(3000) })
          .then((r) => (r.ok ? (r.json() as Promise<{ points: HeroInitial["history"] }>) : { points: [] }))
          .catch(() => ({ points: [] }));
        history = k.points ?? [];
      }
    }
    return { snapshot: snap, history, pickId, pick };
  } catch {
    return empty;
  }
}

export default async function Home() {
  const { pick, ...initial } = await serverHero();
  return (
    <HeroPickProvider pick={pick}>
      <SplitHero initial={initial} />
      <JustResolved initial={initial.snapshot} />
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
