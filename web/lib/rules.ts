/**
 * Resolution rules, in exact words, for every event. One place so the terminal, the events page and the docs
 * say the same thing. Oracle events are generated from their on-chain condition; macro events are written out.
 */
import type { EventAccount } from "@/lib/data/types";

export interface RuleLink {
  label: string;
  href: string;
}

export interface Rules {
  /** one sentence: what decides YES */
  headline: string;
  /** the exact rule, as numbered clauses */
  clauses: string[];
  links: RuleLink[];
}

const SYMBOLS = ["SOL", "BTC", "ETH"] as const;
const PYTH_FEEDS: Record<number, { pair: string; page: string }> = {
  0: { pair: "SOL/USD", page: "https://www.pyth.network/price-feeds/crypto-sol-usd" },
  1: { pair: "BTC/USD", page: "https://www.pyth.network/price-feeds/crypto-btc-usd" },
  2: { pair: "ETH/USD", page: "https://www.pyth.network/price-feeds/crypto-eth-usd" },
};

const utcClock = (ts: number) => new Date(ts * 1000).toISOString().slice(11, 19);
const utcDay = (ts: number) => new Date(ts * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const money = (v: number) => `$${v.toLocaleString("en-US", { minimumFractionDigits: v >= 1000 ? 0 : 2, maximumFractionDigits: 2 })}`;

/**
 * The macro events' written rules, by event id. The question must match too, so a reused id on another cluster never
 * borrows these numbers. There is no fallback: an event without an entry shows only its on-chain question.
 */
const MACRO: { ids: number[]; match: RegExp; rules: Rules }[] = [
  {
    ids: [8],
    match: /\bFed\b.*\b(raise|hike)/i,
    rules: {
      headline: "YES if the Federal Reserve raises the federal funds target range at its December 8–9, 2026 meeting.",
      clauses: [
        "Resolves from the upper bound of the federal funds target range stated in the FOMC statement released on December 9, 2026.",
        "YES if that upper bound is higher than 4.00%. NO if it is 4.00% or lower.",
        "Source: the FOMC statement on federalreserve.gov. If the statement is delayed, the resolver waits for its first publication.",
      ],
      links: [{ label: "FOMC statements on federalreserve.gov", href: "https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm" }],
    },
  },
  {
    ids: [9],
    match: /\bCPI\b.*0\.3%/i,
    rules: {
      headline: "YES if US CPI-U rose 0.3% or more in November 2026, month over month, seasonally adjusted.",
      clauses: [
        "Resolves from the BLS Consumer Price Index for All Urban Consumers (CPI-U), all items, seasonally adjusted, month-over-month percent change for November 2026.",
        "Uses the figure as first published on December 10, 2026, rounded by BLS to one decimal place. Later revisions do not count.",
        "YES if that change is 0.3% or more. NO if it is 0.2% or less.",
        "If the release is delayed, the resolver waits for the first publication.",
      ],
      links: [{ label: "CPI release on bls.gov", href: "https://www.bls.gov/cpi/" }],
    },
  },
  {
    ids: [24],
    match: /\bCPI\b.*\bflat or higher\b/i,
    rules: {
      headline: "YES if US CPI-U was flat or higher in November 2026 (a change of 0.0% or more), month over month, seasonally adjusted.",
      clauses: [
        "Resolves from the BLS Consumer Price Index for All Urban Consumers (CPI-U), all items, seasonally adjusted, month-over-month percent change for November 2026.",
        "Uses the figure as first published on December 10, 2026, rounded by BLS to one decimal place. Later revisions do not count.",
        "YES if that change is 0.0% or more. NO if it is −0.1% or less.",
        "If the release is delayed, the resolver waits for the first publication.",
      ],
      links: [{ label: "CPI release on bls.gov", href: "https://www.bls.gov/cpi/" }],
    },
  },
];

/** The rules for an event; null for Reality. `pythAccount` is the on-chain price account for the condition asset, if known. */
export function rulesFor(ev: EventAccount, pythAccount?: string, cluster = "devnet"): Rules | null {
  if (ev.kind === "reality") return null;
  if (ev.kind === "oracle" && ev.cond) {
    const feed = PYTH_FEEDS[ev.cond.assetId];
    const sym = SYMBOLS[ev.cond.assetId] ?? "The asset";
    const at = `${utcClock(ev.resolveTs)} UTC on ${utcDay(ev.resolveTs)}`;
    const cmp = ev.cond.cmp === "gte" ? "at or above" : "below";
    const links: RuleLink[] = [];
    if (pythAccount) links.push({ label: `Pyth ${feed?.pair ?? sym} price account`, href: `https://explorer.solana.com/address/${pythAccount}?cluster=${cluster}` });
    if (feed) links.push({ label: `Pyth ${feed.pair} feed`, href: feed.page });
    return {
      headline: `YES if ${sym} is ${cmp} ${money(ev.cond.threshold)} at ${at}.`,
      clauses: [
        `Resolves from the first Pyth ${feed?.pair ?? sym} print at or after ${at}: the update whose previous publish time is before ${utcClock(ev.resolveTs)} and whose publish time is at or after it.`,
        `YES if that price is ${cmp} ${money(ev.cond.threshold)}; otherwise NO. Anyone can submit the price update; the program checks it is Pyth-verified and for this feed.`,
        "If nobody submits that update, then from 5 minutes after that time the earliest price the program sampled at or after it is used. If nobody has resolved the event an hour after that time, the admin may resolve it by hand from the Pyth record.",
      ],
      links,
    };
  }
  const hit = MACRO.find((m) => m.ids.includes(ev.id) && m.match.test(ev.question));
  if (hit) return hit.rules;
  return {
    headline: ev.question,
    clauses: ["Resolved by the event's resolver from the source linked here, at the resolution time shown."],
    links: ev.sourceUrl ? [{ label: "Resolution source", href: ev.sourceUrl }] : [],
  };
}

/** Short plain labels for each world of a manual (macro) event, for headlines and chart ends. */
export interface WorldLabel {
  /** chart end: "Fed hikes" */
  short: string;
  /** in a sentence: "the Fed hikes" */
  long: string;
}
const MACRO_LABELS: { ids: number[]; match: RegExp; yes: WorldLabel; no: WorldLabel }[] = [
  { ids: [8], match: /\b(Fed|FOMC)\b.*\b(raise|hike)/i, yes: { short: "Fed hikes", long: "the Fed hikes" }, no: { short: "Fed holds", long: "the Fed holds" } },
  { ids: [9], match: /\bCPI\b.*0\.3%/i, yes: { short: "CPI ≥ 0.3%", long: "CPI rises 0.3% or more" }, no: { short: "CPI under 0.3%", long: "CPI comes in under 0.3%" } },
  { ids: [24], match: /\bCPI\b.*\bflat or higher\b/i, yes: { short: "CPI flat or up", long: "CPI is flat or higher" }, no: { short: "CPI falls", long: "CPI falls" } },
];

/** World labels for a manual event, or null when none is written for it. */
export function macroLabels(ev: Pick<EventAccount, "id" | "question">): { yes: WorldLabel; no: WorldLabel } | null {
  const hit = MACRO_LABELS.find((m) => m.ids.includes(ev.id) && m.match.test(ev.question));
  return hit ? { yes: hit.yes, no: hit.no } : null;
}
