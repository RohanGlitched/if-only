/** Which event the landing hero features. Pure, so the server and the browser pick the same one. */
import type { EventView } from "@/lib/data/derive";
import { heroHeadline } from "@/lib/copy";

/** The hero never features an event that resolves within six hours (no flash events). */
const MIN_RUNWAY = 6 * 3600;

export interface HeroPick {
  eventId: number;
  marketIdx: number;
  lead: string;
  back: string;
}

/** Index of the market with the largest |impact|, skipping the event's own condition asset. */
export function heroMarket(v: EventView): { idx: number; impact: number } {
  let idx = -1;
  let best = -1;
  v.markets.forEach((m, i) => {
    if (v.event.cond && m.assetId === v.event.cond.assetId) return;
    const a = Math.abs(m.impactPct);
    if (a > best) {
      best = a;
      idx = i;
    }
  });
  return idx < 0 ? { idx: 0, impact: Math.abs(v.markets[0]?.impactPct ?? 0) } : { idx, impact: best };
}

/**
 * Among open events with at least six hours to run (else the flagship events), the one whose worlds disagree most
 * (largest |impact|), with the headline sentence that matches its chart.
 */
export function pickHero(views: EventView[], now: number, flagship: number[] = []): HeroPick | null {
  const flag = new Set(flagship);
  const open = views.filter((v) => v.event.id !== 0 && v.event.status === "open");
  const runway = open.filter((v) => v.tradable && v.event.resolveTs - now > MIN_RUNWAY);
  const pool = runway.length ? runway : open.filter((v) => flag.has(v.event.id));
  if (!pool.length) return null;
  const best = pool
    .map((v) => ({ v, ...heroMarket(v) }))
    .sort((a, b) => b.impact - a.impact || Number(flag.has(b.v.event.id)) - Number(flag.has(a.v.event.id)) || b.v.volume - a.v.volume)[0];
  const h = heroHeadline(best.v.event, best.v.markets[best.idx] ?? null, now);
  return { eventId: best.v.event.id, marketIdx: best.idx, ...h };
}
