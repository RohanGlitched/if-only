// If Only indexer: program logs → aggregates → Firestore documents that /api/indexer/* serves as-is.
// Live: onLogs (websocket) + getSignaturesForAddress polling as a backup. Start: resume from the local
// state file, or backfill from genesis. Every 60 s it reads the open events and oracles for premium points.
//
// Firestore layout (all JSON payloads are exactly the INDEXER-CONTRACT.md response shapes, in a `json` field):
//   iff_activity/all | event_{id} | owner_{address}         { rows }   newest first, 200 max
//   iff_premium/{eventId}_{utcDayStart}                     { points }
//   iff_candles/{eventId}_{world}_{market}_{interval}_{chunkStart}   { candles }
//   iff_stats/hourly_{chunkStart} | daily                   { points }
//   iff_stats/summary                                       { uniqueWallets, uniqueBots, uniquePeople (people), uniqueNonBot, … } lifetime, each wallet once
//   iff_event_stats/all                                     { rows }
//   iff_leaderboard/all                                     { rows }
//   iff_bots/all                                            { rows }
//   iff_team/all                                            { rows }   the team's own test wallets (see teamRefresh)
//   iff_meta/indexer                                        health: updatedAt, lastSlot, lastSlotAt, processed, lastSig
import * as fs from "fs";
import * as path from "path";
import { PublicKey } from "@solana/web3.js";
import { conn, sdk, log, errMsg, sleep, nowS, big, guardProcess, readJson, writeJson } from "./common";
import { commit, getDoc, listDocs } from "./firestore";
import { poolPrice } from "../../sdk/src/pmamm";
import botsList from "../bots.json";

guardProcess();
const STATE_FILE = process.env.INDEXER_STATE ?? path.join(process.cwd(), "indexer-state.json");
const PID = sdk.programId;
const FLUSH_MS = Number(process.env.INDEXER_FLUSH_MS ?? 3000);
const DRY = process.env.INDEXER_DRY === "1";
const ACT_CAP = 200;
const CHUNK = { "1m": 86400, "5m": 7 * 86400, "1h": 60 * 86400 } as const;
const IVL = { "1m": 60, "5m": 300, "1h": 3600 } as const;
type Interval = keyof typeof IVL;
const STATS_CHUNK = 30 * 86400;

const r6 = (v: any) => Number(v.toString()) / 1e6;
const round = (v: number, d = 6) => Math.round(v * 10 ** d) / 10 ** d;

// ------------------------------------------------------------------ state

type Row = {
  sig: string; t: number; kind: string; eventId: number; owner: string; world: 0 | 1 | null; marketIdx: number | null;
  size: number; price: number | null; notional: number; fee: number; pnl: number | null; ix?: number;
};
type Point = { t: number; spot: number; cYes: number; cNo: number; pAmm: number };
type Candle = { t: number; o: number; h: number; l: number; c: number; v: number; ft: number; lt: number };
type StatB = { t: number; feesYes: number; feesNo: number; feesReality: number; volume: number; trades: number; wallets: string[] };
type EvInfo = {
  assets: number[]; ss: number[]; skew: number[][]; pYes: number; creator: string; resolveTs: number; status: number; kind: number;
  feesYes: number; feesNo: number; volume: number; trades: number; traders: string[]; finalWritten?: boolean;
};
type Lb = { owner: string; volume: number; trades: number; fees: number; pnl: number; liquidations: number; lands: number; events: number[]; lastT: number };

type State = {
  lastSig: string | null;
  /** newest program slot seen (any transaction, keeper samples included) and when we saw it */
  lastSlot?: number;
  lastSlotAt?: number;
  seen: string[];
  processed: number;
  activity: Row[];
  premium: Record<string, Point[]>; // `${eventId}_${day}`
  candles: Record<string, Record<string, Candle>>; // `${eventId}_${w}_${m}_${ivl}_${chunk}` → t → candle
  hourly: Record<string, StatB>;
  daily: Record<string, StatB>;
  ev: Record<string, EvInfo>;
  lb: Record<string, Lb>;
  spot: number[];
  /** set once the land rows of v4 cash landings (indexed as $0 before the fix) were re-read from their transactions */
  cashLandFix?: number;
};
const S: State = Object.assign(
  { lastSig: null, seen: [], processed: 0, activity: [], premium: {}, candles: {}, hourly: {}, daily: {}, ev: {}, lb: {}, spot: [0, 0, 0] },
  readJson<Partial<State>>(STATE_FILE, {}),
);
const seen = new Set(S.seen);
const dirty = new Set<string>();
const noteSlot = (slot: number | undefined) => {
  if (slot && slot > (S.lastSlot ?? 0)) {
    S.lastSlot = slot;
    S.lastSlotAt = nowS();
  }
};
const markSeen = (sig: string) => {
  seen.add(sig);
  S.seen.push(sig);
  if (S.seen.length > 6000) for (const s of S.seen.splice(0, 1000)) seen.delete(s);
};

