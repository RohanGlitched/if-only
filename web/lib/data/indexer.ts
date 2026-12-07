/**
 * Indexer contract: history the chart, portfolio and stats pages need that accounts alone cannot give.
 * The keeper writes Firestore collections prefixed `iff_` and serves them over HTTP at IFONLY_INDEXER_URL.
 * The web server calls these endpoints and proxies them to the browser under /api/indexer/*.
 * Full contract: ../INDEXER-CONTRACT.md. Keep the two in sync.
 */

export interface PremiumPoint {
  /** unix seconds */
  t: number;
  /** oracle spot price, dollars */
  spot: number;
  /** YES-world mark of the headline market, dollars */
  cYes: number;
  /** NO-world mark of the headline market, dollars */
  cNo: number;
  /** pm-AMM probability of YES at t, 0..1 */
  pAmm: number;
}

export type ActivityKind = "trade" | "swap" | "split" | "merge" | "liquidate" | "land" | "resolve" | "create";

export interface ActivityRow {
  /** transaction signature (base58) */
  sig: string;
  /** unix seconds (block time) */
  t: number;
  kind: ActivityKind;
  eventId: number;
  owner: string;
  /** 0 YES, 1 NO; null for split/merge/resolve */
  world: 0 | 1 | null;
  marketIdx: number | null;
  /** signed asset units for trades; dollars in for swaps/splits/merges */
  size: number;
  /** fill price for trades, avg price for swaps, null otherwise */
  price: number | null;
  /** dollars */
  notional: number;
  /** dollars */
  fee: number;
  /** realized pnl in dollars, for trades that reduce, liquidations and landings */
  pnl: number | null;
}

export interface Candle {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  /** dollar volume in the bucket */
  v: number;
}

export interface StatsPoint {
  /** bucket start, unix seconds (hourly or daily) */
  t: number;
  /** fees booked in each world during the bucket, dollars */
  feesYes: number;
  feesNo: number;
  /** fees booked in Reality (event 0) */
  feesReality: number;
  volume: number;
  trades: number;
  /** unique wallets active in the bucket */
  wallets: number;
}

export interface EventStatsRow {
  eventId: number;
  feesYes: number;
  feesNo: number;
  volume: number;
  trades: number;
  traders: number;
  creator: string;
}

/** Lifetime per-wallet totals, sorted by volume. `bot` and `name` come from iff_bots. */
export interface LeaderboardRow {
  owner: string;
  name: string | null;
  bot: boolean;
  volume: number;
  trades: number;
  fees: number;
  pnl: number;
  liquidations: number;
  lands: number;
  events: number;
  lastT: number;
}

/** An automated wallet run by the team. The UI labels these as bots. */
export interface BotRow {
  address: string;
  name: string;
  style: string;
  blurb: string;
  bot: true;
}

export interface Indexer {
  premiumSeries(eventId: number, fromSec: number, toSec: number): Promise<PremiumPoint[]>;
  activity(q: { eventId?: number; owner?: string; limit?: number }): Promise<ActivityRow[]>;
  candles(q: { eventId: number; world: 0 | 1; marketIdx: number; interval: "1m" | "5m" | "1h"; fromSec: number; toSec: number }): Promise<Candle[]>;
  stats(q: { bucket: "1h" | "1d"; fromSec: number; toSec: number }): Promise<StatsPoint[]>;
  eventStats(): Promise<EventStatsRow[]>;
  leaderboard(q?: { limit?: number }): Promise<LeaderboardRow[]>;
  bots(): Promise<BotRow[]>;
}

const BASE = "/api/indexer";

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(path, { cache: "no-store" });
  if (!res.ok) throw new Error(`Indexer ${path} answered ${res.status}`);
  return (await res.json()) as T;
}

/** Browser-side client that talks to our own proxy. */
export const httpIndexer: Indexer = {
  premiumSeries: (eventId, from, to) =>
    getJson<{ points: PremiumPoint[] }>(`${BASE}/premium?event=${eventId}&from=${from}&to=${to}`).then((r) => r.points),
  activity: (q) => {
    const p = new URLSearchParams();
    if (q.eventId !== undefined) p.set("event", String(q.eventId));
    if (q.owner) p.set("owner", q.owner);
    p.set("limit", String(q.limit ?? 50));
    return getJson<{ rows: ActivityRow[] }>(`${BASE}/activity?${p}`).then((r) => r.rows);
  },
  candles: (q) =>
    getJson<{ candles: Candle[] }>(
      `${BASE}/candles?event=${q.eventId}&world=${q.world}&market=${q.marketIdx}&interval=${q.interval}&from=${q.fromSec}&to=${q.toSec}`,
    ).then((r) => r.candles),
  stats: (q) =>
    getJson<{ points: StatsPoint[] }>(`${BASE}/stats?bucket=${q.bucket}&from=${q.fromSec}&to=${q.toSec}`).then((r) => r.points),
  eventStats: () => getJson<{ rows: EventStatsRow[] }>(`${BASE}/event-stats`).then((r) => r.rows),
  leaderboard: (q) => getJson<{ rows: LeaderboardRow[] }>(`${BASE}/leaderboard?limit=${q?.limit ?? 100}`).then((r) => r.rows ?? []),
  bots: () => getJson<{ rows: BotRow[] }>(`${BASE}/bots`).then((r) => r.rows ?? []),
};
