/**
 * Measured facts about this deployment, for the "Why Solana" section and the trust notes in the docs:
 * - slot time from the cluster's own performance samples;
 * - fee and compute of the program's most recent transactions, by instruction (read from their logs);
 * - the program's upgrade authority, read from its ProgramData account.
 * Nothing here is typed in by hand. Cached for five minutes per server instance.
 */
import { PublicKey } from "@solana/web3.js";
import { connection, json, programId, clientIp } from "@/lib/server/env";
import { allow } from "@/lib/server/rateLimit";
import { firestoreIndexer, firestoreIndexerOn } from "@/lib/data/indexerFirestore";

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
}

let cache: { at: number; v: Facts } | null = null;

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
    }
    out.sampled_txs = fees.length;
    out.fee_lamports_median = median(fees);
    out.cu_median = median(cus);
    for (const [k, v] of Object.entries(per)) out.by_kind[k] = { n: v.fees.length, fee_lamports: median(v.fees) ?? 0, cu: median(v.cus) ?? 0 };
  }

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
    return json({ error: e instanceof Error ? e.message : "Could not read devnet right now." }, 503, { "cache-control": "no-store" });
  }
}
