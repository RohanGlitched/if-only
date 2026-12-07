"use client";

import type { EventAccount } from "@/lib/data/types";
import { useData } from "@/components/data/DataProvider";
import { Term } from "@/components/ui/primitives";
import { usd } from "@/lib/format";
import { resolveTimingLine, resolvingState } from "@/lib/data/trading";
import { localZone, utcTimeFull } from "./common";

const SYM = ["SOL", "BTC", "ETH"] as const;

/** "17:05:00 GMT+5:30" with the exact UTC time on hover: the resolving state counts seconds. */
export function WhenSec({ ts, className = "" }: { ts: number; className?: string }) {
  const d = new Date(ts * 1000);
  const t = d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
  return (
    <Term tip={utcTimeFull(ts)} className={className}>
      <time dateTime={d.toISOString()} className="num">
        {t} {localZone()}
      </time>
    </Term>
  );
}

/** "0:42" elapsed. */
export function elapsed(s: number): string {
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
}

/** Seconds since the resolution time while the outcome has not landed, or null. */
export function useResolving(ev: EventAccount | null | undefined) {
  const { now } = useData();
  return ev ? resolvingState(ev, now) : null;
}

/**
 * The first sampled oracle price at or after the resolution time, if the program's price history already holds one:
 * the price the sampled path resolves from. Null until it appears.
 */
export function useFirstPriceAfter(ev: EventAccount | null | undefined): { ts: number; price: number } | null {
  const { snapshot } = useData();
  if (!ev || !ev.cond) return null;
  const o = snapshot?.oracles.find((x) => x.assetId === ev.cond!.assetId);
  const s = o?.history.filter((h) => h.ts >= ev.resolveTs).sort((a, b) => a.ts - b.ts)[0];
  return s ? { ts: s.ts, price: s.price } : null;
}

/**
 * The resolving state, from resolve_ts until the outcome lands: what it is waiting for, a live timer, and the fallback.
 * Replaces "Resolves in 0s" in the header, the ticket and the mobile bar.
 */
export function ResolvingPanel({ ev, className = "" }: { ev: EventAccount; className?: string }) {
  const r = useResolving(ev);
  const first = useFirstPriceAfter(ev);
  const { now } = useData();
  if (!r) return null;
  const late = r.since > 60;
  const sym = ev.cond ? SYM[ev.cond.assetId] : null;
  const side = first && ev.cond ? ((ev.cond.cmp === "gte" ? first.price >= ev.cond.threshold : first.price < ev.cond.threshold) ? "YES" : "NO") : null;
  return (
    <div className={`flex flex-col gap-1.5 rounded-[10px] border border-line bg-raised px-3.5 py-3 text-sm ${className}`} role="status" aria-live="polite">
      <div className="flex items-center justify-between gap-3">
        <span className="inline-flex items-center gap-2 font-medium text-ink">
          <span aria-hidden="true" className="relative flex h-2 w-2">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-ink-2 opacity-60 motion-reduce:hidden" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-ink" />
          </span>
          Resolving
        </span>
        <span className="num text-ink-2">{elapsed(r.since)}</span>
      </div>
      <p className="text-ink-2">
        {ev.kind === "oracle" ? (
          <>
            {late ? (
              <>Waiting for the first Pyth price after <WhenSec ts={ev.resolveTs} className="text-ink" />.</>
            ) : (
              <Term tip={resolveTimingLine()}>
                Waiting for the first Pyth price after <WhenSec ts={ev.resolveTs} className="text-ink" />
              </Term>
            )}
          </>
        ) : (
          <>Waiting for the resolver to post the outcome.</>
        )}
      </p>
      {first && sym && side && (
        <p className="num text-ink-2">
          First price after: <span className="text-ink">{sym} {usd(first.price)}</span> at <WhenSec ts={first.ts} />,{" "}
          <span className={side === "YES" ? "text-yes" : "text-no-ink"}>{side}</span> side
        </p>
      )}
      {ev.kind === "oracle" && (
        <p className={`num text-xs ${late ? "text-ink-2" : "text-ink-3"}`}>
          {late && r.fallbackTs > now ? (
            <>
              No Pyth update yet. The fallback resolves from sampled history at <WhenSec ts={r.fallbackTs} />, in {elapsed(r.fallbackTs - now)}.
            </>
          ) : late ? (
            <>Fallback open: the keeper resolves from sampled history within seconds.</>
          ) : (
            <>
              If none lands, sampled history decides from <WhenSec ts={r.fallbackTs} />.
            </>
          )}
        </p>
      )}
    </div>
  );
}
