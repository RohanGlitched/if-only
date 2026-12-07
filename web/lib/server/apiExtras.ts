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
  /** "pyth_update" when the canonical Pyth update was passed, "sample" for the stored-sample fallback, "manual" by hand */
  path: "pyth_update" | "sample" | "manual" | null;
}

const done = new Map<number, Resolution>();
/** last lookup time per event, so an incomplete answer is retried at most once a minute */
const tried = new Map<number, number>();
const inflight = new Map<number, Promise<void>>();
let parser: EventParser | null = null;

async function eventParser(): Promise<EventParser | null> {
  if (parser) return parser;
  const idl = await loadIdl();
  const pid = programId();
  if (!idl || !pid) return null;
  parser = new EventParser(pid, new BorshCoder(idl as Idl));
  return parser;
}

const n = (v: unknown) => (v === null || v === undefined ? 0 : typeof v === "number" ? v : Number(String(v)));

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
  const out: Resolution = { sig, price: ev.resolvedPrice ?? null, publishTime: null, resolvedTs: ev.resolvedTs || null, path: ev.kind === "manual" ? "manual" : null };
  if (sig) {
    try {
      const tx = await conn.getTransaction(sig, { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
      const logs = tx?.meta?.logMessages ?? [];
      const p = await eventParser();
      if (p) {
        for (const e of p.parseLogs(logs)) {
          if (e.name !== "Resolved" && e.name !== "resolved") continue;
          const d = e.data as Record<string, unknown>;
          const price = n(d.resolved_price ?? d.resolvedPrice) / 1e6;
          const sample = n(d.sample_ts ?? d.sampleTs);
          if (price > 0) out.price = price;
          if (sample > 0) out.publishTime = sample;
          out.resolvedTs = n(d.ts) || out.resolvedTs;
        }
      }
      if (logs.some((l) => /Instruction: ResolveManual/.test(l))) out.path = "manual";
      else if (logs.some((l) => /Instruction: ResolveOracle/.test(l))) {
        // resolve_oracle takes event, oracle and vault; the canonical path adds the Pyth PriceUpdateV2 as a fourth account
        const pid = programId();
        const msg = tx?.transaction.message;
        if (msg && pid) {
          const keys = msg.getAccountKeys({ accountKeysFromLookups: tx?.meta?.loadedAddresses });
          // the resolve instruction is the one with 3 or 4 accounts that touches the event
          const evIdx = keys.staticAccountKeys.findIndex((k) => k.toBase58() === ev.address);
          const rix = msg.compiledInstructions.find((ix) => keys.get(ix.programIdIndex)?.equals(pid) && ix.accountKeyIndexes[0] === evIdx && ix.accountKeyIndexes.length <= 4);
          if (rix) out.path = rix.accountKeyIndexes.length >= 4 ? "pyth_update" : "sample";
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