// ------------------------------------------------------------------ helpers

const BOTS = new Map((botsList as any[]).map((b) => [b.address, b]));
const evInfo = (id: number): EvInfo =>
  (S.ev[id] ??= { assets: [], ss: [], skew: [[0, 0], [0, 0], [0, 0]], pYes: id === 0 ? 1 : 0.5, creator: "", resolveTs: 0, status: 0, kind: id === 0 ? 2 : 0, feesYes: 0, feesNo: 0, volume: 0, trades: 0, traders: [] });
const addUniq = (arr: any[], v: any) => {
  if (!arr.includes(v)) arr.push(v);
};
const lbOf = (owner: string) => (S.lb[owner] ??= { owner, volume: 0, trades: 0, fees: 0, pnl: 0, liquidations: 0, lands: 0, events: [], lastT: 0 });

const needAccounts = new Set<number>();

function markOf(e: EvInfo, m: number, w: number, spot: number) {
  const ss = e.ss[m];
  return ss ? spot * (1 + (e.skew[m]?.[w] ?? 0) / ss) : spot;
}

function addPoint(eventId: number, p: Point) {
  if (eventId === 0 || !(p.spot > 0)) return;
  const day = Math.floor(p.t / 86400) * 86400;
  const k = `${eventId}_${day}`;
  const arr = (S.premium[k] ??= []);
  // keep sorted, replace same-second point
  let i = arr.length;
  while (i > 0 && arr[i - 1].t > p.t) i--;
  if (i > 0 && arr[i - 1].t === p.t) arr[i - 1] = p;
  else arr.splice(i, 0, p);
  dirty.add(`premium:${k}`);
}

function pointFor(eventId: number, t: number): Point | null {
  const e = evInfo(eventId);
  if (!e.assets.length) return null;
  const spot = S.spot[e.assets[0]];
  if (!(spot > 0)) return null;
  return { t, spot: round(spot), cYes: round(markOf(e, 0, 0, spot)), cNo: round(markOf(e, 0, 1, spot)), pAmm: round(e.pYes) };
}

function addCandle(eventId: number, w: number, m: number, t: number, px: number, vol: number) {
  if (!(px > 0)) return;
  for (const ivl of Object.keys(IVL) as Interval[]) {
    const b = Math.floor(t / IVL[ivl]) * IVL[ivl];
    const chunk = Math.floor(t / CHUNK[ivl]) * CHUNK[ivl];
    const k = `${eventId}_${w}_${m}_${ivl}_${chunk}`;
    const map = (S.candles[k] ??= {});
    const c = map[b];
    if (!c) map[b] = { t: b, o: px, h: px, l: px, c: px, v: vol, ft: t, lt: t };
    else {
      c.h = Math.max(c.h, px);
      c.l = Math.min(c.l, px);
      if (t >= c.lt) {
        c.c = px;
        c.lt = t;
      }
      if (t < c.ft) {
        c.o = px;
        c.ft = t;
      }
      c.v = round(c.v + vol, 6);
    }
    dirty.add(`candles:${k}`);
  }
}

function stat(t: number, f: (b: StatB) => void) {
  for (const [tab, size, name] of [[S.hourly, 3600, "hourly"], [S.daily, 86400, "daily"]] as const) {
    const bt = Math.floor(t / size) * size;
    const b = (tab[bt] ??= { t: bt, feesYes: 0, feesNo: 0, feesReality: 0, volume: 0, trades: 0, wallets: [] });
    f(b);
    dirty.add(name === "hourly" ? `stats:hourly_${Math.floor(bt / STATS_CHUNK) * STATS_CHUNK}` : "stats:daily");
  }
}

function pushActivity(r: Row) {
  S.activity.unshift(r);
  dirty.add("activity:all");
  dirty.add(`activity:event_${r.eventId}`);
  if (r.owner) dirty.add(`activity:owner_${r.owner}`);
  // prune: keep at most ACT_CAP rows per event and per owner, plus the newest ACT_CAP overall
  if (S.activity.length > 30_000) S.activity.length = 30_000;
}

// ------------------------------------------------------------------ event handlers

