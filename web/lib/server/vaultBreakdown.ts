/**
 * Server side of the vault breakdown (lib/vaultBreakdown.ts): reads each landed event's own program events
 * (EventCreated for the allocation and pool seed, Resolved for what the pool handed back, VaultLanded for what
 * the vault got back, Liquidated for penalties) from its transactions, plus the keeper's sweeps for the house
 * market makers' result. Landed events never change, so each finished row is cached for the life of the instance.
 */
import { PublicKey } from "@solana/web3.js";
import { connection } from "./env";
import { eventParser, resolutions } from "./apiExtras";
import { serverSnapshot } from "./data";
import { firestoreIndexer, firestoreIndexerOn, FIRESTORE_DOCS, firestoreToken } from "@/lib/data/indexerFirestore";
import type { EventAccount } from "@/lib/data/types";
import type { Snapshot } from "@/lib/data/source";
import { eventType, totalsByType, totalsOf, type VaultBreakdown, type VaultEventRow } from "@/lib/vaultBreakdown";

interface Pieces {
  createSig: string | null;
  alloc: number | null;
  poolSeed: [number, number] | null;
  createdTs: number | null;
  landVaultSig: string | null;
  returned: number | null;
  vaultPnl: number | null;
  landedTs: number | null;
  penalties: number;
  poolToVault: number | null;
}

const cache = new Map<number, Pieces>();
let loaded = false;
let saved = 0;

// Finished rows are also kept in Firestore (iff_meta/vault_pieces), so a fresh server instance starts complete.
const PIECES_DOC = () => `${FIRESTORE_DOCS.root}/iff_meta/vault_pieces`;

