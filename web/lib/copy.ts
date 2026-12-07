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

/**
 * Both worlds carry a traded price of their own. The public API's rule: a world nobody has traded sits at spot, so an
 * impact against it is one world's premium, not the event's. Markets without world detail count as traded.
 */
export function worldsTraded(m: Partial<Pick<MarketView, "worlds">> | null | undefined): boolean {
  if (!m?.worlds) return true;
  return m.worlds[0].premium !== 0 && m.worlds[1].premium !== 0;
}

/** Impact of one market in consistent units: "SOL −$0.94 (−1.52%)". Null when the worlds price it the same or either world is untraded. */
export function impactText(m: (Pick<MarketView, "symbol" | "impact" | "impactPct"> & Partial<Pick<MarketView, "worlds">>) | null | undefined): string | null {
  if (!m || Math.abs(m.impactPct) < 0.0005 || !worldsTraded(m)) return null;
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

export const HERO_FALLBACK = { lead: "Bet SOL rises only if the Fed hikes.", back: "If it doesn't, your dollar comes back." };

/**
 * The hero sentence for an event and market: long in the world where the asset is priced higher, so the words
 * always agree with the chart. "Long SOL only if BTC is at or above $48,000 at 00:00 UTC on Monday. If it isn't, your dollar comes back."
 */
export function heroHeadline(e: EvLike, m: Pick<MarketView, "symbol" | "cYes" | "cNo"> | null, now: number): { lead: string; back: string } {
  if (!m) return HERO_FALLBACK;
  const w = worldPhrases(e, now);
  if (w.yesLong === "it happens") return HERO_FALLBACK;
  const cond = m.cYes >= m.cNo ? w.yesLong : w.noLong;
  return { lead: `Bet ${m.symbol} rises only if ${cond}.`, back: `${w.ifNot}, your dollar comes back.` };
}

const fmtK = (v: number) => (v >= 10_000 ? `$${(v / 1000).toFixed(1)}k` : money(v));
const fmtPx = (v: number) => `$${v.toLocaleString("en-US", { minimumFractionDigits: v >= 1000 ? 0 : 2, maximumFractionDigits: v >= 1000 ? 0 : 2 })}`;

/**
 * The hero's believability line: what each world implies for the condition asset itself, then the traded asset.
 * "If BTC ends the week above $48,080 (that world averages about $54.7k), SOL is priced at $69.45; if not, $55.85."
 * `expect` comes from lib/modelView conditionExpectations; null drops the parenthesis.
 */
export function heroWorldsLine(
  e: EvLike,
  m: Pick<MarketView, "symbol" | "cYes" | "cNo">,
  expect: { asset: string; yes: number; no: number } | null,
  now = Math.floor(Date.now() / 1000),
): string | null {
  if (e.kind !== "oracle" || !e.cond) return null;
  const sym = ["SOL", "BTC", "ETH"][e.cond.assetId] ?? "Price";
  const left = e.resolveTs - now;
  const horizon = left > 3 * 86400 ? "ends the week" : left > 20 * 3600 ? "ends the period" : "is";
  const k = money(e.cond.threshold);
  const yesSide = e.cond.cmp === "gte" ? `above ${k}` : `below ${k}`;
  const avg = expect && expect.asset === sym ? ` (that world averages about ${fmtK(expect.yes)})` : "";
  return `If ${sym} ${horizon} ${yesSide}${avg}, ${m.symbol} is priced at ${fmtPx(m.cYes)}; if not, ${fmtPx(m.cNo)}.`;
}

// ---------------------------------------------------------------------------------------------------------------
// Facts and rules in words. One place, so the landing, docs, events, vault, README and the redesign say the same.
// Each mirrors programs/if_only/src (state.rs constants and DESIGN-NOTES.md). Update here when the program changes.
// ---------------------------------------------------------------------------------------------------------------

/** Price-event resolution, exactly as resolve_oracle does it (v3: sample fallback opens 300 s after resolve_ts). */
export const RESOLUTION_RULE =
  "A price event resolves from the canonical Pyth update: the one whose previous publish time is before the resolve time and whose publish time is at or after it. Since program v4 it resolves at once when the program has stored that update as a sample, or when anyone passes it in. Otherwise, from 5 minutes after the resolve time, the earliest price sample the program stored at or after the resolve time is used.";

/**
 * What actually happens on devnet today (every price event so far has path "sample" in /api/v1/events). Shown next to
 * the rule until program v4 resolves at the deadline itself.
 */
export const RESOLUTION_PATH_NOTE =
  "Program v4 resolves a price event at once when the program has stored Pyth's canonical update for the resolve time as a sample. Devnet's sponsored Pyth feeds are pushed every 10 to 20 seconds, so that update is often not in the feed; then, from 5 minutes after the resolve time, the earliest stored sample at or after it decides.";

/** The same, short, for a card that already states the rule. */
export const RESOLUTION_PATH_SHORT = "It resolves at once when the program has stored Pyth's update for that second; otherwise from the earliest stored sample, 5 minutes after.";

/** One resolved event's path, from /api/v1/events resolution fields: "Resolved from the stored sample at 11:15:04 UTC, $62.05". */
export function resolutionPathLine(r: { path?: string | null; publish_time?: number | null; resolved_price?: number | null } | null | undefined): string | null {
  if (!r || !r.path) return null;
  const at = r.publish_time ? ` at ${new Date(r.publish_time * 1000).toISOString().slice(11, 19)} UTC` : "";
  const px = typeof r.resolved_price === "number" ? `, ${money(r.resolved_price)}` : "";
  if (r.path === "sample") return `Resolved from the program's stored Pyth sample${at}${px}.`;
  if (r.path === "stored_update" || r.path === "canonical_sample") return `Resolved at once from the stored canonical Pyth update${at}${px}.`;
  if (r.path === "pyth_update") return `Resolved from the canonical Pyth update${at}${px}.`;
  return `Resolved by the admin from the Pyth record${at}${px}.`;
}

/** The swap fee (program v3 and later): Config swap_fee_bps 30, ramped by swap_fee_ramp_pct 200 toward the swap_fee_max_bps 90 cap. Price-event pools stop swaps a quarter of their life early, so they top out near 75 bps. */
export function swapFeeLine(cfg?: { swapFeeBps?: number; swapFeeRampPct?: number; swapFeeMaxBps?: number } | null): string {
  const base = cfg?.swapFeeBps ?? 30;
  const max = cfg?.swapFeeMaxBps ?? 90;
  const ramp = cfg?.swapFeeRampPct ?? 200;
  if (!ramp || !max || max <= base) return `${base} bps per odds swap`;
  return `${base} bps per odds swap when a pool opens, rising toward a ${max} bps cap (price events stop swaps before reaching it, near 75 bps)`;
}
export const SWAP_FEE_SHORT = "0.30% on odds swaps when a pool opens, rising toward a 0.90% cap (price events stop swaps before reaching it, near 0.75%)";

/** Click to confirmed on devnet, as measured end to end (wallet tests: 2.2–3.6 s per step through the relayer). */
export const CONFIRM_LINE = "a trade confirms about 2.5 seconds after the click";

/** The admin's fallback on price events. Disclose it wherever price events are said to need no resolver. */
export const ADMIN_FALLBACK = "If nobody has resolved a price event an hour after its resolve time, the admin key may resolve it by hand.";

/** Short form for tables and one-line answers. */
export const RESOLUTION_SHORT =
  "Resolve from Pyth: anyone can submit the canonical Pyth update (previous publish time before the resolve time, publish time at or after it); without it, from 5 minutes after the resolve time, the earliest stored sample at or after that time. If nobody has resolved it after an hour, the admin may resolve it by hand.";

/** Landing: LAND_OWNER_WINDOW = 600 s. */
export const LANDING_RULE = "For the first 10 minutes after resolution only the owner can land an account; after that anyone can run the landing crank.";

/** Swap cutoff: SWAP_CUTOFF_DIV 4, clamped to SWAP_CUTOFF_MIN 60 s .. SWAP_CUTOFF_MAX 2 h. */
export const SWAP_CUTOFF_RULE =
  "Odds swaps on a price event stop for the last quarter of the pool's life, at least 5 minutes and at most 2 hours before resolution. A week-long event stops swaps 2 hours before the end.";

/** Oracle staleness: DEFAULT_MAX_STALENESS_RISK 120 s; the Oracle PDA does keep the last price. */
export const STALENESS_LINE =
  "Each trade passes the newest Pyth update. Anything older than 2 minutes is refused for new risk. The program also stores the last verified price and a short history, which resolution and liquidations can read.";

/** Bonds: public creators post a slashable bond; public listing is off on devnet. */
export const BOND_LINE =
  "On chain, a public creator posts a bond that the admin can slash for 24 hours after a bad resolution. On devnet public listing is switched off (max_alloc_public = 0), so proposals are reviewed before they go live.";

/** The team's share of fees today. */
export const TEAM_CUT =
  "Fees split 70% to the World Vault, 20% to the protocol and 10% to the event's creator. The team creates every event today, so the protocol's 20% and the creator's 10% both go to the team.";

/** Wallet counts: never "people". */
export function walletsLabel(n: number): string {
  return `${n.toLocaleString("en-US")} other wallet${n === 1 ? "" : "s"}`;
}
export const WALLETS_NOTE = "Wallets other than our market-making bots. Many are our own test runs.";

/** Ecosystem wording: no implied partnerships. */
export const ECOSYSTEM_HEADING = "Built for the Solana ecosystem";
export const ECOSYSTEM_LINES = [
  "Solflare (integrated): an Open in Solflare link opens If Only in Solflare's in-app browser on phones.",
  "Phoenix (live): the trade pages show Phoenix's mainnet mark next to each world's price.",
  "Solana Actions (live): every event has a Blink at ifonlymarkets.xyz/blink/<id> that any wallet can sign, with no SOL needed.",
  "PREDICT (twins created): events 17, 18 and the macro events 8, 9 and 24 have twin markets on PREDICT's pm-AMM, awaiting liquidity from its devnet faucet (about 20 mUSDC a day).",
  "Planned: SDK integration inside perp venues, and a World Vault that hedges its net exposure on Phoenix.",
];
/** Kept for callers that cite Phoenix in one line. */
export const PHOENIX_PLANNED = "Phoenix's mainnet mark is live on the trade pages; SDK integration inside perp venues such as Phoenix is next.";

/** Event Impact API pricing. No prices are set. */
export const IMPACT_API_PRICING = "Free and keyless for public data today. Paid tiers for history, streaming and SLAs are planned; no prices are set.";

/** Where the house market makers' prices come from, with the caveat when the book is off its target. */
export const MODEL_QUOTE_LINE =
  "House market makers quote toward a published model. Where the traded book is still off the model, both numbers are shown side by side.";

/** Why short flash events cost LPs, and the fixes. */
export const FLASH_LP_COST =
  "Short flash events cost the vault: once the price crosses the threshold near the end, arbitrage walks the odds pool to 99% and the liquidity provider pays the difference (loss-versus-rebalancing). The fixes are pools sized to each event's demand and a swap fee that rises as resolution nears.";

/** Account rent, from chain. `sol` comes from /api/facts world_account.rent_lamports. */
export function rentLine(sol: number | null, usd: number | null, relayerPays: boolean): string {
  const amt = sol === null ? "a small rent deposit" : `about ${sol.toFixed(4)} SOL of rent${usd !== null ? ` (about $${usd.toFixed(2)})` : ""}`;
  return relayerPays
    ? `Opening a trader account in an event needs ${amt}. The relayer pays it and gets it back when the account closes, so a trader needs no SOL.`
    : `Opening a trader account in an event needs ${amt}, refunded when the account closes. The faucet tops up rent for practice wallets while its hourly budget lasts.`;
}

/** The devnet-SOL answer, which depends on whether the program has sponsored rent (open_account_v2). */
export function devnetSolAnswer(relayerPays: boolean): string {
  return relayerPays
    ? "No. The relayer pays network fees and the rent for your trader accounts, for the practice wallet and for wallets such as Solflare, Phantom and Backpack. The rent goes back to the relayer when an account closes."
    : "Not for fees: the relayer pays network fees for the practice wallet and for wallets such as Solflare, Phantom and Backpack. Opening a trader account in an event needs a small rent deposit, refunded when the account closes. The faucet tops that up for practice wallets while its hourly budget lasts; past it, a wallet needs a little devnet SOL.";
}

/** Relayed fee, from chain. */
export function relayedFeeLine(lamports: number | null, usd: string | null): string {
  if (lamports === null) return "A relayed trade carries two signatures: the relayer pays the fee and the owner signs.";
  return `A relayed trade carries two signatures (relayer and owner): ${lamports.toLocaleString("en-US")} lamports${usd ? `, about ${usd}` : ""}. The relayer pays it.`;
}

/** Perp-implied odds wording when shown, and why it is hidden otherwise. */
export const PERP_ODDS_HIDDEN = "Odds from perps are hidden while they sit more than 15 points from the pool: the traded book has not caught up.";

/** Head-to-head answers. */
export const COMPARE_FAQ: { q: string; a: string }[] = [
  {
    q: "How is this different from vaults that only activate at resolution?",
    a: "Some designs take one deposit now and only turn it into a long or a short after the event. Here both worlds are live markets before the event: you can trade, take profit or close in either world any time, and each world's price is public. When the event resolves, the winning world's positions land in the real market at their entry price and keep running.",
  },
  {
    q: "Why not a prediction-market YES plus a perp on Phoenix?",
    a: "Two venues need two deposits: $100 for the YES shares and $100 of margin for the perp, and if NO happens the perp is still open. Here one dollar backs both worlds, so $100 margins a trade in each, and the world that doesn't happen is void and its stake comes back. Swap the NO dollars for YES dollars and each dollar becomes about 1/p dollars of margin in the YES world (p is the odds of YES), because that margin is only needed if YES happens.",
  },
  {
    q: "How is this different from Drift BET or Hyperliquid HIP-4?",
    a: "They trade the odds of an event. If Only trades the asset inside an outcome: a leveraged SOL perp that exists only in the world where the Fed hikes, priced by its own book, next to the odds pool.",
  },
  {
    q: "Is this a capped option?",
    a: "No. It is a linear perp with ordinary margin and liquidation that exists only in one world. If that world happens it lands in the normal market at its entry price and keeps running. If it doesn't, it is void and the stake comes back.",
  },
  {
    q: "How does it relate to World and other Solana prediction markets?",
    a: "Prediction markets such as World price the odds of an outcome. If Only adds what happens to prices inside each outcome, so the two fit together: the house model already checks its odds against Kalshi and Polymarket, and a Solana market such as World could be read the same way.",
  },
];
