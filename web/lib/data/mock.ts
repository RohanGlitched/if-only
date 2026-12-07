/**
 * DEV-ONLY preview simulator. Never presented as live: the UI labels it "Preview data" everywhere it is used.
 * Deterministic: every number is a pure function of time, so pages agree across reloads and devices.
 */
import { initReserves, liquidityAt, Phi } from "@/lib/math/pmamm";
import { FEE_SPLIT } from "@/lib/math/perp";
import { clamp, cumulative, fbm, seededHex, sigmoid } from "./sim";
import type { DataSource, Snapshot } from "./source";
import type { ActivityRow, Candle, Indexer, PremiumPoint, StatsPoint, EventStatsRow } from "./indexer";
import type { AssetId, Config, EventAccount, Market, Oracle, Vault, World, WorldAccount } from "./types";

const H = 3600;
const D = 86400;

const BASE: Record<AssetId, { p: number; vol: number; skewScale: number; oiBase: number; symbol: string }> = {
  0: { p: 182, vol: 0.85, skewScale: 260_000, oiBase: 14_000, symbol: "SOL" },
  1: { p: 96_400, vol: 0.55, skewScale: 1_400, oiBase: 64, symbol: "BTC" },
  2: { p: 3_420, vol: 0.7, skewScale: 42_000, oiBase: 2_300, symbol: "ETH" },
};

/** Simulated spot. Smooth multi-scale noise, ±~8% over days, ±0.3% over minutes. */
export function mockSpot(assetId: AssetId, t: number): number {
  const b = BASE[assetId];
  const n = fbm(t, 11 + assetId * 7, [9 * D, 2 * D, 9 * H, 2 * H, 1800, 300, 60], [0.06, 0.03, 0.014, 0.007, 0.0032, 0.0011, 0.00025]);
  return b.p * Math.exp(n * (b.vol / 0.8));
}

export const MOCK_PROGRAM_ID = "PREVIEW1111111111111111111111111111111111111";

const CONFIG: Config = {
  admin: "Admn" + seededHex(1, 40),
  keeper: "Kpr" + seededHex(2, 41),
  usdcMint: "Usdc" + seededHex(3, 40),
  protocol: "Prtc" + seededHex(4, 40),
  takerFeeBps: 6,
  swapFeeBps: 30,
  landFeeBps: 2,
  feeSplit: { vault: 70, protocol: 20, creator: 10 },
  imBps: 1000,
  mmBps: 500,
  liqPenaltyBps: 100,
  maxPremiumBps: 1500,
  bondUsdc: 250,
  swapFeeRampPct: 200,
  swapFeeMaxBps: 90,
  swapCutoffMin: 300,
};

interface Spec {
  id: number;
  question: (resolveTs: number, k: number) => string;
  category: number;
  kind: "oracle" | "manual";
  assets: AssetId[];
  /** threshold multiplier vs spot at creation (oracle) */
  kMul?: number;
  cmp?: "gte" | "lt";
  period: number;
  offset: number;
  duration: number;
  /** base probability (manual) */
  p0: number;
  /** base impact fraction of the headline market */
  impact: number;
  activity: number;
  source: string;
  /** resolved-in-the-past events */
  resolvedAgo?: number;
  outcome?: World;
  landed?: boolean;
}

function fmtDate(ts: number): string {
  return new Date(ts * 1000).toLocaleString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}
function fmtTime(ts: number): string {
  return new Date(ts * 1000).toLocaleString("en-US", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "UTC" });
}
function roundK(v: number): number {
  if (v > 10_000) return Math.round(v / 500) * 500;
  if (v > 1000) return Math.round(v / 25) * 25;
  return Math.round(v / 5) * 5;
}

