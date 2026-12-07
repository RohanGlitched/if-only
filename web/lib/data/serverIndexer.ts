/**
 * Server-side indexer client: calls the keeper's indexer (IFONLY_INDEXER_URL) directly.
 * Same contract as lib/data/indexer.ts and INDEXER-CONTRACT.md.
 */
import type { ActivityRow, BotRow, Candle, EventStatsRow, Indexer, LeaderboardRow, PremiumPoint, StatsPoint } from "./indexer";

export function indexerUrl(): string | null {
  const u = process.env.IFONLY_INDEXER_URL?.trim();
  return u ? u.replace(/\/+$/, "") : null;
}

async function get<T>(path: string): Promise<T> {
  const base = indexerUrl();
  if (!base) throw new Error("The indexer is not configured on this server yet.");
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 8000);
  try {
    const res = await fetch(`${base}${path}`, { cache: "no-store", signal: ctl.signal });
    if (!res.ok) throw new Error(`The indexer answered ${res.status}.`);
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

export const serverIndexer: Indexer = {
  premiumSeries: (eventId, from, to) => get<{ points: PremiumPoint[] }>(`/premium?event=${eventId}&from=${from}&to=${to}`).then((r) => r.points ?? []),
  activity: (q) => {
    const p = new URLSearchParams();
    if (q.eventId !== undefined) p.set("event", String(q.eventId));
    if (q.owner) p.set("owner", q.owner);
    p.set("limit", String(q.limit ?? 50));
    return get<{ rows: ActivityRow[] }>(`/activity?${p}`).then((r) => r.rows ?? []);
  },
  candles: (q) =>
    get<{ candles: Candle[] }>(
      `/candles?event=${q.eventId}&world=${q.world}&market=${q.marketIdx}&interval=${q.interval}&from=${q.fromSec}&to=${q.toSec}`,
    ).then((r) => r.candles ?? []),
  stats: (q) => get<{ points: StatsPoint[] }>(`/stats?bucket=${q.bucket}&from=${q.fromSec}&to=${q.toSec}`).then((r) => r.points ?? []),
  eventStats: () => get<{ rows: EventStatsRow[] }>(`/event-stats`).then((r) => r.rows ?? []),
  leaderboard: (q) => get<{ rows: LeaderboardRow[] }>(`/leaderboard?limit=${q?.limit ?? 100}`).then((r) => r.rows ?? []),
  bots: () => get<{ rows: BotRow[] }>(`/bots`).then((r) => r.rows ?? []),
};