function handle(name: string, d: Record<string, any>, sig: string, ix: number, blockTime: number | null) {
  const t = d.ts !== undefined ? Number(d.ts.toString()) : blockTime ?? nowS();
  const id = d.eventId !== undefined ? Number(d.eventId.toString()) : -1;
  const owner: string = d.owner ? (d.owner as PublicKey).toBase58() : "";
  const base = { sig, t, eventId: id, owner, ix };
  switch (name) {
    case "EventCreated": {
      const e = evInfo(id);
      e.assets = (d.assetIds as number[]).slice(0, d.nMarkets);
      e.pYes = r6(d.pYes);
      e.creator = (d.creator as PublicKey).toBase58();
      e.resolveTs = Number(d.resolveTs.toString());
      e.kind = d.kind;
      needAccounts.add(id);
      pushActivity({ ...base, kind: "create", owner: e.creator, world: null, marketIdx: null, size: r6(d.alloc), price: r6(d.pYes), notional: r6(d.alloc), fee: 0, pnl: null });
      const p = pointFor(id, t);
      if (p) addPoint(id, p);
      dirty.add("eventstats");
      break;
    }
    case "Traded": {
      const e = evInfo(id);
      const m = d.marketIdx as number;
      const w = d.world as number;
      const spot = r6(d.oraclePrice);
      S.spot[d.assetId] = spot;
      if (!e.assets.length) needAccounts.add(id);
      if (e.assets[m] === undefined) e.assets[m] = d.assetId;
      (e.skew[m] ??= [0, 0])[w] = Number(d.postSkew.toString());
      const notional = r6(d.notional);
      const fee = r6(d.fee);
      const pnl = r6(d.realizedPnl);
      const size = Number(d.sizeDelta.toString()) / 1e6;
      const newSize = Number(d.newSize.toString());
      const adds = pnl === 0 && Math.abs(newSize) >= Math.abs(newSize - Number(d.sizeDelta.toString()));
      pushActivity({ ...base, kind: "trade", world: w as 0 | 1, marketIdx: m, size, price: r6(d.fillPrice), notional, fee, pnl: adds ? null : pnl });
      addCandle(id, w, m, t, r6(d.postMark), notional);
      if (m === 0 && id !== 0) {
        const p = pointFor(id, t);
        if (p) {
          if (w === 0) p.cYes = round(r6(d.postMark));
          else p.cNo = round(r6(d.postMark));
          addPoint(id, p);
        }
      }
      stat(t, (b) => {
        if (id === 0) b.feesReality = round(b.feesReality + fee);
        else if (w === 0) b.feesYes = round(b.feesYes + fee);
        else b.feesNo = round(b.feesNo + fee);
        b.volume = round(b.volume + notional);
        b.trades++;
        addUniq(b.wallets, owner);
      });
      if (id === 0 || w === 0) e.feesYes = round(e.feesYes + fee);
      else e.feesNo = round(e.feesNo + fee);
      e.volume = round(e.volume + notional);
      e.trades++;
      addUniq(e.traders, owner);
      dirty.add("eventstats");
      const l = lbOf(owner);
      l.volume = round(l.volume + notional);
      l.trades++;
      l.fees = round(l.fees + fee);
      l.pnl = round(l.pnl + pnl);
      addUniq(l.events, id);
      l.lastT = Math.max(l.lastT, t);
      dirty.add("leaderboard");
      break;
    }
    case "Swapped": {
      const e = evInfo(id);
      e.pYes = r6(d.pYes);
      const amountIn = r6(d.amountIn);
      const out = r6(d.amountOut);
      const fee = r6(d.fee);
      const paidWorld = d.dir === 0 ? 1 : 0;
      pushActivity({ ...base, kind: "swap", world: paidWorld as 0 | 1, marketIdx: null, size: amountIn, price: amountIn > 0 ? round(out / amountIn) : null, notional: amountIn, fee, pnl: null });
      const p = pointFor(id, t);
      if (p) addPoint(id, p);
      stat(t, (b) => {
        if (paidWorld === 0) b.feesYes = round(b.feesYes + fee);
        else b.feesNo = round(b.feesNo + fee);
        b.volume = round(b.volume + amountIn);
        b.trades++;
        addUniq(b.wallets, owner);
      });
      if (paidWorld === 0) e.feesYes = round(e.feesYes + fee);
      else e.feesNo = round(e.feesNo + fee);
      e.volume = round(e.volume + amountIn);
      e.trades++;
      addUniq(e.traders, owner);
      dirty.add("eventstats");
      const l = lbOf(owner);
      l.volume = round(l.volume + amountIn);
      l.trades++;
      l.fees = round(l.fees + fee);
      addUniq(l.events, id);
      l.lastT = Math.max(l.lastT, t);
      dirty.add("leaderboard");
      break;
    }
    case "Split":
    case "Merged": {
      const usdc = r6(d.usdc);
      pushActivity({ ...base, kind: name === "Split" ? "split" : "merge", world: null, marketIdx: null, size: usdc, price: null, notional: usdc, fee: 0, pnl: null });
      stat(t, (b) => addUniq(b.wallets, owner));
      addUniq(evInfo(id).traders, owner);
      dirty.add("eventstats");
      const l = lbOf(owner);
      addUniq(l.events, id);
      l.lastT = Math.max(l.lastT, t);
      dirty.add("leaderboard");
      break;
    }
    case "Liquidated": {
      const n = r6(d.notionalClosed);
      const pnl = r6(d.realizedPnl);
      pushActivity({ ...base, kind: "liquidate", world: d.world, marketIdx: null, size: n, price: null, notional: n, fee: r6(d.penalty), pnl });
      stat(t, (b) => addUniq(b.wallets, owner));
      needAccounts.add(id);
      const l = lbOf(owner);
      l.liquidations++;
      l.pnl = round(l.pnl + pnl - r6(d.penalty));
      dirty.add("leaderboard");
      break;
    }
    case "Landed": {
      // what the account took out of the event, net of the landing fee: moved into Reality, or (program v4 cash
      // landing, where bal_moved is 0) paid straight to the owner's USDC account
      const moved = round(r6(d.balMoved) + r6(d.paidToOwner ?? 0));
      const fee = r6(d.fee);
      const pnl = r6(d.realizedOnNet);
      pushActivity({ ...base, kind: "land", world: d.world, marketIdx: null, size: moved, price: null, notional: moved, fee, pnl });
      stat(t, (b) => {
        if (id !== 0) {
          if (d.world === 0) b.feesYes = round(b.feesYes + fee);
          else b.feesNo = round(b.feesNo + fee);
        }
        addUniq(b.wallets, owner);
      });
      const l = lbOf(owner);
      l.lands++;
      l.pnl = round(l.pnl + pnl);
      dirty.add("leaderboard");
      needAccounts.add(id);
      needAccounts.add(0);
      break;
    }
    case "Resolved": {
      const e = evInfo(id);
      e.status = 1;
      const by = (d.by as PublicKey).toBase58();
      pushActivity({ ...base, kind: "resolve", owner: by === PublicKey.default.toBase58() ? "" : by, world: d.outcome, marketIdx: null, size: 0, price: r6(d.resolvedPrice), notional: 0, fee: 0, pnl: null });
      const rts = e.resolveTs || t;
      const p = pointFor(id, rts);
      if (p) addPoint(id, p);
      e.finalWritten = true;
      needAccounts.add(id);
      dirty.add("eventstats");
      break;
    }
    case "PricePosted": {
      S.spot[d.assetId] = r6(d.price);
      break;
    }
    case "VaultLanded": {
      evInfo(id).status = 2;
      dirty.add("eventstats");
      break;
    }
  }
}

