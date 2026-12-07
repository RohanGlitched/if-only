/** Pure helpers for odds in the public API and pages: when swaps stop, and how to word odds once the pool is closed. */
import type { EventAccount } from "@/lib/data/types";
import { swapCutoff } from "@/lib/data/trading";

/**
 * When odds swaps stop (unix seconds), as the program's Event::swap_cutoff(min_lead): close_ts, and for oracle events
 * also a quarter of the pool's life before resolve_ts (60 s to 2 h), and at least Config.swap_cutoff_min (300 s) before it.
 */
export function swapCloseTs(ev: Pick<EventAccount, "kind" | "closeTs" | "resolveTs" | "pool">, minLead?: number): number {
  return swapCutoff(ev, minLead);
}

const pct = (p: number) => (p < 0.01 ? "<1%" : p > 0.99 ? ">99%" : `${Math.round(p * 100)}%`);

/** "Pool closed at 75%; model now 93%" once swaps have stopped on an open event; null while swaps are open. */
export function closedOddsNote(pPool: number | null, pModel: number | null, swapsOpen: boolean): string | null {
  if (swapsOpen || pPool === null) return null;
  return pModel === null ? `Pool closed at ${pct(pPool)}` : `Pool closed at ${pct(pPool)}; model now ${pct(pModel)}`;
}
