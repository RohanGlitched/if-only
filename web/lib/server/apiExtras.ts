/**
 * Server-only extras for the public API: the published model's fair odds per event, and how each resolved event
 * was resolved (price, Pyth publish time, transaction). Resolution facts never change, so they are cached for
 * the life of the server instance; model odds for 20 seconds.
 */
import { BorshCoder, EventParser, type Idl } from "@coral-xyz/anchor";
import { PublicKey } from "@solana/web3.js";
import { connection, programId } from "./env";
import { loadIdl } from "./idl";
import { indexerUrl } from "@/lib/data/serverIndexer";
import { firestoreIndexer, firestoreIndexerOn } from "@/lib/data/indexerFirestore";
import type { EventAccount } from "@/lib/data/types";

async function indexer<T>(route: string, q: Record<string, string>): Promise<T | null> {
  const base = indexerUrl();
  try {
    if (base) {
      const r = await fetch(`${base}/${route}?${new URLSearchParams(q)}`, { cache: "no-store", signal: AbortSignal.timeout(5000) });
      return r.ok ? ((await r.json()) as T) : null;
    }
    if (firestoreIndexerOn()) return (await firestoreIndexer(route, new URLSearchParams(q))) as T;
  } catch {}
  return null;
}

// ---------------------------------------------------------------- model odds

let modelCache: { at: number; v: Map<number, { pFair: number; updatedAt: number }> } | null = null;

/** The bots' published fair odds (keeper model, /api/indexer/model), by event id. Empty when unavailable. */
export async function modelOdds(): Promise<Map<number, { pFair: number; updatedAt: number }>> {
  if (modelCache && Date.now() - modelCache.at < 20_000) return modelCache.v;
  const j = await indexer<{ rows?: { eventId: number; pFair: number; updatedAt?: number }[] }>("model", {});
  const v = new Map<number, { pFair: number; updatedAt: number }>();
  for (const r of j?.rows ?? []) if (Number.isFinite(r.pFair)) v.set(Number(r.eventId), { pFair: r.pFair, updatedAt: r.updatedAt ?? 0 });
  if (j || !modelCache) modelCache = { at: Date.now(), v };
  return modelCache.v;
}

// ---------------------------------------------------------------- resolution facts

export interface Resolution {
  /** the resolution transaction */
  sig: string | null;
  /** price the event resolved on (oracle events), dollars */
  price: number | null;
  /** publish time of the Pyth update or oracle sample used, unix seconds (oracle events) */
  publishTime: number | null;
  /** when the resolution transaction ran, unix seconds */
  resolvedTs: number | null;
  /**
   * How the program decided it, from its own Resolved log (program v4 `path`): "pyth_update" (0, the canonical Pyth
   * update passed in), "canonical_sample" (1, the stored first update after the time), "sample" (2, the fallback from
   * the stored history 5 minutes after), "manual" (3, the resolver). Before v4 the log has no path, so it is read
   * from the instruction (a fourth account is the Pyth update).
   */
  path: "pyth_update" | "canonical_sample" | "sample" | "manual" | null;
  /** the program's Resolved.path code (0-3), when the log carries it (program v4) */
  pathCode?: number | null;
  /** the odds-pool reserve handed to the vault in the winning world at resolution, dollars */
  poolToVault?: number | null;
}

const done = new Map<number, Resolution>();
/** last lookup time per event, so an incomplete answer is retried at most once a minute */
const tried = new Map<number, number>();
const inflight = new Map<number, Promise<void>>();
let parser: EventParser | null = null;

export async function eventParser(): Promise<EventParser | null> {
  if (parser) return parser;
  const idl = await loadIdl();
  const pid = programId();
  if (!idl || !pid) return null;
  parser = new EventParser(pid, new BorshCoder(idl as Idl));
  return parser;
}

const n = (v: unknown) => (v === null || v === undefined ? 0 : typeof v === "number" ? v : Number(String(v)));
/** Resolved.path (program v4) → the API's path name */
const PATH_NAMES: Record<number, Resolution["path"]> = { 0: "pyth_update", 1: "canonical_sample", 2: "sample", 3: "manual" };
/** Anchor discriminator of resolve_oracle */
const RESOLVE_ORACLE_DISC = Buffer.from([88, 89, 32, 52, 205, 171, 184, 249]);
/** Anchor event discriminator of Resolved */
const RESOLVED_DISC = Buffer.from([148, 46, 187, 66, 35, 1, 255, 147]);

/**
 * Resolved { event_id u64, outcome u8, kind u8, resolved_price u64, sample_ts i64, pool_to_vault u64, by pubkey,
 * ts i64, path u8 (v4) } from the transaction's "Program data:" logs; fields an older program did not log are null.
 */