function ingest(sig: string, logs: string[], blockTime: number | null) {
  if (seen.has(sig)) return;
  markSeen(sig);
  let evs: { name: string; data: Record<string, any> }[] = [];
  try {
    evs = sdk.parseEvents(logs);
  } catch (e) {
    log(`parse ${sig.slice(0, 8)}`, errMsg(e));
  }
  evs.forEach((e, i) => {
    try {
      // Anchor 0.31's EventParser returns camelCase names (traded, eventCreated); normalise to the IDL's PascalCase
      handle(e.name.charAt(0).toUpperCase() + e.name.slice(1), e.data, sig, i, blockTime);
    } catch (err) {
      log(`handle ${e.name} ${sig.slice(0, 8)}`, errMsg(err));
    }
  });
  S.processed++;
}

// ------------------------------------------------------------------ chain reads

async function syncAccounts(ids: number[]) {
  if (!ids.length) return;
  const keys = ids.map((id) => sdk.eventPda(id));
  for (let i = 0; i < keys.length; i += 100) {
    const infos = await conn.getMultipleAccountsInfo(keys.slice(i, i + 100), "confirmed");
    infos.forEach((info, j) => {
      if (!info) return;
      const a = sdk.decodeAccount("event", info.data);
      const id = Number(big(a.id));
      const e = evInfo(id);
      e.assets = a.markets.slice(0, a.nMarkets).map((m: any) => m.assetId);
      e.ss = a.markets.slice(0, a.nMarkets).map((m: any) => Number(big(m.skewScale)));
      e.skew = a.markets.slice(0, a.nMarkets).map((m: any) => [Number(big(m.worlds[0].skew)), Number(big(m.worlds[1].skew))]);
      e.pYes = a.kind === 2 ? 1 : poolPrice(a as any);
      e.creator = a.creator.toBase58();
      e.resolveTs = Number(big(a.resolveTs));
      e.status = a.status;
      e.kind = a.kind;
      const fy = r6(a.feesTotal[0]);
      const fn = r6(a.feesTotal[1]);
      if (fy !== e.feesYes || fn !== e.feesNo) {
        e.feesYes = fy;
        e.feesNo = fn;
        dirty.add("eventstats");
      }
    });
  }
}

async function readOracles() {
  const infos = await conn.getMultipleAccountsInfo([0, 1, 2].map((a) => sdk.oraclePda(a)), "confirmed");
  infos.forEach((i, a) => {
    if (i) S.spot[a] = r6(sdk.decodeAccount("oracle", i.data).price);
  });
}

