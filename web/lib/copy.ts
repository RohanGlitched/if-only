"use client";

import { useEffect, useState } from "react";
import type { EventAccount, Config } from "@/lib/data/types";
import type { MarketView } from "@/lib/data/derive";
import { SITE_URL } from "@/lib/site";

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

/** The page's own origin for code samples, so copy-paste works on whichever host serves the site. */
export function useOrigin(): string {
  const [o, setO] = useState(SITE_URL);
  useEffect(() => {
    setO(window.location.origin);
  }, []);
  return o;
}

export interface WorldPhrases {
  /** short end-of-branch names: "Fed hikes" / "Fed holds" */
  yes: string;
  no: string;
  /** for sentences: "the Fed hikes" */
  yesLong: string;
  noLong: string;
}

function money(v: number): string {
  return `$${v.toLocaleString("en-US", { maximumFractionDigits: v >= 1000 ? 0 : 2, minimumFractionDigits: v >= 1000 || Number.isInteger(v) ? 0 : 2 })}`;
}

/** Plain names for the two worlds of an event, for chart labels and the hero sentence. */
export function worldPhrases(e: Pick<EventAccount, "question" | "kind" | "cond">): WorldPhrases {
  const q = e.question.toLowerCase();
  if (e.kind === "oracle" && e.cond) {
    const sym = ["SOL", "BTC", "ETH"][e.cond.assetId] ?? "Price";
    const k = money(e.cond.threshold);
    const up = { s: `${sym} ≥ ${k}`, l: `${sym} ends at or above ${k}` };
    const dn = { s: `${sym} < ${k}`, l: `${sym} ends below ${k}` };
    const [y, n] = e.cond.cmp === "gte" ? [up, dn] : [dn, up];
    return { yes: y.s, no: n.s, yesLong: y.l, noLong: n.l };
  }
  if (/\b(fed|fomc)\b/.test(q) && /\b(raise|hike)/.test(q)) return { yes: "Fed hikes", no: "Fed holds", yesLong: "the Fed hikes", noLong: "the Fed holds" };
  if (/\b(fed|fomc)\b/.test(q) && /\bcut/.test(q)) return { yes: "Fed cuts", no: "No cut", yesLong: "the Fed cuts", noLong: "the Fed does not cut" };
  if (/\bcpi\b/.test(q)) return { yes: "CPI hot", no: "CPI cool", yesLong: "CPI runs hot", noLong: "CPI comes in cool" };
  return { yes: "YES", no: "NO", yesLong: "it happens", noLong: "it doesn't" };
}

/** "If the Fed hikes, SOL is priced" (the chart adds "$2.41 lower (−3.91%)"). */
export function impactCaption(e: Pick<EventAccount, "question" | "kind" | "cond">, symbol: string): string {
  return `If ${worldPhrases(e).yesLong}, ${symbol} is priced`;
}
