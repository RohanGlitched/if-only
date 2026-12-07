/**
 * Live Phoenix perp marks for the Reality markets, read from Phoenix's public market-data API
 * (GET https://perp-api.phoenix.trade/v1/markets/stats/latest, no key; docs.phoenix.trade/api) and cached
 * server-side for 10 s. Phoenix is on Solana mainnet; If Only runs on devnet, so this is a reference mark only.
 */
import { json } from "@/lib/server/env";

export const dynamic = "force-dynamic";

const URL_STATS = "https://perp-api.phoenix.trade/v1/markets/stats/latest";
const SYMBOLS = ["SOL", "BTC", "ETH"] as const;
const TTL_MS = 10_000;
/** Serve the last good answer for up to 5 minutes when Phoenix does not answer. */
const STALE_MS = 5 * 60_000;

export interface PhoenixMark {
  symbol: string;
  mark: number;
  oracle: number | null;
  /** annualised funding rate, as a fraction (0.11 = 11% a year) */
  fundingAnnual: number | null;
  /** Phoenix's own timestamp for the stats, unix seconds */
  ts: number;
}

interface Stats {
  symbol: string;
  timestamp_ms?: string | number;
  mark_price?: number;
  oracle_price?: number;
  annualized_funding_rate?: number;
}

let cache: { at: number; marks: PhoenixMark[] } | null = null;
let inflight: Promise<PhoenixMark[] | null> | null = null;

async function load(): Promise<PhoenixMark[] | null> {
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 5000);
    const res = await fetch(URL_STATS, { signal: ctl.signal, cache: "no-store", headers: { accept: "application/json" } });
    clearTimeout(timer);
    if (!res.ok) return null;
    const j = (await res.json()) as { markets?: Stats[] };
    const rows = Array.isArray(j.markets) ? j.markets : [];
    const marks: PhoenixMark[] = [];
    for (const s of SYMBOLS) {
      const r = rows.find((x) => x.symbol === s);
      const mark = Number(r?.mark_price);
      if (!r || !(mark > 0)) continue;
      const oracle = Number(r.oracle_price);
      const funding = Number(r.annualized_funding_rate);
      marks.push({
        symbol: s,
        mark,
        oracle: oracle > 0 ? oracle : null,
        // Phoenix reports the annualised rate in percent
        fundingAnnual: Number.isFinite(funding) ? funding / 100 : null,
        ts: Math.floor(Number(r.timestamp_ms ?? Date.now()) / 1000),
      });
    }
    return marks.length ? marks : null;
  } catch {
    return null;
  }
}

export async function GET() {
  const now = Date.now();
  if (!cache || now - cache.at > TTL_MS) {
    inflight ??= load().finally(() => {
      inflight = null;
    });
    const marks = await inflight;
    if (marks) cache = { at: Date.now(), marks };
  }
  if (!cache || Date.now() - cache.at > STALE_MS) return json({ error: "Phoenix market data is not available right now.", markets: [] }, 503, { "cache-control": "no-store" });
  return json(
    { venue: "Phoenix", cluster: "mainnet-beta", source: URL_STATS, fetchedAt: Math.floor(cache.at / 1000), markets: cache.marks },
    200,
    { "cache-control": "public, s-maxage=10, stale-while-revalidate=30" },
  );
}