const SPECS: Spec[] = [
  {
    id: 1,
    question: (r, k) => `Will SOL trade at or above $${k} on ${fmtDate(r)} at ${fmtTime(r)} UTC?`,
    category: 0, kind: "oracle", assets: [0, 1, 2], kMul: 1.02, cmp: "gte",
    period: 2 * D, offset: 14 * H, duration: 3 * D, p0: 0.5, impact: 0.052, activity: 1, source: "https://pyth.network/price-feeds/crypto-sol-usd",
  },
  {
    id: 2,
    question: () => "Will the Federal Reserve cut its policy rate at the next FOMC meeting?",
    category: 1, kind: "manual", assets: [0, 1, 2],
    period: 7 * D, offset: 3 * D + 19 * H, duration: 10 * D, p0: 0.62, impact: 0.048, activity: 0.9, source: "https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm",
  },
  {
    id: 3,
    question: (r, k) => `Will BTC close the week at or above $${k.toLocaleString("en-US")}?`,
    category: 0, kind: "oracle", assets: [1, 0], kMul: 0.985, cmp: "gte",
    period: 7 * D, offset: 5 * D, duration: 7 * D, p0: 0.5, impact: 0.034, activity: 0.7, source: "https://pyth.network/price-feeds/crypto-btc-usd",
  },
  {
    id: 4,
    question: () => "Will US CPI for November print at or below 2.7% year over year?",
    category: 1, kind: "manual", assets: [0, 1],
    period: 5 * D, offset: 2 * D + 6 * H, duration: 8 * D, p0: 0.41, impact: 0.027, activity: 0.55, source: "https://www.bls.gov/cpi/",
  },
  {
    id: 5,
    question: (r, k) => `Will ETH trade below $${k.toLocaleString("en-US")} on ${fmtDate(r)}?`,
    category: 0, kind: "oracle", assets: [2, 0], kMul: 0.97, cmp: "lt",
    period: 3 * D, offset: 1 * D + 8 * H, duration: 4 * D, p0: 0.5, impact: -0.041, activity: 0.45, source: "https://pyth.network/price-feeds/crypto-eth-usd",
  },
  {
    id: 6,
    question: () => "Will a Solana network upgrade activate on mainnet before the end of the month?",
    category: 5, kind: "manual", assets: [0],
    period: 9 * D, offset: 6 * D, duration: 14 * D, p0: 0.33, impact: 0.031, activity: 0.3, source: "https://github.com/anza-xyz/agave/releases",
  },
  {
    id: 7,
    question: (r, k) => `Did SOL trade at or above $${k} on ${fmtDate(r)}?`,
    category: 0, kind: "oracle", assets: [0, 1], kMul: 0.99, cmp: "gte",
    period: 2 * D, offset: 0, duration: 2 * D, p0: 0.5, impact: 0.045, activity: 0.8, source: "https://pyth.network/price-feeds/crypto-sol-usd",
    resolvedAgo: 5 * H, outcome: 0,
  },
  {
    id: 8,
    question: () => "Did the ECB hold rates at its last meeting?",
    category: 1, kind: "manual", assets: [0, 2],
    period: 6 * D, offset: 0, duration: 7 * D, p0: 0.7, impact: 0.022, activity: 0.6, source: "https://www.ecb.europa.eu/press/govcdec/mopo/html/index.en.html",
    resolvedAgo: 2 * D + 3 * H, outcome: 1, landed: true,
  },
];

function timesFor(s: Spec, now: number) {
  if (s.resolvedAgo !== undefined) {
    const resolveTs = Math.floor((now - s.resolvedAgo) / H) * H;
    return { resolveTs, closeTs: resolveTs - 15 * 60, t0: resolveTs - s.duration };
  }
  const resolveTs = (Math.floor((now - s.offset) / s.period) + 1) * s.period + s.offset;
  return { resolveTs, closeTs: resolveTs - 15 * 60, t0: resolveTs - s.duration };
}

