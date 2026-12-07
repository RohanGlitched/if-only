// Volatility and correlation of SOL, BTC and ETH for the fair-value model, from public keyless sources:
//   realised  Binance klines (api.binance.com refuses US IPs, HTTP 451 on the GCP VM, so the same request falls back
//             to Binance's public market-data mirror and then Binance.US; the host that answered is recorded);
//   implied   Deribit DVOL, the 30-day implied-vol index (BTC and ETH): https://www.deribit.com/api/v2/public/get_volatility_index_data
//             SOL has no DVOL, so its implied figure is ETH's DVOL times SOL's 30-day realised vol over ETH's.
// The vol used is a variance blend of implied vol, 30-day realised vol (1-hour bars) and the horizon's own short
// window, so one wild week does not set the price of a week-long event:
//   σ² = w_iv·IV² + w_30d·RV30d² + w_short·RVshort²     weights by horizon in BLEND below
// Annualisation: crypto trades 24/7, so a bar of b seconds is annualised by 365·86400/b (8,760 one-hour bars a year),
// the same year the model's τ uses (math.ts YEAR_S). An EWMA (RiskMetrics λ = 0.94 per bar) is published as a cross-check.
import { realized, YEAR_S } from "./math";

export const SYMBOLS = ["SOLUSDT", "BTCUSDT", "ETHUSDT"] as const;
const HOSTS = ["https://api.binance.com", "https://data-api.binance.vision", "https://api.binance.us"];

export type VolParts = {
  /** realised vol of the horizon's own window (the bars in `interval`) */
  rvShort: number;
  /** realised vol over 30 days of 1-hour bars */
  rv30d: number | null;
  /** 30-day implied vol (Deribit DVOL; SOL scaled from ETH) */
  iv: number | null;
  ivSource: string | null;
  /** EWMA of the short window, λ 0.94 per bar (cross-check, not used) */
  ewma: number;
  /** the blended vol the model uses */
  used: number;
};

