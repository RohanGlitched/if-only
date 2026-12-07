// Realised volatility and correlation of SOL, BTC and ETH from public Binance klines (no key).
// api.binance.com refuses US IPs (HTTP 451, the GCP VM), so the same request falls back to Binance's public
// market-data mirror and then Binance.US. The host that answered is recorded with every estimate.
import { realized } from "./math";

export const SYMBOLS = ["SOLUSDT", "BTCUSDT", "ETHUSDT"] as const;
const HOSTS = ["https://api.binance.com", "https://data-api.binance.vision", "https://api.binance.us"];

export type VolWindow = {
  /** "1m" bars over the last 6 hours (events up to 2 h out), "5m" over the last day (up to 12 h), "1h" over the last week */
  interval: "1m" | "5m" | "1h";
  lookbackS: number;
  /** annualised, indexed by asset id (0 SOL, 1 BTC, 2 ETH) */
  vol: number[];
  corr: number[][];
  n: number;
  host: string;
  url: string;
  fetchedAt: number;
};

const WINDOWS = {
  "1m": { barS: 60, limit: 360 },
  "5m": { barS: 300, limit: 288 },
  "1h": { barS: 3600, limit: 168 },
} as const;

let goodHost = 0;
async function klines(sym: string, interval: string, limit: number): Promise<{ closes: number[]; times: number[]; host: string; url: string }> {
  let last: unknown;
  for (let k = 0; k < HOSTS.length; k++) {
    const h = HOSTS[(goodHost + k) % HOSTS.length];
    const q = `/api/v3/klines?symbol=${sym}&interval=${interval}&limit=${limit}`;
    try {
      const r = await fetch(h + q, { signal: AbortSignal.timeout(10_000) });
      if (!r.ok) throw new Error(`${h} ${r.status}`);
      const rows = (await r.json()) as any[][];
      goodHost = (goodHost + k) % HOSTS.length;
      // drop the bar still forming
      const done = rows.filter((x) => Number(x[6]) < Date.now());
      return { closes: done.map((x) => Number(x[4])), times: done.map((x) => Number(x[0]) / 1000), host: h, url: h + q.replace(/&limit=\d+/, "") };
    } catch (e) {
      last = e;
    }
  }
  throw last instanceof Error ? last : new Error("Binance klines unavailable");
}

const cache = new Map<string, VolWindow>();
const FLOOR = 0.15;
const CAP = 3;

/** Realised vol/corr for the window that suits an event `tauS` seconds out. Cached for 5 minutes. */
export async function volFor(tauS: number): Promise<VolWindow> {
  // match the sampling to the horizon: short bars for short events, hourly bars (less microstructure noise) for long ones
  const interval: VolWindow["interval"] = tauS <= 2 * 3600 ? "1m" : tauS <= 12 * 3600 ? "5m" : "1h";
  const hit = cache.get(interval);
  if (hit && Date.now() / 1000 - hit.fetchedAt < 300) return hit;
  try {
    const w = WINDOWS[interval];
    const series = await Promise.all(SYMBOLS.map((s) => klines(s, interval, w.limit + 1)));
    // align on common bar times
    const common = series.map((s) => new Map(s.times.map((t, i) => [t, s.closes[i]])));
    const times = series[0].times.filter((t) => common.every((m) => m.has(t)));
    const closes = common.map((m) => times.map((t) => m.get(t)!));
    const r = realized(closes, w.barS);
    const out: VolWindow = {
      interval,
      lookbackS: w.limit * w.barS,
      vol: r.vol.map((v) => Math.min(CAP, Math.max(FLOOR, v))),
      corr: r.corr,
      n: r.n,
      host: series[0].host,
      url: `${series[0].host}/api/v3/klines?symbol={SOLUSDT,BTCUSDT,ETHUSDT}&interval=${interval}&limit=${w.limit + 1}`,
      fetchedAt: Math.floor(Date.now() / 1000),
    };
    cache.set(interval, out);
    return out;
  } catch (e) {
    if (hit) return hit; // stale beats nothing; fetchedAt in the doc shows the age
    throw e;
  }
}