function decodeResolved(logs: string[]): { price: number; sampleTs: number; poolToVault: number | null; ts: number; path: number | null } | null {
  for (const l of logs) {
    const m = l.match(/^Program data: (.+)$/);
    if (!m) continue;
    let b: Buffer;
    try {
      b = Buffer.from(m[1], "base64");
    } catch {
      continue;
    }
    if (b.length < 8 + 8 + 1 + 1 + 8 || !b.subarray(0, 8).equals(RESOLVED_DISC)) continue;
    let o = 8 + 8 + 1 + 1;
    const price = Number(b.readBigUInt64LE(o)) / 1e6;
    o += 8;
    const sampleTs = b.length >= o + 8 ? Number(b.readBigInt64LE(o)) : 0;
    o += 8;
    const poolToVault = b.length >= o + 8 ? Number(b.readBigUInt64LE(o)) / 1e6 : null;
    o += 8 + 32;
    const ts = b.length >= o + 8 ? Number(b.readBigInt64LE(o)) : 0;
    o += 8;
    const path = b.length >= o + 1 ? b[o] : null;
    return { price, sampleTs, poolToVault, ts, path };
  }
  return null;
}

async function findResolution(ev: EventAccount): Promise<void> {
  const conn = connection();
  let sig: string | null = null;
  // 1. the indexer's activity for this event carries the resolve row
  const act = await indexer<{ rows?: { kind: string; sig: string }[] }>("activity", { event: String(ev.id), limit: "200" });
  sig = act?.rows?.find((r) => r.kind === "resolve")?.sig ?? null;
  // 2. else the event account's own signatures
  if (!sig && ev.address) {
    try {
      const sigs = await conn.getSignaturesForAddress(new PublicKey(ev.address), { limit: 100 });
      const ok = sigs.filter((s) => !s.err && (!ev.resolvedTs || !s.blockTime || Math.abs(s.blockTime - ev.resolvedTs) < 120));
      const txs = await conn.getTransactions(ok.slice(0, 20).map((s) => s.signature), { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
      const hit = txs.findIndex((t) => (t?.meta?.logMessages ?? []).some((l) => /Instruction: Resolve(Oracle|Manual)/.test(l)));
      if (hit >= 0) sig = ok[hit].signature;
    } catch {}
  }
  const out: Resolution = { sig, price: ev.resolvedPrice ?? null, publishTime: null, resolvedTs: ev.resolvedTs || null, path: ev.kind === "manual" ? "manual" : null, pathCode: null };
  if (sig) {
    try {
      const tx = await conn.getTransaction(sig, { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
      const logs = tx?.meta?.logMessages ?? [];
      // the program's own Resolved log, decoded by hand: events resolved before v4 logged it without the trailing
      // `path` byte, which the v4 IDL decoder refuses
      const rd = decodeResolved(logs);
      if (rd) {
        if (rd.price > 0) out.price = rd.price;
        if (rd.sampleTs > 0) out.publishTime = rd.sampleTs;
        if (rd.poolToVault !== null) out.poolToVault = rd.poolToVault;
        out.resolvedTs = rd.ts || out.resolvedTs;
        if (rd.path !== null) {
          out.pathCode = rd.path;
          out.path = PATH_NAMES[rd.path] ?? out.path;
        }
      }
      const p = rd ? null : await eventParser();
      if (p) {
        for (const e of (() => {
          try {
            return [...p.parseLogs(logs)];
          } catch {
            return [];
          }
        })()) {
          if (e.name !== "Resolved" && e.name !== "resolved") continue;
          const d = e.data as Record<string, unknown>;
          const price = n(d.resolved_price ?? d.resolvedPrice) / 1e6;
          const sample = n(d.sample_ts ?? d.sampleTs);
          if (price > 0) out.price = price;
          const ptv = d.pool_to_vault ?? d.poolToVault;
          if (ptv !== undefined) out.poolToVault = n(ptv) / 1e6;
          if (sample > 0) out.publishTime = sample;
          out.resolvedTs = n(d.ts) || out.resolvedTs;
          // program v4: the path the program itself took
          const code = d.path;
          if (code !== undefined && code !== null && Number.isFinite(n(code))) {
            out.pathCode = n(code);
            out.path = PATH_NAMES[n(code)] ?? out.path;
          }
        }
      }
      if (out.pathCode === null || out.pathCode === undefined) {
        if (logs.some((l) => /Instruction: ResolveManual/.test(l))) out.path = "manual";
        else if (logs.some((l) => /Instruction: ResolveOracle/.test(l))) {
          // before v4: resolve_oracle takes event, oracle and vault; the canonical path adds the Pyth update as a
          // fourth account. The instruction is found by its discriminator.
          const pid = programId();
          const msg = tx?.transaction.message;
          if (msg && pid) {
            const keys = msg.getAccountKeys({ accountKeysFromLookups: tx?.meta?.loadedAddresses });
            const rix = msg.compiledInstructions.find((ix) => keys.get(ix.programIdIndex)?.equals(pid) && Buffer.from(ix.data.subarray(0, 8)).equals(RESOLVE_ORACLE_DISC));
            if (rix) out.path = rix.accountKeyIndexes.length >= 4 ? "pyth_update" : "sample";
          }
        }
      }
    } catch {}
  }
  // cache only complete answers; a missing piece is looked up again next time
  done.set(ev.id, out);
}

/**
 * Resolution facts for resolved events. Waits at most `waitMs` for lookups not yet cached; anything slower fills
 * in on a later request (it keeps running in the background).
 */
export async function resolutions(events: EventAccount[], waitMs = 2500): Promise<Map<number, Resolution>> {
  const need = events.filter((e) => e.kind !== "reality" && e.status !== "open");
  const jobs: Promise<void>[] = [];
  for (const e of need) {
    const have = done.get(e.id);
    if (have && have.sig && (e.kind !== "oracle" || have.publishTime !== null)) continue;
    if (have && Date.now() - (tried.get(e.id) ?? 0) < 60_000) continue;
    let j = inflight.get(e.id);
    if (!j) {
      tried.set(e.id, Date.now());
      j = findResolution(e)
        .catch(() => {})
        .finally(() => inflight.delete(e.id));
      inflight.set(e.id, j);
    }
    jobs.push(j);
  }
  if (jobs.length) await Promise.race([Promise.all(jobs), new Promise((r) => setTimeout(r, waitMs))]);
  const out = new Map<number, Resolution>();
  for (const e of need) {
    out.set(e.id, done.get(e.id) ?? { sig: null, price: e.resolvedPrice ?? null, publishTime: null, resolvedTs: e.resolvedTs || null, path: e.kind === "manual" ? "manual" : null });
  }
  return out;
}

// ---------------------------------------------------------------- per-market extras for the Impact API

export interface MarketExtra {
  /** the published model's impact for this market (C_yes − C_no), dollars and percent of spot */
  modelImpactUsd: number | null;
  modelImpactPct: number | null;
  /** trades in this market in the last 24 hours, both worlds, from the indexer's activity (newest 200 rows) */
  trades24h: number | null;
  /** true when the indexer's newest 200 rows did not reach back 24 hours, so trades24h is a lower bound */
  trades24hAtLeast: boolean;
}

const extraCache = new Map<number, { at: number; v: MarketExtra[] }>();

async function eventExtras(id: number, nMarkets: number): Promise<MarketExtra[]> {
  const hit = extraCache.get(id);
  if (hit && Date.now() - hit.at < 30_000) return hit.v;
  const now = Math.floor(Date.now() / 1000);
  const [model, act] = await Promise.all([
    indexer<{ model?: { outputs?: { markets?: { m: number; impactUsd?: number; impactPct?: number }[] } } | null }>("model", { event: String(id) }),
    indexer<{ rows?: { kind: string; t: number; marketIdx: number | null }[] }>("activity", { event: String(id), limit: "200" }),
  ]);
  const ms = model?.model?.outputs?.markets ?? [];
  const rows = act?.rows ?? null;
  const capped = !!rows && rows.length >= 200 && Math.min(...rows.map((r) => r.t)) > now - 86400;
  const v: MarketExtra[] = Array.from({ length: nMarkets }, (_, i) => {
    const mm = ms.find((x) => x.m === i);
    return {
      modelImpactUsd: mm && Number.isFinite(mm.impactUsd) ? (mm.impactUsd as number) : null,
      modelImpactPct: mm && Number.isFinite(mm.impactPct) ? (mm.impactPct as number) : null,
      trades24h: rows ? rows.filter((r) => r.kind === "trade" && r.marketIdx === i && r.t >= now - 86400).length : null,
      trades24hAtLeast: capped,
    };
  });
  if (model || rows) extraCache.set(id, { at: Date.now(), v });
  return v;
}

/** Model impact and 24 h trade counts per market, for open events. Waits at most `waitMs`. */
export async function marketExtras(events: EventAccount[], waitMs = 2500): Promise<Map<number, MarketExtra[]>> {
  const out = new Map<number, MarketExtra[]>();
  const open = events.filter((e) => e.kind !== "reality" && e.status === "open");
  await Promise.race([
    Promise.all(open.map((e) => eventExtras(e.id, e.markets.length).then((v) => out.set(e.id, v)).catch(() => {}))),
    new Promise((r) => setTimeout(r, waitMs)),
  ]);
  return out;
}