export type VolWindow = {
  /** "1m" bars over the last 6 hours (events up to 2 h out), "5m" over the last day (up to 12 h), "1h" over the last week */
  interval: "1m" | "5m" | "1h";
  lookbackS: number;
  /** annualised, indexed by asset id (0 SOL, 1 BTC, 2 ETH): the blend the model uses */
  vol: number[];
  /** each component of the blend, by asset id */
  parts: VolParts[];
  blend: { weights: { iv: number; rv30d: number; short: number }; formula: string; note: string };
  /** correlation source window */
  corrWindow: string;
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

const FLOOR = 0.15;
const CAP = 3;

/** Variance weights per horizon: flash events lean on the last hours, week-long events on implied and 30-day vol. */
const BLEND: Record<VolWindow["interval"], { iv: number; rv30d: number; short: number }> = {
  "1m": { iv: 0.3, rv30d: 0.2, short: 0.5 },
  "5m": { iv: 0.4, rv30d: 0.3, short: 0.3 },
  "1h": { iv: 0.5, rv30d: 0.3, short: 0.2 },
};

function ewmaVol(closes: number[], barS: number, lambda = 0.94): number {
  const r = closes.slice(1).map((v, i) => Math.log(v / closes[i]));
  if (!r.length) return 0;
  let v = r.slice(0, Math.min(20, r.length)).reduce((s, x) => s + x * x, 0) / Math.min(20, r.length);
  for (const x of r) v = lambda * v + (1 - lambda) * x * x;
  return Math.sqrt(v * (YEAR_S / barS));
}

type Long = { rv30d: number[]; corr: number[][]; fetchedAt: number };
let longCache: Long | null = null;
/** 30 days of 1-hour bars (720), cached 30 minutes: the 30-day realised vol and correlation. */
async function long30d(): Promise<Long | null> {
  if (longCache && Date.now() / 1000 - longCache.fetchedAt < 1800) return longCache;
  try {
    const series = await Promise.all(SYMBOLS.map((s) => klines(s, "1h", 721)));
    const common = series.map((s) => new Map(s.times.map((t, i) => [t, s.closes[i]])));
    const times = series[0].times.filter((t) => common.every((m) => m.has(t)));
    const closes = common.map((m) => times.map((t) => m.get(t)!));
    const r = realized(closes, 3600);
    longCache = { rv30d: r.vol, corr: r.corr, fetchedAt: Math.floor(Date.now() / 1000) };
    return longCache;
  } catch {
    return longCache;
  }
}

export const DVOL_API = "https://www.deribit.com/api/v2/public/get_volatility_index_data";
type Dvol = { btc: number | null; eth: number | null; fetchedAt: number };
let dvolCache: Dvol | null = null;
/** Latest Deribit DVOL close for BTC and ETH (annualised, as a fraction), cached 10 minutes. */
async function dvol(): Promise<Dvol | null> {
  if (dvolCache && Date.now() / 1000 - dvolCache.fetchedAt < 600) return dvolCache;
  const one = async (cur: string) => {
    const now = Date.now();
    const u = `${DVOL_API}?currency=${cur}&start_timestamp=${now - 6 * 3600_000}&end_timestamp=${now}&resolution=3600`;
    const r = await fetch(u, { signal: AbortSignal.timeout(10_000) });
    if (!r.ok) throw new Error(`deribit ${r.status}`);
    const rows = ((await r.json()) as any)?.result?.data as number[][] | undefined;
    const last = rows?.length ? Number(rows[rows.length - 1][4]) : NaN;
    return Number.isFinite(last) && last > 5 && last < 400 ? last / 100 : null;
  };
  const [btc, eth] = await Promise.all([one("BTC").catch(() => null), one("ETH").catch(() => null)]);
  if (btc === null && eth === null) return dvolCache;
  dvolCache = { btc: btc ?? dvolCache?.btc ?? null, eth: eth ?? dvolCache?.eth ?? null, fetchedAt: Math.floor(Date.now() / 1000) };
  return dvolCache;
}

const cache = new Map<string, VolWindow>();

/** Blended vol/corr for the window that suits an event `tauS` seconds out. Cached for 5 minutes. */
export async function volFor(tauS: number): Promise<VolWindow> {
  // match the sampling to the horizon: short bars for short events, hourly bars (less microstructure noise) for long ones
  const interval: VolWindow["interval"] = tauS <= 2 * 3600 ? "1m" : tauS <= 12 * 3600 ? "5m" : "1h";
  const hit = cache.get(interval);
  if (hit && Date.now() / 1000 - hit.fetchedAt < 300) return hit;
  try {
    const w = WINDOWS[interval];
    const [series, lg, dv] = await Promise.all([Promise.all(SYMBOLS.map((s) => klines(s, interval, w.limit + 1))), long30d(), dvol()]);
    // align on common bar times
    const common = series.map((s) => new Map(s.times.map((t, i) => [t, s.closes[i]])));
    const times = series[0].times.filter((t) => common.every((m) => m.has(t)));
    const closes = common.map((m) => times.map((t) => m.get(t)!));
    const r = realized(closes, w.barS);
    const bw = BLEND[interval];
    const ivOf = (a: number): { v: number | null; src: string | null } => {
      if (!dv) return { v: null, src: null };
      if (a === 1 && dv.btc !== null) return { v: dv.btc, src: "Deribit DVOL BTC" };
      if (a === 2 && dv.eth !== null) return { v: dv.eth, src: "Deribit DVOL ETH" };
      if (a === 0 && dv.eth !== null && lg && lg.rv30d[2] > 0) return { v: dv.eth * (lg.rv30d[0] / lg.rv30d[2]), src: "Deribit DVOL ETH × SOL/ETH 30-day realised vol" };
      return { v: null, src: null };
    };
    const parts: VolParts[] = [0, 1, 2].map((a) => {
      const rvShort = r.vol[a];
      const rv30d = lg ? lg.rv30d[a] : null;
      const iv = ivOf(a);
      // missing components drop out and the remaining weights are renormalised
      const terms: [number, number][] = [[bw.short, rvShort]];
      if (rv30d !== null) terms.push([bw.rv30d, rv30d]);
      if (iv.v !== null) terms.push([bw.iv, iv.v]);
      const wsum = terms.reduce((s, [x]) => s + x, 0);
      const used = Math.sqrt(terms.reduce((s, [x, v]) => s + x * v * v, 0) / wsum);
      const rd = (v: number) => Math.round(v * 1e4) / 1e4;
      return { rvShort: rd(rvShort), rv30d: rv30d === null ? null : rd(rv30d), iv: iv.v === null ? null : rd(iv.v), ivSource: iv.src, ewma: rd(ewmaVol(closes[a], w.barS)), used: Math.min(CAP, Math.max(FLOOR, used)) };
    });
    // week-long events take the steadier 30-day correlation; intraday events their own window's
    const useLongCorr = interval === "1h" && !!lg;
    const out: VolWindow = {
      interval,
      lookbackS: w.limit * w.barS,
      vol: parts.map((p) => p.used),
      parts,
      blend: {
        weights: bw,
        formula: "σ² = w_iv·IV² + w_30d·RV30d² + w_short·RVshort² (weights renormalised when a source is missing)",
        note: "Implied vol is Deribit's 30-day DVOL index (SOL: ETH DVOL scaled by SOL/ETH 30-day realised vol). Realised vols are annualised with 365·86400/bar seconds (crypto trades 24/7). The EWMA (λ 0.94) is a cross-check only.",
      },
      corr: useLongCorr ? lg!.corr : r.corr,
      corrWindow: useLongCorr ? "30 days of 1-hour bars" : interval === "1m" ? "last 6 hours of 1-minute bars" : "last 24 hours of 5-minute bars",
      n: r.n,
      host: series[0].host,
      url: `${series[0].host}/api/v3/klines?symbol={SOLUSDT,BTCUSDT,ETHUSDT}&interval=${interval}&limit=${w.limit + 1}; ${DVOL_API}?currency={BTC,ETH}`,
      fetchedAt: Math.floor(Date.now() / 1000),
    };
    cache.set(interval, out);
    return out;
  } catch (e) {
    if (hit) return hit; // stale beats nothing; fetchedAt in the doc shows the age
    throw e;
  }
}
