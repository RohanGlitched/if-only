/** Which event the landing hero features. Pure, so the server and the browser pick the same one. */
import type { EventView } from "@/lib/data/derive";
import { heroHeadline, worldsTraded } from "@/lib/copy";

/** The hero prefers events with at least six hours to run (no flash events). */
const MIN_RUNWAY = 6 * 3600;
/** If nothing believable has six hours, an event with an hour to run will do. */
const SHORT_RUNWAY = 3600;
/** A world gap larger than this (fraction of spot) reads as implausible on a first look. */
export const PLAUSIBLE_MAX = 0.08;
/** Below this the two worlds look the same, which shows nothing. */
const VISIBLE_MIN = 0.002;

export interface HeroPick {
  eventId: number;
  marketIdx: number;
  lead: string;
  back: string;
}

/**
 * Index of the market with the largest |impact|, skipping the event's own condition asset. A market where one world
 * is untraded counts as no impact (the public API's rule): its gap is one world's premium, not the event's.
 */
export function heroMarket(v: EventView): { idx: number; impact: number } {
  let idx = -1;
  let best = -1;
  v.markets.forEach((m, i) => {
    if (v.event.cond && m.assetId === v.event.cond.assetId) return;
    const a = worldsTraded(m) ? Math.abs(m.impactPct) : 0;
    if (a > best) {
      best = a;
      idx = i;
    }
  });
  return idx < 0 ? { idx: 0, impact: Math.abs(v.markets[0]?.impactPct ?? 0) } : { idx, impact: best };
}

/**
 * The showcase rule, shared by the hero and the /events featured card: both worlds of the headline market traded, a
 * visible world gap under about 8% of spot, and two-sided odds (10–90%).
 */
export function isPlausible(v: EventView): boolean {
  if (v.pAmm == null || v.pAmm < 0.1 || v.pAmm > 0.9) return false;
  const { idx, impact } = heroMarket(v);
  const m = v.markets[idx];
  return !!m && worldsTraded(m) && impact >= VISIBLE_MIN && impact <= PLAUSIBLE_MAX;
}

/**
 * Open events the hero can feature, best first. A believable world gap (visible, under about 8% of spot) comes
 * first, largest first: with six hours to run, then with an hour. After those, every other event with six hours
 * to run, largest gap first; if none is left, the rest of the open events.
 */
export function rankHero(views: EventView[], now: number, flagship: number[] = []): EventView[] {
  const flag = new Set(flagship);
  const open = views.filter((v) => v.event.id !== 0 && v.event.status === "open" && v.tradable && v.pAmm != null);
  const scored = open.map((v) => ({ v, ...heroMarket(v), left: v.event.resolveTs - now }));
  // believable: both worlds priced, a visible gap under about 8%, and two-sided odds (a 1% world shows nothing)
  const plausible = (x: (typeof scored)[number]) => isPlausible(x.v);
  const byImpact = (a: (typeof scored)[number], b: (typeof scored)[number]) =>
    b.impact - a.impact || Number(flag.has(b.v.event.id)) - Number(flag.has(a.v.event.id)) || b.v.volume - a.v.volume;
  const tiers = [
    scored.filter((x) => plausible(x) && x.left > MIN_RUNWAY),
    scored.filter((x) => plausible(x) && x.left > SHORT_RUNWAY && x.left <= MIN_RUNWAY),
    // then the rest with six hours to run: two-sided odds first, larger gaps first
    scored.filter((x) => !plausible(x) && x.left > MIN_RUNWAY && x.v.pAmm! >= 0.1 && x.v.pAmm! <= 0.9),
    scored.filter((x) => !plausible(x) && x.left > MIN_RUNWAY),
  ];
  const seen = new Set<number>();
  const out: EventView[] = [];
  for (const t of tiers)
    for (const x of t.sort(byImpact))
      if (!seen.has(x.v.event.id)) {
        seen.add(x.v.event.id);
        out.push(x.v);
      }
  if (!out.length) return scored.sort(byImpact).map((x) => x.v);
  return out;
}

/** The featured event and market, with the headline sentence that matches its chart. */
export function pickHero(views: EventView[], now: number, flagship: number[] = []): HeroPick | null {
  const best = rankHero(views, now, flagship)[0];
  if (!best) return null;
  const { idx } = heroMarket(best);
  const h = heroHeadline(best.event, best.markets[idx] ?? null, now);
  return { eventId: best.event.id, marketIdx: idx, ...h };
}