let lastFullSync = 0;
async function minuteSample() {
  const t = nowS();
  if (Date.now() - lastFullSync > 5 * 60_000) {
    lastFullSync = Date.now();
    const all = await sdk.allEvents();
    await syncAccounts(all.map((x) => Number(big(x.account.id))));
  } else {
    const open = Object.entries(S.ev).filter(([id, e]) => e.status !== 2 || Number(id) === 0).map(([id]) => Number(id));
    await syncAccounts(open);
  }
  await readOracles();
  for (const [ids, e] of Object.entries(S.ev)) {
    const id = Number(ids);
    if (!e.assets.length) continue;
    if (id === 0) {
      for (let m = 0; m < e.assets.length; m++) addCandle(0, 0, m, t, markOf(e, m, 0, S.spot[e.assets[m]]), 0);
      continue;
    }
    if (e.status !== 0) continue;
    const p = pointFor(id, t);
    if (p) addPoint(id, p);
    for (let m = 0; m < e.assets.length; m++) for (const w of [0, 1]) addCandle(id, w, m, t, markOf(e, m, w, S.spot[e.assets[m]]), 0);
  }
}

// ------------------------------------------------------------------ signatures: backfill, catch-up, poll

async function fetchAndIngest(sigs: { signature: string; blockTime?: number | null }[]) {
  for (const s of sigs) {
    if (seen.has(s.signature)) continue;
    for (let i = 0; i < 4; i++) {
      try {
        const tx = await conn.getTransaction(s.signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
        if (tx?.meta && !tx.meta.err) ingest(s.signature, tx.meta.logMessages ?? [], tx.blockTime ?? s.blockTime ?? null);
        else markSeen(s.signature);
        break;
      } catch (e) {
        await sleep(800 * (i + 1));
      }
    }
    await sleep(120);
  }
}

/** Signatures newer than `until` (or all, from genesis), oldest first, without failed and sample-only txs. */
async function sigsSince(until: string | null) {
  const out: { signature: string; blockTime?: number | null }[] = [];
  let before: string | undefined;
  for (;;) {
    const page = await conn.getSignaturesForAddress(PID, { before, until: until ?? undefined, limit: 1000 }, "confirmed");
    if (!page.length) break;
    for (const s of page) {
      if (s.err) continue;
      if (s.memo && s.memo.includes("iff:sample")) continue;
      out.push(s);
    }
    before = page[page.length - 1].signature;
    if (page.length < 1000) break;
  }
  return out.reverse();
}

async function poll() {
  const page = await conn.getSignaturesForAddress(PID, { limit: 100 }, "confirmed");
  const missing = page.filter((s) => !s.err && !seen.has(s.signature) && !(s.memo && s.memo.includes("iff:sample"))).reverse();
  if (missing.length) await fetchAndIngest(missing);
  if (page.length) {
    S.lastSig = page[0].signature;
    noteSlot(page[0].slot);
  }
}

// ------------------------------------------------------------------ flush to Firestore

function downsample<T>(arr: T[], max: number): T[] {
  if (arr.length <= max) return arr;
  const out: T[] = [];
  const step = (arr.length - 1) / (max - 1);
  for (let i = 0; i < max; i++) out.push(arr[Math.round(i * step)]);
  out[out.length - 1] = arr[arr.length - 1];
  return out;
}

const cleanRow = ({ ix, ...r }: Row) => r;

function buildDoc(key: string): { col: string; id: string; data: Record<string, any> } | null {
  const [kind, rest] = key.split(/:(.*)/s);
  const now = nowS();
  switch (kind) {
    case "activity": {
      let rows: Row[];
      if (rest === "all") rows = S.activity.slice(0, ACT_CAP);
      else if (rest.startsWith("event_")) {
        const id = Number(rest.slice(6));
        rows = S.activity.filter((r) => r.eventId === id).slice(0, ACT_CAP);
      } else {
        const o = rest.slice(6);
        rows = S.activity.filter((r) => r.owner === o).slice(0, ACT_CAP);
      }
      rows.sort((a, b) => b.t - a.t);
      return { col: "iff_activity", id: rest, data: { json: JSON.stringify({ rows: rows.map(cleanRow) }), n: rows.length, updatedAt: now } };
    }
    case "premium": {
      const pts = S.premium[rest] ?? [];
      const [eventId, day] = rest.split("_").map(Number);
      return { col: "iff_premium", id: rest, data: { json: JSON.stringify({ points: downsample(pts, 3000) }), eventId, day, n: pts.length, updatedAt: now } };
    }
    case "candles": {
      const m = S.candles[rest] ?? {};
      const list = Object.values(m).sort((a, b) => a.t - b.t).map(({ ft, lt, ...c }) => ({ ...c, o: round(c.o), h: round(c.h), l: round(c.l), c: round(c.c), v: round(c.v, 2) }));
      return { col: "iff_candles", id: rest, data: { json: JSON.stringify({ candles: list }), n: list.length, updatedAt: now } };
    }
    case "stats": {
      const tab = rest === "daily" ? S.daily : S.hourly;
      let pts = Object.values(tab);
      if (rest !== "daily") {
        const c0 = Number(rest.split("_")[1]);
        pts = pts.filter((p) => p.t >= c0 && p.t < c0 + STATS_CHUNK);
      }
      pts.sort((a, b) => a.t - b.t);
      const out = pts.map((p) => ({ t: p.t, feesYes: round(p.feesYes), feesNo: round(p.feesNo), feesReality: round(p.feesReality), volume: round(p.volume, 2), trades: p.trades, wallets: p.wallets.length }));
      return { col: "iff_stats", id: rest, data: { json: JSON.stringify({ points: out }), n: out.length, updatedAt: now } };
    }
    case "eventstats": {
      const rows = Object.entries(S.ev)
        .map(([id, e]) => ({ eventId: Number(id), feesYes: round(e.feesYes), feesNo: round(e.feesNo), volume: round(e.volume, 2), trades: e.trades, traders: e.traders.length, creator: e.creator }))
        .sort((a, b) => a.eventId - b.eventId);
      return { col: "iff_event_stats", id: "all", data: { json: JSON.stringify({ rows }), n: rows.length, updatedAt: now } };
    }
    case "leaderboard": {
      const rows = Object.values(S.lb)
        .map((l) => {
          const b = BOTS.get(l.owner);
          return { owner: l.owner, name: b?.name ?? null, bot: !!b, volume: round(l.volume, 2), trades: l.trades, fees: round(l.fees), pnl: round(l.pnl), liquidations: l.liquidations, lands: l.lands, events: l.events.length, lastT: l.lastT };
        })
        .sort((a, b) => b.volume - a.volume)
        .slice(0, 200);
      return { col: "iff_leaderboard", id: "all", data: { json: JSON.stringify({ rows }), n: rows.length, updatedAt: now } };
    }
  }
  return null;
}

// ------------------------------------------------------------------ team test wallets
//
// The team's own test wallets (judge agents, live-flow runs, local dev) are told apart from people by where their
// practice USDC came from: the web faucet records a keyed hash of the client IP per wallet (iff_wallet_meta/{wallet},
// backfilled from the faucet's rate-limit records from 07:33 UTC Dec 7 2026, scripts/team-wallets.mjs), and a wallet
// is "team" if any of its hashes is in iff_config/teamIpHashes, or it is listed in iff_config/teamWallets (the
// keeper, relayer and other team keys). Refreshed every 5 minutes.
const TEAM = new Map<string, string>(); // address → why
let teamAt = 0;
let teamSince: number | null = null;
async function teamRefresh() {
  const [cfg, extra, metas] = await Promise.all([getDoc("iff_config", "teamIpHashes"), getDoc("iff_config", "teamWallets"), listDocs("iff_wallet_meta")]);
  const hashes = new Set<string>(Array.isArray(cfg?.hashes) ? cfg!.hashes : []);
  TEAM.clear();
  let first = Infinity;
  for (const m of metas) {
    const w = String(m.data.wallet ?? m.id);
    if (Number(m.data.firstAt) > 0) first = Math.min(first, Number(m.data.firstAt));
    const hs: string[] = Array.isArray(m.data.ipHashes) ? m.data.ipHashes : [];
    if (hs.some((h) => hashes.has(h))) TEAM.set(w, "faucet claim from a team network");
  }
  const listed: any[] = extra?.json ? JSON.parse(extra.json).rows ?? [] : [];
  for (const r of listed) if (r?.address) TEAM.set(String(r.address), String(r.role ?? "team key"));
  teamSince = Number.isFinite(first) ? first : null;
  teamAt = nowS();
  if (!DRY)
    await commit([
      {
        col: "iff_team",
        id: "all",
        data: { json: JSON.stringify({ rows: [...TEAM].map(([address, why]) => ({ address, why })), since: teamSince, updatedAt: teamAt }), n: TEAM.size, updatedAt: teamAt },
      },
    ]);
}

/** Lifetime distinct wallets: every owner that split, merged, swapped, traded, was liquidated or landed, counted once. */
function summaryDoc() {
  const owners = Object.keys(S.lb);
  const bots = owners.filter((o) => BOTS.has(o)).length;
  const isPerson = (o: string) => !BOTS.has(o) && !TEAM.has(o);
  const people = owners.filter(isPerson);
  const team = owners.filter((o) => !BOTS.has(o) && TEAM.has(o));
  const sum = (xs: string[], f: (l: Lb) => number) => Math.round(xs.reduce((s, o) => s + f(S.lb[o]), 0) * 100) / 100;
  const now = nowS();
  const active24h = owners.filter((o) => S.lb[o].lastT >= now - 86400);
  // house market makers' share of lifetime volume (trades + swaps, USD notional) and fees paid
  let vol = 0, volHouse = 0, fees = 0, feesHouse = 0;
  for (const o of owners) {
    const l = S.lb[o];
    vol += l.volume;
    fees += l.fees;
    if (BOTS.has(o)) {
      volHouse += l.volume;
      feesHouse += l.fees;
    }
  }
  const share = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 10_000) / 10_000 : null);
  const body = {
    uniqueWallets: owners.length,
    uniqueBots: bots,
    // one definition of "people" everywhere: neither a labelled house bot nor a team test wallet (= people.wallets).
    // Every wallet except the bots is uniqueNonBot / otherWallets.
    uniquePeople: people.length,
    uniqueNonBot: owners.length - bots,
    otherWallets: owners.length - bots,
    activeWallets24h: active24h.length,
    activePeople24h: active24h.filter(isPerson).length,
    activeNonBot24h: active24h.filter((o) => !BOTS.has(o)).length,
    // people = neither a labelled house bot nor a team test wallet (iff_team/all)
    people: {
      wallets: people.length,
      volumeUsd: sum(people, (l) => l.volume),
      feesUsd: sum(people, (l) => l.fees),
      trades: people.reduce((s, o) => s + S.lb[o].trades, 0),
      active24h: active24h.filter(isPerson).length,
    },
    teamWallets: team.length,
    teamVolumeUsd: sum(team, (l) => l.volume),
    teamTaggedAt: teamAt || null,
    peopleNote: `People exclude the ${bots} labelled house bots and ${team.length} team test wallets (judge agents, live-flow runs, local dev): wallets whose practice USDC came from a team network, by a keyed IP hash the faucet records${teamSince ? ` since ${new Date(teamSince * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC` : ""}, plus the team's own keys. Team wallets funded before then are listed by address in iff_config/teamWallets. uniquePeople and activePeople24h are people by this definition; uniqueNonBot, otherWallets and activeNonBot24h count every wallet except the bots.`,
    houseShare: {
      volume: share(volHouse, vol),
      fees: share(feesHouse, fees),
      volumeUsd: Math.round(vol * 100) / 100,
      houseVolumeUsd: Math.round(volHouse * 100) / 100,
      feesUsd: Math.round(fees * 100) / 100,
      houseFeesUsd: Math.round(feesHouse * 100) / 100,
      note: "House market makers (the labelled bots) as a share of lifetime volume (trades and swaps) and of fees paid. Other wallets include our own test runs and judges.",
    },
    note: "Each wallet counted once across all events. Per-bucket `wallets` in the series are distinct per bucket and must not be summed.",
  };
  return { col: "iff_stats", id: "summary", data: { json: JSON.stringify(body), ...body, updatedAt: now } };
}

let flushing = false;
let flushErrs = 0;
let metaAt = 0;
async function flush() {
  // the meta document is the health signal: write it at least once a minute even when nothing else changed
  if (flushing || (!dirty.size && nowS() - metaAt < 60)) return;
  flushing = true;
  const keys = [...dirty];
  dirty.clear();
  try {
    const docs = keys.map(buildDoc).filter(Boolean) as any[];
    if (keys.includes("leaderboard") || nowS() - metaAt >= 60) docs.push(summaryDoc());
    docs.push({
      col: "iff_meta",
      id: "indexer",
      data: { updatedAt: nowS(), processed: S.processed, lastSig: S.lastSig ?? "", lastSlot: S.lastSlot ?? 0, lastSlotAt: S.lastSlotAt ?? 0, events: Object.keys(S.ev).length, activity: S.activity.length },
    });
    if (!DRY) await commit(docs);
    metaAt = nowS();
    flushErrs = 0;
  } catch (e) {
    keys.forEach((k) => dirty.add(k));
    if (flushErrs++ % 10 === 0) log("flush failed", errMsg(e));
  } finally {
    flushing = false;
  }
}

function saveState() {
  writeJson(STATE_FILE, S);
}

// ------------------------------------------------------------------ main

/**
 * One-time backfill: before the fix above, a v4 cash landing (bal_moved 0, paid_to_owner > 0) was indexed as a $0
 * land row, so the house bots' result on those events read as a loss of everything they split in. Re-reads each $0
 * land row's transaction and sets the paid amount. Recorded in iff_meta/cash_land_fix (the bots service re-books its
 * sweeps from it).
 */
async function fixCashLandRows() {
  if (S.cashLandFix) return;
  const rows = S.activity.filter((r) => r.kind === "land" && !(r.size > 0));
  const sigs = [...new Set(rows.map((r) => r.sig))];
  let fixed = 0;
  let usd = 0;
  const events = new Set<number>();
  for (let i = 0; i < sigs.length; i += 10) {
    const txs = await Promise.all(sigs.slice(i, i + 10).map((sig) => conn.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 }).catch(() => null)));
    txs.forEach((tx, j) => {
      const sig = sigs[i + j];
      if (!tx?.meta) return;
      for (const e of sdk.parseEvents(tx.meta.logMessages ?? [])) {
        if (!/^landed$/i.test(e.name)) continue;
        const paid = r6(e.data.paidToOwner ?? 0);
        if (!(paid > 0)) continue;
        const owner = (e.data.owner as PublicKey).toBase58();
        const id = Number(e.data.eventId.toString());
        for (const r of rows) {
          if (r.sig !== sig || r.owner !== owner || r.eventId !== id) continue;
          r.size = round(r6(e.data.balMoved) + paid);
          r.notional = r.size;
          fixed++;
          usd += paid;
          events.add(id);
          dirty.add(`activity:event_${id}`);
          dirty.add(`activity:owner_${owner}`);
        }
      }
    });
  }
  dirty.add("activity:all");
  S.cashLandFix = nowS();
  const evList = [...events].sort((a, b) => a - b);
  log(`cash-landing backfill: ${fixed} land rows set to their paid amount ($${usd.toFixed(2)}) on events ${evList.join(",") || "none"}`);
  await commit([
    {
      col: "iff_meta",
      id: "cash_land_fix",
      data: { json: JSON.stringify({ rows: fixed, usd: round(usd, 2), events: evList, checkedRows: rows.length, at: S.cashLandFix }), done: true, rows: fixed, at: S.cashLandFix },
    },
  ]).catch((err) => log("cash_land_fix doc", errMsg(err)));
}

