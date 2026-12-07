/** Spot history for charts from Binance public klines (no key), cached server-side. */
import { json } from "@/lib/server/env";

export const dynamic = "force-dynamic";

const SYMBOLS = new Set(["SOLUSDT", "BTCUSDT", "ETHUSDT"]);
const INTERVALS = new Set(["1m", "3m", "5m", "15m", "30m", "1h", "4h", "1d"]);
const HOSTS = ["https://api.binance.com", "https://api.binance.us"];
const TTL_MS = 20_000;

const cache = new Map<string, { at: number; points: { t: number; p: number }[] }>();

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const symbol = (q.get("symbol") ?? "SOLUSDT").toUpperCase();
  const interval = q.get("interval") ?? "1m";
  const limit = Math.max(1, Math.min(1000, Number(q.get("limit") ?? 360) || 360));
  const endSec = Number(q.get("end") ?? 0) || 0;
  if (!SYMBOLS.has(symbol)) return json({ error: "Supported symbols are SOLUSDT, BTCUSDT and ETHUSDT." }, 400);
  if (!INTERVALS.has(interval)) return json({ error: "Unsupported interval." }, 400);

  // past windows can be cached for longer; round the end to the minute so keys repeat
  const endKey = endSec ? Math.floor(endSec / 60) * 60 : 0;
  const key = `${symbol}:${interval}:${limit}:${endKey}`;
  const hit = cache.get(key);
  const ttl = endKey && endKey < Date.now() / 1000 - 3600 ? 10 * 60_000 : TTL_MS;
  if (hit && Date.now() - hit.at < ttl) return ok(hit.points, ttl);

  const qs = new URLSearchParams({ symbol, interval, limit: String(limit) });
  if (endKey) qs.set("endTime", String(endKey * 1000));
  for (const host of HOSTS) {
    try {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 6000);
      const res = await fetch(`${host}/api/v3/klines?${qs}`, { signal: ctl.signal, cache: "no-store" });
      clearTimeout(timer);
      if (!res.ok) continue;
      const rows = (await res.json()) as unknown[][];
      if (!Array.isArray(rows)) continue;
      // t = candle open time (never in the future), p = close price
      const points = rows.map((r) => ({ t: Math.floor(Number(r[0]) / 1000), p: Number(r[4]) })).filter((x) => Number.isFinite(x.p) && x.p > 0);
      if (!points.length) continue;
      cache.set(key, { at: Date.now(), points });
      if (cache.size > 200) cache.delete(cache.keys().next().value as string);
      return ok(points, ttl);
    } catch {
      // try the next host
    }
  }
  if (hit) return ok(hit.points, ttl);
  return json({ points: [], error: "Price history is unavailable right now." }, 503);
}

function ok(points: { t: number; p: number }[], ttl: number) {
  return json({ points }, 200, { "cache-control": `public, s-maxage=${Math.round(ttl / 1000)}, stale-while-revalidate=60` });
}