async function loadPieces(): Promise<void> {
  if (loaded || !firestoreIndexerOn()) return;
  loaded = true;
  try {
    const r = await fetch(`${FIRESTORE_DOCS.api}/${PIECES_DOC()}`, {
      headers: { authorization: `Bearer ${await firestoreToken()}`, "x-goog-user-project": FIRESTORE_DOCS.project },
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    if (!r.ok) return;
    const j = (await r.json()) as { fields?: { json?: { stringValue?: string } } };
    const m = JSON.parse(j.fields?.json?.stringValue ?? "{}") as Record<string, Pieces>;
    for (const [k, v] of Object.entries(m)) if (!cache.has(Number(k))) cache.set(Number(k), v);
  } catch {}
}

async function savePieces(): Promise<void> {
  if (!firestoreIndexerOn()) return;
  const done = Object.fromEntries([...cache.entries()].filter(([, v]) => complete(v)));
  const n = Object.keys(done).length;
  if (n <= saved) return;
  saved = n;
  try {
    await fetch(`${FIRESTORE_DOCS.api}/${PIECES_DOC()}?updateMask.fieldPaths=json`, {
      method: "PATCH",
      headers: { authorization: `Bearer ${await firestoreToken()}`, "content-type": "application/json", "x-goog-user-project": FIRESTORE_DOCS.project },
      body: JSON.stringify({ fields: { json: { stringValue: JSON.stringify(done) } } }),
      signal: AbortSignal.timeout(5000),
    });
  } catch {}
}
const tried = new Map<number, number>();
const inflight = new Map<number, Promise<void>>();

const num = (v: unknown) => (v === null || v === undefined ? 0 : typeof v === "number" ? v : Number(String(v)));
const r6 = (v: unknown) => num(v) / 1e6;

type Act = { kind: string; sig: string; world: number | null; fee: number; size: number; t: number };

async function activity(id: number): Promise<Act[]> {
  if (!firestoreIndexerOn()) return [];
  try {
    const j = (await firestoreIndexer("activity", new URLSearchParams({ event: String(id), limit: "200" }))) as { rows?: Act[] };
    return j.rows ?? [];
  } catch {
    return [];
  }
}

/** Program events of one transaction, names in PascalCase, data keys as the IDL has them. */
async function eventsOf(sig: string): Promise<{ name: string; data: Record<string, unknown>; logs: string[] }[]> {
  const conn = connection();
  const tx = await conn.getTransaction(sig, { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
  const logs = tx?.meta?.logMessages ?? [];
  const p = await eventParser();
  const out: { name: string; data: Record<string, unknown>; logs: string[] }[] = [];
  if (!p) return out;
  try {
    for (const e of p.parseLogs(logs)) out.push({ name: e.name.charAt(0).toUpperCase() + e.name.slice(1), data: e.data as Record<string, unknown>, logs });
  } catch {}
  return out;
}

const pick = (d: Record<string, unknown>, ...k: string[]) => {
  for (const x of k) if (d[x] !== undefined) return d[x];
  return undefined;
};

async function lookup(ev: EventAccount, winner: 0 | 1): Promise<void> {
  const conn = connection();
  const prev = cache.get(ev.id);
  const out: Pieces = prev ?? { createSig: null, alloc: null, poolSeed: null, createdTs: null, landVaultSig: null, returned: null, vaultPnl: null, landedTs: null, penalties: 0, poolToVault: null };
  const rows = await activity(ev.id);
  out.penalties = rows.filter((r) => r.kind === "liquidate" && r.world === winner).reduce((s, r) => s + (r.fee || 0), 0);

  // EventCreated: the indexer's create row, else the event account's oldest signature
  if (out.alloc === null) {
    let sig = rows.find((r) => r.kind === "create")?.sig ?? null;
    if (!sig && ev.address) {
      try {
        let before: string | undefined;
        for (let i = 0; i < 6 && !sig; i++) {
          const page = await conn.getSignaturesForAddress(new PublicKey(ev.address), { limit: 1000, before });
          if (!page.length) break;
          if (page.length < 1000) sig = page[page.length - 1].signature;
          before = page[page.length - 1].signature;
        }
      } catch {}
    }
    if (sig) {
      for (const e of await eventsOf(sig).catch(() => [])) {
        if (e.name !== "EventCreated") continue;
        out.createSig = sig;
        out.alloc = r6(pick(e.data, "alloc"));
        out.poolSeed = [r6(pick(e.data, "pool_x", "poolX")), r6(pick(e.data, "pool_y", "poolY"))];
        out.createdTs = num(pick(e.data, "ts")) || null;
      }
    }
  }

  // VaultLanded: the event account's newest transactions after resolution
  if (out.vaultPnl === null && ev.address) {
    try {
      const sigs = await conn.getSignaturesForAddress(new PublicKey(ev.address), { limit: 100 });
      const after = sigs.filter((s) => !s.err && (!ev.resolvedTs || !s.blockTime || s.blockTime >= ev.resolvedTs));
      const txs = await conn.getTransactions(after.slice(0, 40).map((s) => s.signature), { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
      const i = txs.findIndex((t) => (t?.meta?.logMessages ?? []).some((l) => /Instruction: LandVault/.test(l)));
      if (i >= 0) {
        const sig = after[i].signature;
        for (const e of await eventsOf(sig)) {
          if (e.name !== "VaultLanded") continue;
          out.landVaultSig = sig;
          out.returned = r6(pick(e.data, "vault_credit", "vaultCredit"));
          out.vaultPnl = r6(pick(e.data, "vault_pnl", "vaultPnl"));
          out.landedTs = num(pick(e.data, "ts")) || after[i].blockTime || null;
        }
      }
    } catch {}
  }

  if (out.poolToVault === null) {
    const res = (await resolutions([ev], 8000)).get(ev.id);
    if (res?.poolToVault !== undefined && res.poolToVault !== null) out.poolToVault = res.poolToVault;
  }
  cache.set(ev.id, out);
}

const complete = (p: Pieces | undefined) => !!p && p.alloc !== null && p.vaultPnl !== null && p.poolToVault !== null;

// ---------------------------------------------------------------- keeper sweeps (house market makers per event)

let sweepCache: { at: number; v: Map<number, number> | null } | null = null;

/** The house bots' result per event from the keeper's `iff_sweeps` documents, when the keeper writes them. */
async function sweeps(): Promise<Map<number, number> | null> {
  if (sweepCache && Date.now() - sweepCache.at < 60_000) return sweepCache.v;
  let v: Map<number, number> | null = null;
  if (firestoreIndexerOn()) {
    try {
      const r = await fetch(`${FIRESTORE_DOCS.api}/${FIRESTORE_DOCS.root}/iff_sweeps?pageSize=300`, {
        headers: { authorization: `Bearer ${await firestoreToken()}`, "x-goog-user-project": FIRESTORE_DOCS.project },
        cache: "no-store",
        signal: AbortSignal.timeout(6000),
      });
      if (r.ok) {
        const j = (await r.json()) as { documents?: { name: string; fields?: Record<string, { stringValue?: string; integerValue?: string; doubleValue?: number }> }[] };
        const m = new Map<number, number>();
        const take = (o: Record<string, unknown>) => {
          const id = Number(o.eventId ?? o.event_id ?? o.event);
          const val = o.housePnl ?? o.house_pnl ?? o.botsPnl ?? o.bots_pnl ?? o.houseBotsPnl ?? o.botPnl ?? o.pnl ?? o.result;
          if (Number.isInteger(id) && val !== undefined && Number.isFinite(Number(val))) m.set(id, (m.get(id) ?? 0) + Number(val));
        };
        for (const d of j.documents ?? []) {
          const f = d.fields ?? {};
          const js = f.json?.stringValue;
          if (js) {
            const o = JSON.parse(js) as Record<string, unknown> & { rows?: Record<string, unknown>[] };
            if (Array.isArray(o.rows)) o.rows.forEach(take);
            else take(o);
          } else {
            const o: Record<string, unknown> = {};
            for (const [k, x] of Object.entries(f)) o[k] = x.stringValue ?? (x.integerValue !== undefined ? Number(x.integerValue) : x.doubleValue);
            if (o.eventId === undefined) o.eventId = d.name.split("/").pop()?.split("_")[0];
            take(o);
          }
        }
        v = m.size ? m : null;
      }
    } catch {}
  }
  sweepCache = { at: Date.now(), v };
  return v;
}

// ---------------------------------------------------------------- the breakdown

function row(ev: EventAccount, snap: Snapshot, p: Pieces | undefined, bots: Map<number, number> | null): VaultEventRow {
  const w = (ev.outcome ?? 0) as 0 | 1;
  const split = snap.config.feeSplit;
  const tot = split.vault + split.protocol + split.creator || 100;
  const vaultFees = (ev.stats.feesTotal[w] * split.vault) / tot;
  const poolResult = p?.poolToVault != null && p.poolSeed ? p.poolToVault - p.poolSeed[w] : null;
  const vaultResult = p?.vaultPnl ?? null;
  const pen = p?.penalties ?? 0;
  const traders = vaultResult !== null && poolResult !== null ? vaultResult - vaultFees - poolResult - pen : null;
  const life = ev.resolveTs - (p?.createdTs ?? ev.pool?.t0 ?? ev.resolveTs - 3600);
  const housebots = bots?.get(ev.id) ?? null;
  const alloc = p?.alloc ?? null;
  return {
    eventId: ev.id,
    question: ev.question,
    type: eventType(ev.kind, life),
    outcome: w === 0 ? "yes" : "no",
    allocated: alloc,
    returned: p?.returned ?? null,
    vaultResult,
    vaultFees,
    poolResult,
    liquidationPenalties: pen,
    branchResult: traders,
    houseBotsResult: housebots,
    houseNet: vaultResult !== null && housebots !== null ? vaultResult + housebots : null,
    feesPerDollar: alloc ? vaultFees / alloc : null,
    branchVolume: ev.markets.reduce((s, m) => s + m.worlds[0].volumeUsd + m.worlds[1].volumeUsd, 0),
    poolVolume: ev.pool?.volume ?? ev.stats.poolVolume ?? 0,
    landVaultSig: p?.landVaultSig ?? null,
    createSig: p?.createSig ?? null,
    resolveTs: ev.resolveTs,
    landedTs: p?.landedTs ?? null,
  };
}

/** Every landed event's breakdown. Waits at most `waitMs` for lookups not yet cached; the rest fill in later. */
export async function vaultBreakdown(waitMs = 4000): Promise<VaultBreakdown> {
  const [snap] = await Promise.all([serverSnapshot(), loadPieces()]);
  const landed = snap.events.filter((e) => e.kind !== "reality" && e.status === "landed");
  const jobs: Promise<void>[] = [];
  for (const e of landed) {
    if (complete(cache.get(e.id))) continue;
    if (cache.has(e.id) && Date.now() - (tried.get(e.id) ?? 0) < 60_000) continue;
    let j = inflight.get(e.id);
    if (!j) {
      tried.set(e.id, Date.now());
      j = lookup(e, (e.outcome ?? 0) as 0 | 1)
        .catch(() => {})
        .finally(() => inflight.delete(e.id));
      inflight.set(e.id, j);
    }
    jobs.push(j);
  }
  const bots = sweeps();
  if (jobs.length) await Promise.race([Promise.all(jobs), new Promise((r) => setTimeout(r, waitMs))]);
  const sw = await bots;
  void savePieces();
  const rows = landed.map((e) => row(e, snap, cache.get(e.id), sw)).sort((a, b) => (b.landedTs ?? b.resolveTs) - (a.landedTs ?? a.resolveTs));
  return {
    generated_at: snap.now,
    rows,
    byType: totalsByType(rows),
    totals: totalsOf(rows),
    complete: landed.every((e) => complete(cache.get(e.id))),
    sweepsSource: sw ? "iff_sweeps" : null,
  };
}