async function main() {
  log(`indexer ${PID.toBase58()} state=${S.lastSig ? "resume" : "genesis"} processed=${S.processed}`);
  // live first, so nothing is missed while catching up
  let lastLive = Date.now();
  const subscribe = () =>
    conn.onLogs(
      PID,
      (l, ctx) => {
        lastLive = Date.now();
        noteSlot(ctx?.slot);
        if (!l.err) ingest(l.signature, l.logs, null);
        else markSeen(l.signature);
      },
      "confirmed",
    );
  let sub = subscribe();

  const backlog = await sigsSince(S.lastSig);
  log(`catching up ${backlog.length} transactions`);
  await fetchAndIngest(backlog);
  const all = await sdk.allEvents();
  await syncAccounts(all.map((x) => Number(big(x.account.id))));
  await readOracles();
  dirty.add("eventstats");
  dirty.add("leaderboard");
  dirty.add("activity:all");
  await commit([{ col: "iff_bots", id: "all", data: { json: JSON.stringify({ rows: botsList }), n: (botsList as any[]).length, updatedAt: nowS() } }]).catch((e) => log("bots doc", errMsg(e)));
  log(`caught up: ${S.processed} txs, ${Object.keys(S.ev).length} events, ${S.activity.length} activity rows`);
  await fixCashLandRows().catch((e) => log("cash-landing backfill", errMsg(e)));

  await teamRefresh().catch((e) => log("team wallets", errMsg(e)));
  setInterval(() => teamRefresh().then(() => dirty.add("leaderboard")).catch((e) => log("team wallets", errMsg(e))), 5 * 60_000);
  setInterval(flush, FLUSH_MS);
  setInterval(saveState, 30_000);
  setInterval(() => minuteSample().catch((e) => log("minute sample", errMsg(e))), 60_000);
  minuteSample().catch((e) => log("minute sample", errMsg(e)));
  setInterval(async () => {
    if (needAccounts.size) {
      const ids = [...needAccounts];
      needAccounts.clear();
      await syncAccounts(ids).catch(() => ids.forEach((i) => needAccounts.add(i)));
    }
  }, 5000);
  setInterval(() => log(`heartbeat processed=${S.processed} activity=${S.activity.length} events=${Object.keys(S.ev).length} lastLive=${Math.round((Date.now() - lastLive) / 1000)}s`), 10 * 60_000);
  for (;;) {
    await sleep(15_000);
    await poll().catch((e) => log("poll", errMsg(e)));
    // resubscribe if the websocket went quiet for long (samples land every ~10–60 s)
    if (Date.now() - lastLive > 5 * 60_000) {
      log("websocket quiet, resubscribing");
      await conn.removeOnLogsListener(sub).catch(() => {});
      sub = subscribe();
      lastLive = Date.now();
    }
  }
}

process.on("SIGTERM", () => {
  saveState();
  process.exit(0);
});
main();
