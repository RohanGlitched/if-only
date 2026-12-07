// Reference odds for the macro events from public prediction markets, read-only and keyless:
//   Kalshi   https://api.elections.kalshi.com/trade-api/v2/markets?event_ticker=…
//   Polymarket Gamma   https://gamma-api.polymarket.com/events?slug=…
// Each venue's buckets are read at the mid of the best bid and ask (last trade when one side is empty),
// normalised to sum to 1, and mapped to the If Only question. The reference is the average of the venues that answered.

export type Bucket = { id: string; title: string; bid: number | null; ask: number | null; mid: number; side: string };
/** Live demand on a venue for the matched market: lifetime and 24 h volume and open interest, as the venue reports them. */
export type VenueVolume = { venue: "Kalshi" | "Polymarket"; page: string; api: string; unit: string; volume: number | null; volume24h: number | null; openInterest: number | null; scope: string };
export type VenueOdds = {
  venue: "Kalshi" | "Polymarket";
  api: string;
  page: string;
  question: string;
  pYes: number;
  sides: Record<string, number>;
  buckets: Bucket[];
  /** Kalshi CPI: P(print > strike) at the bid/ask mid for every strike of the release */
  ladder?: { strike: number; p: number }[];
  fetchedAt: number;
  volume?: VenueVolume;
};
export type Reference = {
  pYes: number;
  sides: Record<string, number>;
  venues: VenueOdds[];
  match: string;
  method: string;
  fetchedAt: number;
  /** what the same question trades on the venues right now (sourced, live) */
  volume?: { venues: VenueVolume[]; volume24hUsd: number | null; volumeUsd: number | null; note: string };
};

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
  // "Will US CPI rise 0.3% or more in November?" (≥ 0.3%) and "Will US CPI be flat or higher in November?" (≥ 0.0%)
  const flat = q.match(/cpi[^?]*?flat or (?:higher|up) in (\w+)/);
  const m = flat ? [flat[0], "0", flat[1]] : q.match(/cpi[^?]*?(-?\d+(?:\.\d+)?)% or more in (\w+)/);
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

/** Kalshi volumes are in contracts that pay $1, so the counts read as dollars of notional at settlement. */
function kalshiVolume(ms: any[], api: string, page: string, scope: string): VenueVolume {
  const sum = (k: string) => {
    const xs = ms.map((m) => num(m[k])).filter((v): v is number => v !== null);
    return xs.length ? Math.round(xs.reduce((s, v) => s + v, 0)) : null;
  };
  return { venue: "Kalshi", page, api, unit: "contracts ($1 each at settlement)", volume: sum("volume_fp"), volume24h: sum("volume_24h_fp"), openInterest: sum("open_interest_fp"), scope };
}

