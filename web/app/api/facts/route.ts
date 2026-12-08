/**
 * Measured facts about this deployment, for the "Why Solana" section and the trust notes in the docs:
 * - slot time from the cluster's own performance samples;
 * - fee and compute of the program's most recent transactions, by instruction (read from their logs);
 * - the program's upgrade authority, read from its ProgramData account;
 * - the rent a trader's account in one event costs (getMinimumBalanceForRentExemption on the account's real size);
 * - the fee of a relayed user trade (two signatures: the relayer pays, the owner signs), apart from the bots' one-signer trades;
 * - the last landing measured, with its time, so a quiet window between landings never shows a blank.
 * Nothing here is typed in by hand. Cached for five minutes per server instance.
 */
import { PublicKey } from "@solana/web3.js";
import { BorshAccountsCoder, type Idl } from "@coral-xyz/anchor";
import { connection, json, programId, clientIp } from "@/lib/server/env";
import { allow } from "@/lib/server/rateLimit";
import { loadIdl } from "@/lib/server/idl";
import { FIRESTORE_DOCS, firestoreIndexer, firestoreIndexerOn, firestoreToken } from "@/lib/data/indexerFirestore";

export const dynamic = "force-dynamic";

const LOADER = new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111");
const TTL = 5 * 60_000;
const SAMPLE = 60;

interface Facts {
  generated_at: number;
  slot_time_s: number | null;
  tps: number | null;
  sampled_txs: number;
  window_s: number | null;
  by_kind: Record<string, { n: number; fee_lamports: number; cu: number }>;
  fee_lamports_median: number | null;
  cu_median: number | null;
  upgrade_authority: string | null;
  program: string | null;
  /** fee and compute of transactions with two signatures (relayer + owner), by main instruction */
  by_kind_relayed: Record<string, { n: number; fee_lamports: number; cu: number }>;
  /** median fee of relayed user trades, and how many were measured */
  relayed_trade: { n: number; fee_lamports: number; signatures: number } | null;
  /** a trader's account in one event: its size in bytes and the rent-exempt minimum, refunded when it is closed */
  world_account: { bytes: number; rent_lamports: number } | null;
  /** the last landing this deployment measured, kept between landing bursts */
  land_last: { fee_lamports: number; cu: number; n: number; ts: number } | null;
}

let cache: { at: number; v: Facts } | null = null;
let landMemo: Facts["land_last"] = null;

const LAND_DOC = () => `${FIRESTORE_DOCS.root}/iff_meta/facts_land`;

async function saveLandLast(v: NonNullable<Facts["land_last"]>): Promise<void> {
  if (!firestoreIndexerOn()) return;
  try {
    await fetch(`${FIRESTORE_DOCS.api}/${LAND_DOC()}?updateMask.fieldPaths=json`, {
      method: "PATCH",
      headers: { authorization: `Bearer ${await firestoreToken()}`, "content-type": "application/json", "x-goog-user-project": FIRESTORE_DOCS.project },
      body: JSON.stringify({ fields: { json: { stringValue: JSON.stringify(v) } } }),
      signal: AbortSignal.timeout(5000),
    });
  } catch {}
}

