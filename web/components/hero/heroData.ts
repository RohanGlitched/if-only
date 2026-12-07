/** Pure helpers that turn a snapshot into what the split hero shows. Shared by the server render and the client. */
import type { EventView, MarketView } from "@/lib/data/derive";
import { heroMarket } from "@/lib/hero";
import { worldPhrases } from "@/lib/copy";

const MIN_RUNWAY = 6 * 3600;

export interface HeroWorlds {
  eventId: number;
  marketIdx: number;
  question: string;
  p: number;
  m: MarketView;
  /** a second market of the same event, for "BTC $53,799 in this world" */
  other: MarketView | null;
  yesLine: string;
  noLine: string;
  yesShort: string;
  noShort: string;
  resolveTs: number;
}

/** Open events the hero can feature, best first: at least six hours to run, flagship events first. */
export function heroCandidates(views: EventView[], now: number, flagship: number[] = []): EventView[] {
  const flag = new Set(flagship);
  const open = views.filter((v) => v.event.id !== 0 && v.event.status === "open" && v.tradable && v.pAmm != null);
  const runway = open.filter((v) => v.event.resolveTs - now > MIN_RUNWAY);
  const pool = runway.length ? runway : open;
  return pool
    .map((v) => ({ v, ...heroMarket(v) }))
    .sort((a, b) => b.impact - a.impact || Number(flag.has(b.v.event.id)) - Number(flag.has(a.v.event.id)) || b.v.volume - a.v.volume)
    .map((x) => x.v);
}

export function heroWorlds(v: EventView, now: number): HeroWorlds | null {
  const { idx } = heroMarket(v);
  const m = v.markets[idx];
  if (!m) return null;
  const w = worldPhrases(v.event, now);
  const other = v.markets.find((x, i) => i !== idx && (!v.event.cond || x.assetId !== v.event.cond.assetId)) ?? v.markets.find((_, i) => i !== idx) ?? null;
  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  return {
    eventId: v.event.id,
    marketIdx: idx,
    question: v.event.question,
    p: v.pAmm ?? 0.5,
    m,
    other,
    yesLine: `If ${w.yesLong}`.replace(/^If If /, "If "),
    noLine: w.yesLong === "it happens" ? "If it doesn't" : `If ${w.noLong}`,
    yesShort: cap(w.yes),
    noShort: cap(w.no),
    resolveTs: v.event.resolveTs,
  };
}

/** Short tab label: "ETH ≥ $1,496 on Dec 14", "Fed hikes on Dec 9". */
export function tabLabel(v: EventView): string {
  const w = worldPhrases(v.event, v.event.resolveTs - 30 * 86400);
  const d = new Date(v.event.resolveTs * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  return `${w.yes}, ${d}`;
}

/** The seam's resting place on screen: p, kept inside 22–78% so the smaller world's figures stay legible. */
export function seamOf(p: number): number {
  return Math.min(0.78, Math.max(0.22, p));
}