const kalshiTitles = new Map<string, string>();
async function kalshiTitle(event: string): Promise<string | null> {
  if (kalshiTitles.has(event)) return kalshiTitles.get(event)!;
  try {
    const j = await getJson(`https://api.elections.kalshi.com/trade-api/v2/events/${event}`);
    const t = j?.event?.title ? String(j.event.title) : null;
    if (t) kalshiTitles.set(event, t);
    return t;
  } catch {
    return null;
  }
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
    // the event title, not the first market's (which can read "Will the Fed cut…" on a hike reference)
    const title = (await kalshiTitle(spec.kalshiEvent)) ?? spec.kalshiEvent;
    return { venue: "Kalshi", api, page, question: title, pYes: sides.hike ?? 0, sides, buckets, fetchedAt: now, volume: kalshiVolume(ms, api, page, "all outcome markets of the meeting") };
  }
  // CPI: one binary market per threshold, "Above X%"; YES of ours = Above (thr − 0.1)
  const want = `${spec.kalshiEvent}-T${(spec.threshold! - 0.1).toFixed(1)}`;
  const m = ms.find((x) => x.ticker === want);
  if (!m) throw new Error(`Kalshi has no ${want}`);
  const bid = num(m.yes_bid_dollars), ask = num(m.yes_ask_dollars);
  const p = mid(bid, ask, num(m.last_price_dollars));
  // the whole "Above X%" ladder of the release (P(print > X) per strike), for the print distribution (macroModel)
  const ladder = ms
    .map((x) => {
      const strike = num(x.floor_strike) ?? num((String(x.ticker).match(/-T(-?\d+(?:\.\d+)?)$/) ?? [])[1]);
      return strike === null || (x.strike_type && x.strike_type !== "greater") ? null : { strike, p: mid(num(x.yes_bid_dollars), num(x.yes_ask_dollars), num(x.last_price_dollars)) };
    })
    .filter((x): x is { strike: number; p: number } => x !== null)
    .sort((a, b) => a.strike - b.strike);
  return {
    venue: "Kalshi",
    api,
    page,
    question: m.title,
    pYes: p,
    sides: { hot: p, cool: 1 - p },
    buckets: [{ id: m.ticker, title: m.yes_sub_title ?? m.title, bid, ask, mid: p, side: "hot" }],
    ladder,
    fetchedAt: now,
    volume: kalshiVolume([m], api, page, `the matched market ${m.ticker}`),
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
  const page = `https://polymarket.com/event/${spec.polymarketSlug}`;
  const rv = (v: any) => (num(v) === null ? null : Math.round(num(v)!));
  const volume: VenueVolume = { venue: "Polymarket", page, api, unit: "USD", volume: rv(ev.volume), volume24h: rv(ev.volume24hr), openInterest: rv(ev.openInterest), scope: "all buckets of the event" };
  return { venue: "Polymarket", api, page, question: ev.title, pYes: sides[spec.yesSide] ?? 0, sides, buckets, fetchedAt: now, volume };
}

const cache = new Map<string, Reference>();

/** Longest a cached reference is used when both venues fail; after that the event has no model until they answer. */
export const REFERENCE_MAX_AGE_S = 15 * 60;

/** Reference odds, refreshed at most every 3 minutes; the last good answer is kept for up to 15 minutes if both venues fail. */
export async function referenceOdds(spec: MacroSpec): Promise<Reference | null> {
  const k = `${spec.kalshiEvent}|${spec.polymarketSlug}|${spec.threshold ?? ""}`;
  const hit = cache.get(k);
  if (hit && Date.now() / 1000 - hit.fetchedAt < 180) return hit;
  const res = await Promise.allSettled([kalshi(spec), polymarket(spec)]);
  const venues = res.filter((r): r is PromiseFulfilledResult<VenueOdds> => r.status === "fulfilled").map((r) => r.value);
  if (!venues.length) return hit && Date.now() / 1000 - hit.fetchedAt < REFERENCE_MAX_AGE_S ? hit : null;
  const vols = venues.map((v) => v.volume).filter((v): v is VenueVolume => !!v);
  const usd = (f: (v: VenueVolume) => number | null) => {
    const xs = vols.map(f).filter((x): x is number => x !== null);
    return xs.length ? xs.reduce((s, x) => s + x, 0) : null;
  };
  const sides: Record<string, number> = {};
  for (const v of venues) for (const [s, p] of Object.entries(v.sides)) sides[s] = (sides[s] ?? 0) + p / venues.length;
  const out: Reference = {
    pYes: venues.reduce((s, v) => s + v.pYes, 0) / venues.length,
    sides,
    venues,
    match: spec.match,
    method: venues.length > 1 ? "average of the venues' normalised mid prices" : `${venues[0].venue} only (the other venue did not answer)`,
    fetchedAt: Math.floor(Date.now() / 1000),
    volume: vols.length
      ? {
          venues: vols,
          volume24hUsd: usd((v) => v.volume24h),
          volumeUsd: usd((v) => v.volume),
          note: "Live from each venue's public API. Kalshi counts $1 contracts, Polymarket reports USD; Kalshi is the matched market, Polymarket the whole event.",
        }
      : undefined,
  };
  cache.set(k, out);
  return out;
}
