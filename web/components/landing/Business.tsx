"use client";

import Link from "next/link";
import { LandingSection } from "./Section";
import { useData } from "@/components/data/DataProvider";
import { ButtonLink, Num, Skeleton, Term } from "@/components/ui/primitives";
import { usd } from "@/lib/format";

const fmt = (v: number) => usd(v, 2);
const bpsPct = (bps: number) => `${(bps / 100).toFixed(2)}%`;

export function Business() {
  const { views, snapshot, mode } = useData();
  const cfg = snapshot?.config;
  const split = cfg?.feeSplit ?? { vault: 70, protocol: 20, creator: 10 };

  let yes = 0;
  let no = 0;
  let reality = 0;
  let expected = 0;
  for (const v of views) {
    if (v.event.kind === "reality") reality += v.feesYes;
    else {
      yes += v.feesYes;
      no += v.feesNo;
    }
    expected += v.expectedRevenue;
  }
  const booked = yes + no + reality;

  const FEES = [
    { label: "Trading in a world", tip: "Taker fee on every branch perp trade and on Reality perps, charged on the position's notional.", value: cfg ? bpsPct(cfg.takerFeeBps) : "—" },
    { label: "Buying odds", tip: "Fee on swaps between YES dollars and NO dollars in the odds pool, charged on what you pay in.", value: cfg ? bpsPct(cfg.swapFeeBps) : "—" },
    { label: "Landing", tip: "Charged once on the balance that moves into Reality when an event resolves.", value: cfg ? bpsPct(cfg.landFeeBps) : "—" },
    { label: "Split and merge", tip: "Turning a dollar into YES$ + NO$ and back costs nothing.", value: "Free" },
  ];

  return (
    <LandingSection
      id="business"
      title="The business"
      lede="Fees are booked inside each world. Fees in the world that doesn't happen vanish with it, so revenue is counted the way the market counts it: weighted by the odds."
      aside={
        <ButtonLink href="/stats" variant="secondary" size="sm">
          Open the stats
        </ButtonLink>
      }
    >
      <div className="grid gap-14 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-20">
        <div className="min-w-0">
          <h3 className="text-base font-semibold text-ink">Fee streams</h3>
          <dl className="mt-5 border-b border-line">
            {FEES.map((f) => (
              <div key={f.label} className="flex items-baseline justify-between gap-4 border-t border-line py-3.5">
                <dt className="text-sm text-ink-2">
                  <Term tip={f.tip}>{f.label}</Term>
                </dt>
                <dd className="num text-sm font-medium text-ink">{f.value}</dd>
              </div>
            ))}
          </dl>

          <h3 className="mt-10 text-base font-semibold text-ink">Where each fee goes</h3>
          <div className="mt-5 flex h-2 w-full gap-[2px] overflow-hidden rounded-full" aria-hidden="true">
            <span className="h-full bg-ink" style={{ width: `${split.vault}%` }} />
            <span className="h-full bg-ink-2" style={{ width: `${split.protocol}%` }} />
            <span className="h-full flex-1 bg-ink-3" />
          </div>
          <ul className="mt-4 grid grid-cols-3 gap-3 text-sm">
            <li>
              <span className="num block font-medium text-ink">{split.vault}%</span>
              <span className="text-ink-2">World Vault</span>
            </li>
            <li>
              <span className="num block font-medium text-ink">{split.protocol}%</span>
              <span className="text-ink-2">Protocol</span>
            </li>
            <li>
              <span className="num block font-medium text-ink">{split.creator}%</span>
              <span className="text-ink-2">Event creator</span>
            </li>
          </ul>
        </div>

        <div className="min-w-0">
          <div className="flex items-center justify-between gap-4">
            <h3 className="text-base font-semibold text-ink">Revenue so far</h3>
            <span className="text-xs text-ink-3">{mode === "chain" ? "Live from devnet" : "Preview data"}</span>
          </div>
          <div className="mt-5">
            <div className="text-sm text-ink-2">
              <Term tip="For each open event: p × fees booked in the YES world + (1 − p) × fees booked in the NO world, using the pool's odds p. Resolved events count only the winning world. Reality fees count in full.">
                Expected revenue
              </Term>
            </div>
            {snapshot ? (
              <Num value={expected} format={fmt} flash={false} className="mt-1 block text-3xl font-semibold text-ink" />
            ) : (
              <Skeleton className="mt-2 h-10 w-56" />
            )}
            <p className="mt-2 text-sm text-ink-3">
              <span className="num">p · fees in the YES world + (1 − p) · fees in the NO world</span>, summed over events, plus Reality.
            </p>
          </div>

          <div className="mt-8 flex h-2 w-full gap-[2px] overflow-hidden rounded-full bg-raised" aria-hidden="true">
            {booked > 0 && (
              <>
                <span className="h-full bg-yes transition-[width] duration-700" style={{ width: `${(yes / booked) * 100}%` }} />
                <span className="h-full bg-no transition-[width] duration-700" style={{ width: `${(no / booked) * 100}%` }} />
                <span className="h-full flex-1 bg-ink-2" />
              </>
            )}
          </div>
          <dl className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
            {[
              { k: "Booked in YES worlds", v: yes, dot: "bg-yes" },
              { k: "Booked in NO worlds", v: no, dot: "bg-no" },
              { k: "Booked in Reality", v: reality, dot: "bg-ink-2" },
            ].map((r) => (
              <div key={r.k} className="flex items-baseline justify-between gap-3 sm:block">
                <dt className="flex items-center gap-2 text-sm text-ink-2">
                  <span className={`h-2 w-2 rounded-full ${r.dot}`} aria-hidden="true" />
                  {r.k}
                </dt>
                <dd className="mt-1">{snapshot ? <Num value={r.v} format={fmt} flash={false} className="text-base font-medium text-ink" /> : <Skeleton className="h-6 w-24" />}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-6 text-sm text-ink-3">
            Of expected revenue, about <span className="num text-ink-2">{usd((expected * split.vault) / 100, 2)}</span> goes to liquidity providers,{" "}
            <span className="num text-ink-2">{usd((expected * split.protocol) / 100, 2)}</span> to the protocol and{" "}
            <span className="num text-ink-2">{usd((expected * split.creator) / 100, 2)}</span> to event creators.
          </p>
        </div>
      </div>

      <div className="mt-16 grid gap-10 border-t border-line pt-10 md:grid-cols-3 md:gap-0">
        {[
          {
            title: "Permissionless events",
            body: "Anyone can list an event with a bond and a resolution source, and earns 10% of its fees. That is how the catalogue grows: macro, crypto, sports, elections.",
            href: "/events#create",
            link: "Create an event",
          },
          {
            title: "Event Impact API",
            body: "What an event is worth to an asset, in dollars and percent, straight from traded prices. A data feed for desks, media and agents.",
            href: "/docs#impact-api",
            link: "Read the API",
          },
          {
            title: "Branch Engine SDK",
            body: "Existing Solana perp venues add conditional worlds to their own markets and share the revenue.",
            href: "/docs#sdk",
            link: "Read the SDK",
          },
        ].map((c, i) => (
          <div key={c.title} className={`min-w-0 md:px-8 ${i === 0 ? "md:pl-0" : "md:border-l md:border-line"} ${i === 2 ? "md:pr-0" : ""}`}>
            <h3 className="text-base font-semibold text-ink">{c.title}</h3>
            <p className="mt-2 text-sm text-ink-2">{c.body}</p>
            <Link href={c.href} className="link mt-3 inline-block text-sm">
              {c.link}
            </Link>
          </div>
        ))}
      </div>
    </LandingSection>
  );
}