/** Per-event paths: probability, perp-implied probability and impact over time. */
function eventPath(s: Spec, t: number, resolveTs: number, t0: number, threshold: number) {
  const tt = Math.min(t, resolveTs);
  let p: number;
  if (s.kind === "oracle") {
    const S = mockSpot(s.assets[0], tt);
    const tau = Math.max((resolveTs - tt) / (365 * D), 60 / (365 * D));
    const sigma = BASE[s.assets[0]].vol;
    const d = Math.log(S / threshold) / (sigma * Math.sqrt(tau));
    p = s.cmp === "gte" ? Phi(d) : 1 - Phi(d);
    p = clamp(p, 0.02, 0.98);
  } else {
    const drift = fbm(tt, 300 + s.id, [2 * D, 8 * H, 2 * H, 1200], [0.9, 0.35, 0.18, 0.06]);
    p = clamp(sigmoid(Math.log(s.p0 / (1 - s.p0)) + drift), 0.03, 0.97);
  }
  if (s.outcome !== undefined && t >= resolveTs) p = s.outcome === 0 ? 1 : 0;
  // perps disagree with the pool a little: the arbitrage gap
  const gap = 0.045 * fbm(tt, 700 + s.id, [6 * H, 90 * 60, 900], [0.7, 0.25, 0.08]);
  const pp = clamp(p + gap, 0.02, 0.98);
  const age = clamp((tt - t0) / (resolveTs - t0), 0, 1);
  const impact = s.impact * (0.55 + 0.45 * Math.sqrt(age)) * (1 + 0.22 * fbm(tt, 900 + s.id, [D, 4 * H], [0.7, 0.3]));
  return { p, pp, impact };
}

function marksFrom(S: number, pp: number, impact: number) {
  return { cYes: S * (1 + (1 - pp) * impact), cNo: S * (1 - pp * impact) };
}

function buildEvent(s: Spec, now: number): EventAccount {
  const { resolveTs, closeTs, t0 } = timesFor(s, now);
  const head = s.assets[0];
  const threshold = s.kMul ? roundK(mockSpot(head, t0) * s.kMul) : 0;
  const resolved = s.resolvedAgo !== undefined;
  const status = s.landed ? "landed" : resolved ? "resolved" : "open";
  const tEval = resolved ? resolveTs : now;
  const path = eventPath(s, tEval, resolveTs, t0, threshold);

  const markets: Market[] = s.assets.map((a, i) => {
    const b = BASE[a];
    const S = mockSpot(a, tEval);
    const relImpact = path.impact * (i === 0 ? 1 : 0.55 - 0.12 * i);
    const { cYes, cNo } = marksFrom(S, path.pp, relImpact);
    const skewY = ((cYes / S) - 1) * b.skewScale;
    const skewN = ((cNo / S) - 1) * b.skewScale;
    const act = s.activity * (i === 0 ? 1 : 0.45);
    const world = (skew: number, w: number) => {
      const base = b.oiBase * act * (w === 0 ? 0.5 + path.p : 1.5 - path.p);
      const oiShort = base;
      const oiLong = base + skew;
      const vol = cumulative(tEval, t0, (b.p * b.oiBase * 0.06 * act * (w === 0 ? path.p + 0.4 : 1.4 - path.p)) / H, s.id * 3 + w);
      return { skew, oiLong: Math.max(0, oiLong), oiShort: Math.max(0, oiShort - Math.min(0, oiLong)), volumeUsd: vol, entrySum: 0 };
    };
    return { assetId: a, skewScale: b.skewScale, worlds: [world(skewY, 0), world(skewN, 1)] };
  });

  const l0 = 40_000 * (0.5 + s.activity);
  let pool: EventAccount["pool"] = null;
  if (!resolved) {
    const L = liquidityAt({ l0, t0, resolveTs }, now);
    const { x, y } = initReserves(path.p, L);
    const pv = cumulative(now, t0, (l0 * 0.08 * s.activity) / H, s.id * 5);
    pool = { x, y, l0, t0, lastL: L, volume: pv, feesYes: pv * 0.003 * path.p, feesNo: pv * 0.003 * (1 - path.p) };
  }

  const volY = markets.reduce((a, m) => a + m.worlds[0].volumeUsd, 0);
  const volN = markets.reduce((a, m) => a + m.worlds[1].volumeUsd, 0);
  const feesYes = volY * 0.0006 + (pool?.feesYes ?? 0);
  const feesNo = volN * 0.0006 + (pool?.feesNo ?? 0);
  const totalSplit = 60_000 * (0.5 + s.activity) + cumulative(tEval, t0, 1.4 * s.activity, s.id);
  const nAccounts = Math.floor(30 + cumulative(tEval, t0, (12 * s.activity) / H, s.id * 7));

  return {
    address: "Evnt" + seededHex(100 + s.id, 40),
    id: s.id,
    creator: s.id % 3 === 0 ? "Crtr" + seededHex(200 + s.id, 40) : CONFIG.admin,
    question: s.question(resolveTs, threshold),
    category: s.category,
    sourceUrl: s.source,
    kind: s.kind,
    cond: s.kind === "oracle" ? { assetId: head, cmp: s.cmp ?? "gte", threshold } : undefined,
    resolver: s.kind === "manual" ? CONFIG.admin : undefined,
    closeTs,
    resolveTs,
    status,
    outcome: resolved ? (s.outcome ?? 0) : null,
    totalSplit,
    markets,
    ledgers: {
      vaultBal: [totalSplit * 0.18 + feesYes * FEE_SPLIT.vault, totalSplit * 0.18 + feesNo * FEE_SPLIT.vault],
      protocolBal: [feesYes * FEE_SPLIT.protocol, feesNo * FEE_SPLIT.protocol],
      creatorBal: [feesYes * FEE_SPLIT.creator, feesNo * FEE_SPLIT.creator],
    },
    pool,
    stats: {
      nAccounts,
      nOpen: status === "landed" ? 0 : Math.floor(nAccounts * 0.8),
      feesTotal: [feesYes, feesNo],
      trades: Math.floor(cumulative(tEval, t0, (40 * s.activity) / H, s.id * 11)),
    },
  };
}

