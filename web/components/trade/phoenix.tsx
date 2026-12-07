"use client";

/** The live Phoenix (mainnet) perp mark for a Reality market, from /api/phoenix (Phoenix's public API, cached server-side). */
import { useSyncExternalStore } from "react";
import { Term } from "@/components/ui/primitives";
import { signedPct, usd } from "@/lib/format";
import { realityVsPhoenix as spread } from "@/lib/data/trading";

export interface PhoenixMark {
  symbol: string;
  mark: number;
  oracle: number | null;
  fundingAnnual: number | null;
  ts: number;
}

const store = {
  marks: null as PhoenixMark[] | null,
  fetchedAt: 0,
  listeners: new Set<() => void>(),
  timer: null as ReturnType<typeof setInterval> | null,
  async load() {
    try {
      const r = await fetch("/api/phoenix", { cache: "no-store" });
      if (!r.ok) return;
      const j = (await r.json()) as { markets?: PhoenixMark[]; fetchedAt?: number };
      if (Array.isArray(j.markets) && j.markets.length) {
        this.marks = j.markets;
        this.fetchedAt = j.fetchedAt ?? Math.floor(Date.now() / 1000);
        this.listeners.forEach((l) => l());
      }
    } catch {}
  },
};

function subscribe(l: () => void) {
  store.listeners.add(l);
  if (!store.timer) {
    store.load();
    store.timer = setInterval(() => document.visibilityState !== "hidden" && store.load(), 15_000);
  }
  return () => {
    store.listeners.delete(l);
    if (store.listeners.size === 0 && store.timer) {
      clearInterval(store.timer);
      store.timer = null;
    }
  };
}

export function usePhoenixMark(symbol: string | undefined): PhoenixMark | null {
  const marks = useSyncExternalStore(
    subscribe,
    () => store.marks,
    () => null,
  );
  return (symbol && marks?.find((m) => m.symbol === symbol)) || null;
}

export const PHOENIX_TIP =
  "The live mark of the same perp on Phoenix, a Solana mainnet perps exchange, from its public market-data API. If Only runs on devnet with practice dollars and Pyth prices, so this is a reference, not a quote you can trade here.";

/** "Phoenix (mainnet) $62.62" */
export function PhoenixLine({ symbol, className = "" }: { symbol: string; className?: string }) {
  const p = usePhoenixMark(symbol);
  if (!p) return null;
  return (
    <span className={`num ${className}`}>
      <Term tip={PHOENIX_TIP}>Phoenix (mainnet)</Term> {usd(p.mark)}
    </span>
  );
}

/** Reality's mark minus Phoenix's, as a share of Phoenix's: positive when Reality trades higher. */
export function realityVsPhoenix(realityMark: number, p: PhoenixMark | null): number | null {
  return spread(realityMark, p?.mark);
}

export function SpreadText({ spread }: { spread: number | null }) {
  if (spread === null) return <span className="font-normal text-ink-3">—</span>;
  return <span className="text-ink">{signedPct(spread, 2)}</span>;
}
