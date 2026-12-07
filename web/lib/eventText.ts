import type { ActivityRow } from "@/lib/data/indexer";
import type { EventView } from "@/lib/data/derive";
import type { EventAccount } from "@/lib/data/types";
import { ASSETS } from "@/lib/data/types";
import { classifyFill } from "@/lib/data/trading";

function utcTime(ts: number): string {
  const d = new Date(ts * 1000);
  const time = d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "UTC" });
  const date = d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  return `${time} UTC on ${date}`;
}

function money(v: number): string {
  return `$${v.toLocaleString("en-US", { minimumFractionDigits: v >= 1000 ? 0 : 2, maximumFractionDigits: v >= 1000 ? 0 : 2 })}`;
}

/**
 * The plain-words condition of each world for oracle events, e.g.
 * yes: "BTC is at or above $47,830 at 09:00 UTC on Dec 7", no: "BTC is below $47,830 at 09:00 UTC on Dec 7".
 * Manual events return null: their question already says it.
 */
export function worldConditions(e: EventAccount): { yes: string; no: string } | null {
  if (e.kind !== "oracle" || !e.cond) return null;
  const a = ASSETS[e.cond.assetId]?.symbol ?? "The price";
  const k = money(e.cond.threshold);
  const at = utcTime(e.resolveTs);
  const above = `${a} is at or above ${k} at ${at}`;
  const below = `${a} is below ${k} at ${at}`;
  return e.cond.cmp === "gte" ? { yes: above, no: below } : { yes: below, no: above };
}

/** The index of the market whose worlds disagree most (largest |impact|), for charts. */
export function bestMarketIdx(v: EventView): number {
  let best = 0;
  let bestAbs = -1;
  v.markets.forEach((m, i) => {
    const a = Math.abs(m.impactPct);
    if (a > bestAbs + 1e-12) {
      best = i;
      bestAbs = a;
    }
  });
  return best;
}

export function maxImpact(v: EventView): number {
  return v.markets.reduce((s, m) => Math.max(s, Math.abs(m.impactPct)), 0);
}

/** "SOL and ETH in each world" */
export function marketsLabel(v: EventView): string {
  const s = v.markets.map((m) => m.symbol);
  if (s.length <= 1) return `${s[0] ?? ""} in each world`;
  return `${s.slice(0, -1).join(", ")} and ${s[s.length - 1]} in each world`;
}

/** True when the event's markets do not include the asset its condition is about. */
export function conditionOnOtherAsset(v: EventView): boolean {
  const c = v.event.cond;
  return !!c && !v.markets.some((m) => m.assetId === c.assetId);
}

/** Asset units for activity: 2 decimals from 1 unit up (8.04 SOL), 4 below (0.0021 BTC). */
function units(v: number): string {
  const a = Math.abs(v);
  const dp = a >= 1 ? 2 : 4;
  return a.toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp });
}

/**
 * A trade fill in plain words. A fill that realized P&L reduced an existing position, so it is a close of the
 * opposite side: selling 8.04 SOL out of a long is "Closed long 8.04 SOL", never "Short 8.04".
 */
export function tradeWords(r: Pick<ActivityRow, "size" | "pnl">): { verb: string; closes: boolean; long: boolean } {
  const k = classifyFill(r);
  const closes = k.startsWith("close");
  const long = k.endsWith("long");
  return { verb: closes ? (long ? "Closed long" : "Closed short") : long ? "Long" : "Short", closes, long };
}

/** One activity row in plain words, e.g. "Long 1.25 SOL in YES world", "Closed long 8.04 SOL in YES world", "Bought NO odds". */
export function activityLabel(r: ActivityRow, showWorld = true, symbol?: string): string {
  const w = r.world === null || !showWorld || r.eventId === 0 ? "" : r.world === 0 ? " if YES" : " if NO";
  switch (r.kind) {
    case "trade": {
      const t = tradeWords(r);
      const where = r.world === null || !showWorld || r.eventId === 0 ? "" : ` in ${r.world === 0 ? "YES" : "NO"} world`;
      return `${t.verb} ${units(r.size)}${symbol ? ` ${symbol}` : ""}${symbol ? where : w}`;
    }
    case "swap":
      return `Bought ${r.world === 0 ? "NO" : "YES"} odds`;
    case "split":
      return "Split dollars";
    case "merge":
      return "Merged dollars";
    case "liquidate":
      return `Liquidated${w}`;
    case "land":
      return "Landed in Reality";
    case "resolve":
      return `Resolved ${r.world === 0 ? "YES" : "NO"}`;
    case "create":
      return "Created the event";
    default:
      return r.kind;
  }
}