async function readLandLast(): Promise<Facts["land_last"]> {
  if (!firestoreIndexerOn()) return null;
  try {
    const r = await fetch(`${FIRESTORE_DOCS.api}/${LAND_DOC()}`, {
      headers: { authorization: `Bearer ${await firestoreToken()}`, "x-goog-user-project": FIRESTORE_DOCS.project },
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    if (!r.ok) return null;
    const j = (await r.json()) as { fields?: { json?: { stringValue?: string } } };
    const s = j.fields?.json?.stringValue;
    return s ? (JSON.parse(s) as Facts["land_last"]) : null;
  } catch {
    return null;
  }
}

const median = (a: number[]) => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

const KINDS = ["Trade", "Swap", "Split", "Merge", "Land", "LandVault", "Sample", "ResolveOracle", "ResolveManual", "Liquidate", "OpenAccount", "VaultDeposit", "VaultWithdraw", "CreateEvent"];

async function measure(): Promise<Facts> {
  const conn = connection();
  const pid = programId();
  const out: Facts = {
    generated_at: Math.floor(Date.now() / 1000),
    slot_time_s: null,
    tps: null,
    sampled_txs: 0,
    window_s: null,
    by_kind: {},
    fee_lamports_median: null,
    cu_median: null,
    upgrade_authority: null,
    program: pid?.toBase58() ?? null,
    by_kind_relayed: {},
    relayed_trade: null,
    world_account: null,
    land_last: null,
  };
  const [perf, sigs, progInfo] = await Promise.all([
    conn.getRecentPerformanceSamples(15).catch(() => []),
    pid ? conn.getSignaturesForAddress(pid, { limit: SAMPLE }).catch(() => []) : Promise.resolve([]),
    pid ? conn.getAccountInfo(pid).catch(() => null) : Promise.resolve(null),
  ]);
  const slots = perf.reduce((s, p) => s + p.numSlots, 0);
  const secs = perf.reduce((s, p) => s + p.samplePeriodSecs, 0);
  const txs = perf.reduce((s, p) => s + p.numTransactions, 0);
  if (slots > 0) out.slot_time_s = Math.round((secs / slots) * 1000) / 1000;
  if (secs > 0) out.tps = Math.round(txs / secs);

  const ok = sigs.filter((s) => !s.err).slice(0, SAMPLE);
  if (ok.length) {
    const times = ok.map((s) => s.blockTime ?? 0).filter(Boolean);
    if (times.length > 1) out.window_s = Math.max(...times) - Math.min(...times);
    const got = await conn.getTransactions(ok.map((s) => s.signature), { maxSupportedTransactionVersion: 0, commitment: "confirmed" }).catch(() => []);
    const fees: number[] = [];
    const cus: number[] = [];
    const per: Record<string, { fees: number[]; cus: number[] }> = {};
    const perRelayed: Record<string, { fees: number[]; cus: number[] }> = {};
    for (const t of got) {
      if (!t?.meta) continue;
      fees.push(t.meta.fee);
      if (typeof t.meta.computeUnitsConsumed === "number") cus.push(t.meta.computeUnitsConsumed);
      const logs = t.meta.logMessages ?? [];
      const kinds = new Set<string>();
      for (const l of logs) {
        const m = /Program log: Instruction: (\w+)/.exec(l);
        if (m && KINDS.includes(m[1])) kinds.add(m[1]);
      }
      // a transaction is filed under its main instruction (the last program instruction it ran)
      const main = [...kinds].pop();
      if (!main) continue;
      (per[main] ??= { fees: [], cus: [] }).fees.push(t.meta.fee);
      if (typeof t.meta.computeUnitsConsumed === "number") per[main].cus.push(t.meta.computeUnitsConsumed);
      if (t.transaction.signatures.length >= 2) {
        (perRelayed[main] ??= { fees: [], cus: [] }).fees.push(t.meta.fee);
        if (typeof t.meta.computeUnitsConsumed === "number") perRelayed[main].cus.push(t.meta.computeUnitsConsumed);
      }
    }
    out.sampled_txs = fees.length;
    out.fee_lamports_median = median(fees);
    out.cu_median = median(cus);
    for (const [k, v] of Object.entries(per)) out.by_kind[k] = { n: v.fees.length, fee_lamports: median(v.fees) ?? 0, cu: median(v.cus) ?? 0 };
    for (const [k, v] of Object.entries(perRelayed)) out.by_kind_relayed[k] = { n: v.fees.length, fee_lamports: median(v.fees) ?? 0, cu: median(v.cus) ?? 0 };
  }

  // Relayed user trades: from the sample when it holds some, else the newest non-bot trades in the indexer.
  if (out.by_kind_relayed.Trade) {
    out.relayed_trade = { n: out.by_kind_relayed.Trade.n, fee_lamports: out.by_kind_relayed.Trade.fee_lamports, signatures: 2 };
  } else if (firestoreIndexerOn()) {
    try {
      const [act, bots] = (await Promise.all([
        firestoreIndexer("activity", new URLSearchParams({ limit: "200" })),
        firestoreIndexer("bots", new URLSearchParams()),
      ])) as [{ rows?: { kind: string; sig: string; owner: string }[] }, { rows?: { address: string }[] }];
      const botSet = new Set((bots.rows ?? []).map((b) => b.address));
      const sigs3 = [...new Set((act.rows ?? []).filter((r) => r.kind === "trade" && r.owner && !botSet.has(r.owner)).map((r) => r.sig))].slice(0, 8);
      if (sigs3.length) {
        const got = await conn.getTransactions(sigs3, { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
        const two = got.filter((t) => t?.meta && t.transaction.signatures.length >= 2);
        const fees = two.map((t) => t!.meta!.fee);
        if (fees.length) out.relayed_trade = { n: fees.length, fee_lamports: median(fees) ?? 0, signatures: 2 };
      }
    } catch {}
  }

  // Rent for a trader's account in one event, from the account's size in the program's IDL.
  try {
    const idl = await loadIdl();
    if (idl) {
      const bytes = new BorshAccountsCoder(idl as Idl).size("WorldAccount");
      if (bytes > 8) out.world_account = { bytes, rent_lamports: await conn.getMinimumBalanceForRentExemption(bytes) };
    }
  } catch {}

  // Landing runs in bursts every 20 minutes, so recent signatures may hold none: find land transactions in the indexer.
  if (!out.by_kind.Land && firestoreIndexerOn()) {
    try {
      const act = (await firestoreIndexer("activity", new URLSearchParams({ limit: "200" }))) as { rows?: { kind: string; sig: string }[] };
      const sigs2 = [...new Set((act.rows ?? []).filter((r) => r.kind === "land").map((r) => r.sig))].slice(0, 6);
      if (sigs2.length) {
        const got = await conn.getTransactions(sigs2, { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
        const fees = got.filter((t) => t?.meta).map((t) => t!.meta!.fee);
        const cus = got.map((t) => t?.meta?.computeUnitsConsumed).filter((x): x is number => typeof x === "number");
        if (fees.length) out.by_kind.Land = { n: fees.length, fee_lamports: median(fees) ?? 0, cu: median(cus) ?? 0 };
      }
    } catch {}
  }

  // Keep the last good landing figure, so the card has a value (with its time) between landing bursts.
  const land = out.by_kind.Land ?? out.by_kind.LandVault;
  if (land) {
    out.land_last = { fee_lamports: land.fee_lamports, cu: land.cu, n: land.n, ts: out.generated_at };
    landMemo = out.land_last;
    void saveLandLast(out.land_last);
  } else {
    out.land_last = landMemo ?? (await readLandLast());
    if (out.land_last) landMemo = out.land_last;
  }

  if (progInfo && progInfo.owner.equals(LOADER) && progInfo.data.length >= 36) {
    const pd = new PublicKey(progInfo.data.subarray(4, 36));
    const pdInfo = await conn.getAccountInfo(pd, { dataSlice: { offset: 0, length: 45 } }).catch(() => null);
    if (pdInfo && pdInfo.data.length >= 45 && pdInfo.data[12] === 1) out.upgrade_authority = new PublicKey(pdInfo.data.subarray(13, 45)).toBase58();
  }
  return out;
}

export async function GET(req: Request) {
  if (!allow(`facts:${clientIp(req)}`, 20, 0.5)) return json({ error: "Too many requests. Wait a few seconds." }, 429);
  try {
    if (!cache || Date.now() - cache.at > TTL) cache = { at: Date.now(), v: await measure() };
    return json(cache.v, 200, { "cache-control": "public, s-maxage=300, stale-while-revalidate=600" });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "Could not read the chain right now." }, 503, { "cache-control": "no-store" });
  }
}