function buildReality(now: number): EventAccount {
  const markets: Market[] = ([0, 1, 2] as AssetId[]).map((a) => {
    const b = BASE[a];
    const skew = b.skewScale * 0.0012 * fbm(now, 50 + a, [6 * H, H], [0.8, 0.2]);
    const vol = cumulative(now, now - 30 * D, (b.p * b.oiBase * 0.1) / H, 40 + a);
    return {
      assetId: a,
      skewScale: b.skewScale,
      worlds: [
        { skew, oiLong: b.oiBase * 2 + Math.max(0, skew), oiShort: b.oiBase * 2 - Math.min(0, skew), volumeUsd: vol, entrySum: 0 },
        { skew: 0, oiLong: 0, oiShort: 0, volumeUsd: 0, entrySum: 0 },
      ],
    };
  });
  const vol = markets.reduce((s, m) => s + m.worlds[0].volumeUsd, 0);
  return {
    address: "Rlty" + seededHex(99, 40),
    id: 0,
    creator: CONFIG.admin,
    question: "Reality: plain perpetuals on SOL, BTC and ETH",
    category: 2,
    sourceUrl: "",
    kind: "reality",
    closeTs: 0,
    resolveTs: 0,
    status: "resolved",
    outcome: 0,
    totalSplit: 400_000 + cumulative(now, now - 30 * D, 0.6, 9),
    markets,
    ledgers: { vaultBal: [180_000, 0], protocolBal: [vol * 0.0006 * 0.2, 0], creatorBal: [0, 0] },
    pool: null,
    stats: { nAccounts: 410, nOpen: 410, feesTotal: [vol * 0.0006, 0], trades: Math.floor(vol / 900) },
  };
}

function buildOracle(a: AssetId, now: number): Oracle {
  const history = [];
  const step = 10;
  const start = Math.floor(now / step) * step - 127 * step;
  for (let i = 0; i < 128; i++) history.push({ ts: start + i * step, price: mockSpot(a, start + i * step) });
  const price = mockSpot(a, now);
  return {
    address: "Orcl" + seededHex(300 + a, 40),
    assetId: a,
    symbol: BASE[a].symbol,
    feedId: "",
    pythAccount: ["7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE", "4cSM2e6rvbGQUFiJbqytoVMi5GgghSMr8LwVrT9VPSPo", "42amVS4KgzR9rA28tkVYqVXjq9Qa8dcZQMbH5EYFX6XC"][a],
    price,
    conf: price * 0.0004,
    publishTs: now - 2,
    history,
  };
}

