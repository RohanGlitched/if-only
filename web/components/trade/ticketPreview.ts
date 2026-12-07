"use client";

import { useSyncExternalStore } from "react";
import type { World } from "@/lib/data/types";

/** What the open ticket would trade, so the chart's lens can say what it is worth in the other world. */
export interface TicketPreview {
  eventId: number;
  world: World;
  marketIdx: number;
  /** signed size in asset units */
  size: number;
  entry: number;
  symbol: string;
}

let current: TicketPreview | null = null;
const listeners = new Set<() => void>();

export function setTicketPreview(p: TicketPreview | null) {
  const same =
    (p === null && current === null) ||
    (p !== null &&
      current !== null &&
      p.eventId === current.eventId &&
      p.world === current.world &&
      p.marketIdx === current.marketIdx &&
      Math.abs(p.size - current.size) < 1e-9 &&
      Math.abs(p.entry - current.entry) < 1e-6);
  if (same) return;
  current = p;
  listeners.forEach((l) => l());
}

export function useTicketPreview(eventId: number): TicketPreview | null {
  const v = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
    () => null,
  );
  return v && v.eventId === eventId ? v : null;
}
