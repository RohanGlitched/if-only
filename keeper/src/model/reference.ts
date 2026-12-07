// Reference odds for the macro events from public prediction markets, read-only and keyless:
//   Kalshi   https://api.elections.kalshi.com/trade-api/v2/markets?event_ticker=…
//   Polymarket Gamma   https://gamma-api.polymarket.com/events?slug=…
// Each venue's buckets are read at the mid of the best bid and ask (last trade when one side is empty),
// normalised to sum to 1, and mapped to the If Only question. The reference is the average of the venues that answered.

export type Bucket = { id: string; title: string; bid: number | null; ask: number | null; mid: number; side: string };
export type VenueOdds = { venue: "Kalshi" | "Polymarket"; api: string; page: string; question: string; pYes: number; sides: Record<string, number>; buckets: Bucket[]; fetchedAt: number };
export type Reference = { pYes: number; sides: Record<string, number>; venues: VenueOdds[]; match: string; method: string; fetchedAt: number };

export type MacroKind = "fomc" | "cpi";
export type MacroSpec = {
  kind: MacroKind;
  /** for CPI: YES when the first print is ≥ threshold (percent) */
  threshold?: number;
  yesSide: string;
  kalshiEvent: string;
  polymarketSlug: string;
  match: string;
};

const MON = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const MONTH_NAMES = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/** Polymarket event slugs for the listed questions (found with gamma-api public-search, Dec 7 2026). */
const POLY_SLUGS: Record<string, string> = {
  "fomc:2026-12": "fed-decision-in-december-20260729232808632",
  "cpi:2026-11": "november-inflation-us-monthly",
};

/** Maps an If Only manual event to its reference markets, or null if it is not a Fed or CPI question. */
export function macroSpec(question: string, resolveTs: number): MacroSpec | null {
  const q = question.toLowerCase();
  const d = new Date(resolveTs * 1000);
  const yy = String(d.getUTCFullYear()).slice(2);
  if (/\bfed\b|fomc/.test(q) && /raise|hike/.test(q)) {
    const tag = `${yy}${MON[d.getUTCMonth()]}`;
    return {
      kind: "fomc",
      yesSide: "hike",
      kalshiEvent: `KXFEDDECISION-${tag}`,
      polymarketSlug: POLY_SLUGS[`fomc:${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`] ?? "",
      match: "YES = any rate increase at this meeting: Kalshi 'Hike 25bps' + 'Hike >25bps'; Polymarket '25 bps increase' + '50+ bps increase'. Exact match.",
    };
  }
  const m = q.match(/cpi[^?]*?(-?\d+(?:\.\d+)?)% or more in (\w+)/);
  if (m) {
    const thr = Number(m[1]);
    const mi = MONTH_NAMES.indexOf(m[2]);
    if (mi < 0) return null;
    const year = mi > d.getUTCMonth() ? d.getUTCFullYear() - 1 : d.getUTCFullYear();
    const tag = `${String(year).slice(2)}${MON[mi]}`;
    return {
      kind: "cpi",
      threshold: thr,
      yesSide: "hot",
      kalshiEvent: `KXCPI-${tag}`,
      polymarketSlug: POLY_SLUGS[`cpi:${year}-${String(mi + 1).padStart(2, "0")}`] ?? "",
      match: `YES = headline CPI-U month-over-month (seasonally adjusted, one decimal) at or above ${thr.toFixed(1)}%: Kalshi 'Above ${(thr - 0.1).toFixed(1)}%' (one-decimal prints, so above ${(thr - 0.1).toFixed(1)} means at least ${thr.toFixed(1)}); Polymarket buckets ${thr.toFixed(1)}% and higher. Exact match.`,
    };
  }
  return null;
}

const num = (v: any): number | null => (v === undefined || v === null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const mid = (bid: number | null, ask: number | null, last: number | null) =>
  bid !== null && ask !== null && ask > 0 ? (bid + ask) / 2 : last ?? ask ?? bid ?? 0;
const norm = (bs: Bucket[]) => {
  const tot = bs.reduce((s, b) => s + b.mid, 0) || 1;
  const sides: Record<string, number> = {};
  for (const b of bs) sides[b.side] = (sides[b.side] ?? 0) + b.mid / tot;
  return sides;
};

async function getJson(url: string) {
  const r = await fetch(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(12_000) });
  if (!r.ok) throw new Error(`${new URL(url).host} ${r.status}`);
  return r.json() as Promise<any>;
}

function fomcSide(label: string): string {
  const l = label.toLowerCase();
  if (/hike|increase/.test(l)) return "hike";
  if (/cut|decrease/.test(l)) return "cut";
  return "hold";
}

