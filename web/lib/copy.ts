/** Plain-words copy shared by server and client components. */
import type { EventAccount, Config } from "@/lib/data/types";
import type { MarketView } from "@/lib/data/derive";
import { macroLabels } from "@/lib/rules";

/** "1 minute", "5 minutes", "2 hours", "1 day" */
export function span(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const pl = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  if (s >= 86400 && s % 86400 === 0) return pl(s / 86400, "day");
  if (s >= 3600 && s % 3600 === 0) return pl(s / 3600, "hour");
  if (s >= 60) return pl(Math.round(s / 60), "minute");
  return pl(s, "second");
}

/** How long before resolution trading in the worlds stops, for one event, from its own close_ts. */
export function closeLead(e: Pick<EventAccount, "closeTs" | "resolveTs">): string {
  return span(e.resolveTs - e.closeTs);
}

/** The range of close leads across events, e.g. "1 to 10 minutes", for copy that covers many events. */
export function closeLeadRange(events: Pick<EventAccount, "closeTs" | "resolveTs" | "kind">[]): string | null {
  const leads = events.filter((e) => e.kind !== "reality").map((e) => e.resolveTs - e.closeTs).filter((x) => x > 0 && x < 30 * 86400);
  if (!leads.length) return null;
  const lo = Math.min(...leads);
  const hi = Math.max(...leads);
  if (lo === hi) return span(lo);
  const unit = (s: number) => (s >= 3600 && s % 3600 === 0 ? "hour" : "minute");
  if (unit(lo) === unit(hi) && unit(lo) === "minute") return `${Math.round(lo / 60)} to ${Math.round(hi / 60)} minutes`;
  return `${span(lo)} to ${span(hi)}`;
}

/** Impact of one market in consistent units: "SOL −$0.94 (−1.52%)". Null when the worlds price it the same. */
export function impactText(m: Pick<MarketView, "symbol" | "impact" | "impactPct"> | null | undefined): string | null {
  if (!m || Math.abs(m.impactPct) < 0.0005) return null;
  const a = Math.abs(m.impact);
  const usd = a < 0.01 ? "<$0.01" : `$${a.toLocaleString("en-US", { minimumFractionDigits: a >= 1000 ? 0 : 2, maximumFractionDigits: a >= 1000 ? 0 : 2 })}`;
  const sign = m.impact > 0 ? "+" : "−";
  const p = Math.abs(m.impactPct * 100);
  return `${m.symbol} ${sign}${usd} (${sign}${p.toFixed(p >= 10 ? 1 : 2)}%)`;
}

/** Just the money part: "−$0.94". */
export function impactUsd(m: Pick<MarketView, "impact" | "impactPct">): string | null {
  if (Math.abs(m.impactPct) < 0.0005) return null;
  const a = Math.abs(m.impact);
  const s = a < 0.01 ? "<$0.01" : `$${a.toLocaleString("en-US", { minimumFractionDigits: a >= 1000 ? 0 : 2, maximumFractionDigits: a >= 1000 ? 0 : 2 })}`;
  return `${m.impact > 0 ? "+" : "−"}${s}`;
}

/** The oracle age limit the program applies to new risk, in words. Null when the Config does not carry it yet. */
export function stalenessText(c: Config | undefined | null): { risk: string | null; loose: string | null } {
  if (!c || !c.maxStaleness) return { risk: null, loose: null };
  return {
    risk: c.maxStalenessRisk ? span(c.maxStalenessRisk) : null,
    loose: span(c.maxStaleness),
  };
}

export interface WorldPhrases {
  /** short end-of-branch names: "Fed hikes" / "Fed holds" */
  yes: string;
  no: string;
  /** for sentences: "the Fed hikes", "BTC is at or above $48,000 at 00:00 UTC on Monday" */
  yesLong: string;
  noLong: string;
  /** the same without the time, for short captions: "BTC is at or above $48,000" */
  yesBare: string;
  noBare: string;
  /** the negation that follows the sentence: "If it doesn't" / "If it isn't" */
  ifNot: string;
}

type EvLike = Pick<EventAccount, "id" | "question" | "kind" | "cond" | "resolveTs">;

function money(v: number): string {
  return `$${v.toLocaleString("en-US", { maximumFractionDigits: v >= 1000 ? 0 : 2, minimumFractionDigits: v >= 1000 || Number.isInteger(v) ? 0 : 2 })}`;
}

/**
 * Short and exact: "at 09:00 UTC" or "at midnight UTC" within a day; "on Monday" when it is 00:00 UTC that day
 * within a week ("at 16:00 UTC Monday" otherwise); "on Dec 14" further out.
 */
export function whenPhrase(ts: number, now: number): string {
  const d = new Date(ts * 1000);
  const time = d.toISOString().slice(11, 16);
  const midnight = time === "00:00";
  const left = ts - now;
  if (left > 0 && left < 20 * 3600) return midnight ? "at midnight UTC" : `at ${time} UTC`;
  const day =
    left > 0 && left < 6.5 * 86400
      ? d.toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" })
      : d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  return midnight ? `on ${day}` : `at ${time} UTC ${day}`;
}

/** Plain names for the two worlds of an event, for chart labels and the hero sentence. */
export function worldPhrases(e: EvLike, now = Math.floor(Date.now() / 1000)): WorldPhrases {
  if (e.kind === "oracle" && e.cond) {
    const sym = ["SOL", "BTC", "ETH"][e.cond.assetId] ?? "Price";
    const k = money(e.cond.threshold);
    const when = whenPhrase(e.resolveTs, now);
    const up = { s: `${sym} ≥ ${k}`, l: `${sym} is at or above ${k}` };
    const dn = { s: `${sym} < ${k}`, l: `${sym} is below ${k}` };
    const [y, n] = e.cond.cmp === "gte" ? [up, dn] : [dn, up];
    return { yes: y.s, no: n.s, yesLong: `${y.l} ${when}`, noLong: `${n.l} ${when}`, yesBare: y.l, noBare: n.l, ifNot: "If it isn't" };
  }
  const m = macroLabels(e);
  if (m) return { yes: m.yes.short, no: m.no.short, yesLong: m.yes.long, noLong: m.no.long, yesBare: m.yes.long, noBare: m.no.long, ifNot: "If it doesn't" };
  return { yes: "YES", no: "NO", yesLong: "it happens", noLong: "it doesn't happen", yesBare: "YES happens", noBare: "NO happens", ifNot: "If it doesn't" };
}

/** "If the Fed hikes, SOL is priced" (the chart adds "$2.41 lower (−3.91%)"). */
export function impactCaption(e: EvLike, symbol: string): string {
  return `If ${worldPhrases(e).yesBare}, ${symbol} is priced`;
}

export const HERO_FALLBACK = { lead: "Long SOL only if the Fed hikes.", back: "If it doesn't, your dollar comes back." };

/**
 * The hero sentence for an event and market: long in the world where the asset is priced higher, so the words
 * always agree with the chart. "Long SOL only if BTC is at or above $48,000 at 00:00 UTC on Monday. If it isn't, your dollar comes back."
 */
export function heroHeadline(e: EvLike, m: Pick<MarketView, "symbol" | "cYes" | "cNo"> | null, now: number): { lead: string; back: string } {
  if (!m) return HERO_FALLBACK;
  const w = worldPhrases(e, now);
  if (w.yesLong === "it happens") return HERO_FALLBACK;
  const cond = m.cYes >= m.cNo ? w.yesLong : w.noLong;
  return { lead: `Long ${m.symbol} only if ${cond}.`, back: `${w.ifNot}, your dollar comes back.` };
}