export function mockSnapshot(nowSec = Math.floor(Date.now() / 1000)): Snapshot {
  const events = [buildReality(nowSec), ...SPECS.map((s) => buildEvent(s, nowSec))];
  const allocated = events.reduce((s, e) => s + (e.status === "landed" ? 0 : e.totalSplit * 0.18), 0);
  const fy = events.reduce((s, e) => s + e.stats.feesTotal[0], 0);
  const fn = events.reduce((s, e) => s + e.stats.feesTotal[1], 0);
  const vault: Vault = {
    totalShares: 1_000_000,
    freeUsdc: 520_000,
    allocated,
    feesEarnedYes: fy * FEE_SPLIT.vault,
    feesEarnedNo: fn * FEE_SPLIT.vault,
    pnlRealized: 3_100 * fbm(nowSec, 5, [2 * D], [1]),
  };
  return {
    mode: "mock",
    now: nowSec,
    programId: MOCK_PROGRAM_ID,
    config: CONFIG,
    oracles: ([0, 1, 2] as AssetId[]).map((a) => buildOracle(a, nowSec)),
    vault,
    events,
  };
}

/** Premium history for the Fork chart. */
export function mockPremiumSeries(eventId: number, from: number, to: number, step = 60): PremiumPoint[] {
  const s = SPECS.find((x) => x.id === eventId);
  const out: PremiumPoint[] = [];
  if (!s) {
    for (let t = from; t <= to; t += step) {
      const S = mockSpot(0, t);
      out.push({ t, spot: S, cYes: S, cNo: S, pAmm: 1 });
    }
    return out;
  }
  const { resolveTs, t0 } = timesFor(s, to);
  const head = s.assets[0];
  const threshold = s.kMul ? roundK(mockSpot(head, t0) * s.kMul) : 0;
  for (let t = Math.floor(from / step) * step; t <= to; t += step) {
    if (t < t0) continue;
    const S = mockSpot(head, t);
    const path = eventPath(s, t, resolveTs, t0, threshold);
    const { cYes, cNo } = marksFrom(S, path.pp, path.impact);
    out.push({ t, spot: S, cYes, cNo, pAmm: path.p });
  }
  return out;
}

const NAMES = ["7xKp", "9fQa", "3mWd", "Bv2R", "Hn8T", "Ce4Z", "Pq7L", "Yt5S", "Ju3N", "Rk9F", "Wd6M", "Gs2X"];

export function mockActivity(q: { eventId?: number; owner?: string; limit?: number }, now = Math.floor(Date.now() / 1000)): ActivityRow[] {
  const snap = mockSnapshot(now);
  const limit = q.limit ?? 30;
  const rows: ActivityRow[] = [];
  const evs = snap.events.filter((e) => (q.eventId === undefined ? true : e.id === q.eventId) && e.status === "open" || (q.eventId === 0 && e.id === 0));
  if (!evs.length) return rows;
  const bucket = Math.floor(now / 7);
  for (let i = 0; rows.length < limit && i < limit * 3; i++) {
    const k = bucket - i;
    const r = (n: number) => {
      const x = Math.sin(k * 12.9898 + n * 78.233) * 43758.5453;
      return x - Math.floor(x);
    };
    const ev = evs[Math.floor(r(1) * evs.length)];
    const mIdx = r(2) < 0.7 ? 0 : Math.min(ev.markets.length - 1, 1);
    const m = ev.markets[mIdx];
    const world: World = ev.id === 0 ? 0 : r(3) < 0.55 ? 0 : 1;
    const kindRoll = r(4);
    const kind = ev.id === 0 ? "trade" : kindRoll < 0.72 ? "trade" : kindRoll < 0.9 ? "swap" : "split";
    const S = mockSpot(m.assetId, k * 7);
    const sign = r(5) < 0.52 ? 1 : -1;
    const notional = Math.round(200 + r(6) ** 2 * 18_000);
    const size = (sign * notional) / S;
    rows.push({
      sig: seededHex(k * 31 + 7, 88),
      t: k * 7 - Math.floor(r(7) * 6),
      kind,
      eventId: ev.id,
      owner: NAMES[Math.floor(r(8) * NAMES.length)] + seededHex(k, 4),
      world: kind === "split" ? null : world,
      marketIdx: kind === "trade" ? mIdx : null,
      size: kind === "trade" ? size : notional,
      price: kind === "trade" ? S * (1 + (world === 0 ? 0.02 : -0.02) * (ev.id === 0 ? 0 : 1)) : kind === "swap" ? 0.5 + r(9) * 0.4 : null,
      notional,
      fee: kind === "trade" ? notional * 0.0006 : kind === "swap" ? notional * 0.003 : 0,
      pnl: null,
    });
  }
  return rows;
}