async function kalshi(spec: MacroSpec): Promise<VenueOdds> {
  const api = `https://api.elections.kalshi.com/trade-api/v2/markets?event_ticker=${spec.kalshiEvent}&limit=100`;
  const j = await getJson(api);
  const ms: any[] = j.markets ?? [];
  if (!ms.length) throw new Error(`Kalshi has no markets for ${spec.kalshiEvent}`);
  const series = spec.kalshiEvent.split("-")[0].toLowerCase();
  const page = `https://kalshi.com/markets/${series}`;
  const now = Math.floor(Date.now() / 1000);
  if (spec.kind === "fomc") {
    const buckets: Bucket[] = ms.map((m) => {
      const bid = num(m.yes_bid_dollars), ask = num(m.yes_ask_dollars);
      return { id: m.ticker, title: m.yes_sub_title ?? m.title, bid, ask, mid: mid(bid, ask, num(m.last_price_dollars)), side: fomcSide(m.yes_sub_title ?? m.title) };
    });
    const sides = norm(buckets);
    return { venue: "Kalshi", api, page, question: ms[0].title?.replace(/ by .*? at /, " at ") ?? spec.kalshiEvent, pYes: sides.hike ?? 0, sides, buckets, fetchedAt: now };
  }
  // CPI: one binary market per threshold, "Above X%"; YES of ours = Above (thr − 0.1)
  const want = `${spec.kalshiEvent}-T${(spec.threshold! - 0.1).toFixed(1)}`;
  const m = ms.find((x) => x.ticker === want);
  if (!m) throw new Error(`Kalshi has no ${want}`);
  const bid = num(m.yes_bid_dollars), ask = num(m.yes_ask_dollars);
  const p = mid(bid, ask, num(m.last_price_dollars));
  return {
    venue: "Kalshi",
    api,
    page,
    question: m.title,
    pYes: p,
    sides: { hot: p, cool: 1 - p },
    buckets: [{ id: m.ticker, title: m.yes_sub_title ?? m.title, bid, ask, mid: p, side: "hot" }],
    fetchedAt: now,
  };
}

async function polymarket(spec: MacroSpec): Promise<VenueOdds> {
  if (!spec.polymarketSlug) throw new Error("no Polymarket market listed for this question");
  const api = `https://gamma-api.polymarket.com/events?slug=${spec.polymarketSlug}`;
  const j = await getJson(api);
  const ev = Array.isArray(j) ? j[0] : null;
  if (!ev) throw new Error(`Polymarket has no event ${spec.polymarketSlug}`);
  const now = Math.floor(Date.now() / 1000);
  const buckets: Bucket[] = (ev.markets ?? [])
    .filter((m: any) => !m.closed)
    .map((m: any) => {
      const bid = num(m.bestBid), ask = num(m.bestAsk);
      let last: number | null = null;
      try {
        last = num(JSON.parse(m.outcomePrices ?? "[]")[0]);
      } catch {}
      const title = m.groupItemTitle ?? m.question;
      let side: string;
      if (spec.kind === "fomc") side = fomcSide(title);
      else {
        const v = Number(String(title).replace(/[^\d.-]/g, ""));
        side = Number.isFinite(v) && v >= spec.threshold! - 1e-9 ? "hot" : "cool";
      }
      return { id: String(m.id), title, bid, ask, mid: bid !== null && ask !== null ? (bid + ask) / 2 : last ?? 0, side };
    });
  if (!buckets.length) throw new Error("Polymarket event has no open markets");
  const sides = norm(buckets);
  return { venue: "Polymarket", api, page: `https://polymarket.com/event/${spec.polymarketSlug}`, question: ev.title, pYes: sides[spec.yesSide] ?? 0, sides, buckets, fetchedAt: now };
}

const cache = new Map<string, Reference>();

/** Reference odds, refreshed at most every 3 minutes; the last good answer is kept if both venues fail. */
export async function referenceOdds(spec: MacroSpec): Promise<Reference | null> {
  const k = `${spec.kalshiEvent}|${spec.polymarketSlug}`;
  const hit = cache.get(k);
  if (hit && Date.now() / 1000 - hit.fetchedAt < 180) return hit;
  const res = await Promise.allSettled([kalshi(spec), polymarket(spec)]);
  const venues = res.filter((r): r is PromiseFulfilledResult<VenueOdds> => r.status === "fulfilled").map((r) => r.value);
  if (!venues.length) return hit ?? null;
  const sides: Record<string, number> = {};
  for (const v of venues) for (const [s, p] of Object.entries(v.sides)) sides[s] = (sides[s] ?? 0) + p / venues.length;
  const out: Reference = {
    pYes: venues.reduce((s, v) => s + v.pYes, 0) / venues.length,
    sides,
    venues,
    match: spec.match,
    method: venues.length > 1 ? "average of the venues' normalised mid prices" : `${venues[0].venue} only (the other venue did not answer)`,
    fetchedAt: Math.floor(Date.now() / 1000),
  };
  cache.set(k, out);
  return out;
}