export function mockStats(bucket: "1h" | "1d", from: number, to: number): StatsPoint[] {
  const step = bucket === "1h" ? H : D;
  const out: StatsPoint[] = [];
  for (let t = Math.floor(from / step) * step; t <= to; t += step) {
    const a = 1 + 0.35 * fbm(t, 61, [3 * D, D / 2], [0.7, 0.3]);
    const ramp = clamp((t - (to - 30 * D)) / (30 * D), 0.15, 1);
    const scale = step / H;
    const volume = 210_000 * a * ramp * scale;
    const fy = volume * 0.00048 * (1 + 0.2 * fbm(t, 62, [D], [1]));
    const fnn = volume * 0.00034 * (1 + 0.2 * fbm(t, 63, [D], [1]));
    out.push({
      t,
      feesYes: fy,
      feesNo: fnn,
      feesReality: volume * 0.00021,
      volume,
      trades: Math.floor((volume / 2400) * (0.9 + 0.2 * a)),
      wallets: Math.floor((14 + 30 * ramp) * a * Math.sqrt(scale)),
    });
  }
  return out;
}

export function mockEventStats(now = Math.floor(Date.now() / 1000)): EventStatsRow[] {
  return mockSnapshot(now).events.map((e) => ({
    eventId: e.id,
    feesYes: e.stats.feesTotal[0],
    feesNo: e.stats.feesTotal[1],
    volume: e.markets.reduce((s, m) => s + m.worlds[0].volumeUsd + m.worlds[1].volumeUsd, 0) + (e.pool?.volume ?? 0),
    trades: e.stats.trades,
    traders: e.stats.nAccounts,
    creator: e.creator,
  }));
}

export function mockCandles(q: { eventId: number; world: 0 | 1; marketIdx: number; interval: "1m" | "5m" | "1h"; fromSec: number; toSec: number }): Candle[] {
  const step = q.interval === "1m" ? 60 : q.interval === "5m" ? 300 : H;
  const series = mockPremiumSeries(q.eventId, q.fromSec, q.toSec, step / 4);
  const out: Candle[] = [];
  for (let i = 0; i + 4 <= series.length; i += 4) {
    const seg = series.slice(i, i + 4).map((p) => (q.world === 0 ? p.cYes : p.cNo));
    out.push({ t: series[i].t, o: seg[0], h: Math.max(...seg), l: Math.min(...seg), c: seg[3], v: 1000 });
  }
  return out;
}

export const mockIndexer: Indexer = {
  premiumSeries: async (id, from, to) => mockPremiumSeries(id, from, to),
  activity: async (q) => mockActivity(q),
  candles: async (q) => mockCandles(q),
  stats: async (q) => mockStats(q.bucket, q.fromSec, q.toSec),
  eventStats: async () => mockEventStats(),
  leaderboard: async () => [],
  bots: async () => [],
};

export const mockSource: DataSource = {
  mode: "mock",
  snapshot: async () => mockSnapshot(),
  account: async () => null,
  accounts: async () => [],
  lp: async () => null,
  indexer: mockIndexer,
};

export type { WorldAccount };
