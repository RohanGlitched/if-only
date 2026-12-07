/**
 * Live devnet data source (server only). Reads program accounts over SOLANA_RPC_URL and decodes them
 * with the program IDL (loaded at runtime, see lib/server/idl.ts). Errors are plain sentences.
 */
import { PublicKey, type GetProgramAccountsFilter } from "@solana/web3.js";
import { BorshAccountsCoder, type Idl } from "@coral-xyz/anchor";
import bs58 from "bs58";
import { connection, programId as envProgramId } from "@/lib/server/env";
import { loadIdl } from "@/lib/server/idl";
import { decodeConfig, decodeEvent, decodeLp, decodeOracle, decodeVault, decodeWorldAccount } from "./decoders";
import { serverIndexer } from "./serverIndexer";
import type { DataSource, Snapshot } from "./source";
import type { EventAccount, LpPosition, WorldAccount } from "./types";

type AccountKind = "config" | "vault" | "oracle" | "event" | "worldAccount" | "lpPosition";

interface Ctx {
  pid: PublicKey;
  coder: BorshAccountsCoder;
  names: Record<AccountKind, string>;
  disc: Record<AccountKind, Buffer>;
}

let ctxPromise: Promise<Ctx> | null = null;

async function ctx(): Promise<Ctx> {
  if (!ctxPromise) {
    ctxPromise = (async () => {
      const idl = await loadIdl();
      if (!idl) throw new Error("The program IDL is not published yet, so live data cannot be decoded.");
      const pid = envProgramId() ?? new PublicKey((idl as Idl & { address: string }).address);
      const coder = new BorshAccountsCoder(idl);
      const find = (k: AccountKind) => {
        const acc = (idl.accounts ?? []).find((a) => a.name.toLowerCase() === k.toLowerCase());
        if (!acc) throw new Error(`The program IDL has no ${k} account.`);
        return acc;
      };
      const kinds: AccountKind[] = ["config", "vault", "oracle", "event", "worldAccount", "lpPosition"];
      const names = {} as Record<AccountKind, string>;
      const disc = {} as Record<AccountKind, Buffer>;
      for (const k of kinds) {
        const a = find(k);
        names[k] = a.name;
        disc[k] = Buffer.from(a.discriminator);
      }
      return { pid, coder, names, disc };
    })().catch((e) => {
      ctxPromise = null;
      throw e;
    });
  }
  return ctxPromise;
}

const u64le = (v: number) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt(v));
  return b;
};
const pda = (seeds: Buffer[], pid: PublicKey) => PublicKey.findProgramAddressSync(seeds, pid)[0];

async function all(c: Ctx, kind: AccountKind, extra: GetProgramAccountsFilter[] = []) {
  const res = await connection().getProgramAccounts(c.pid, {
    commitment: "confirmed",
    filters: [{ memcmp: { offset: 0, bytes: bs58.encode(c.disc[kind]) } }, ...extra],
  });
  return res.map((r) => ({ address: r.pubkey.toBase58(), data: c.coder.decode(c.names[kind], r.account.data) }));
}

let snapCache: { at: number; snap: Snapshot } | null = null;
let inflight: Promise<Snapshot> | null = null;

async function readSnapshot(): Promise<Snapshot> {
  const c = await ctx();
  const conn = connection();
  const [cfgInfo, vaultInfo, slot] = await Promise.all([
    conn.getAccountInfo(pda([Buffer.from("config")], c.pid), "confirmed"),
    conn.getAccountInfo(pda([Buffer.from("vault")], c.pid), "confirmed"),
    conn.getSlot("confirmed"),
  ]);
  if (!cfgInfo) throw new Error("The program has no config account on this cluster yet.");
  // Known PDAs through getMultipleAccounts: far cheaper than getProgramAccounts on public RPCs.
  const cfgRaw = c.coder.decode(c.names.config, cfgInfo.data) as Record<string, unknown>;
  const nextId = Number(String(cfgRaw.next_event_id ?? cfgRaw.nextEventId ?? "0")) || 0;
  const u64 = (v: number) => {
    const b = Buffer.alloc(8);
    b.writeBigUInt64LE(BigInt(v));
    return b;
  };
  const oracleKeys = [0, 1, 2].map((a) => pda([Buffer.from("oracle"), Buffer.from([a])], c.pid));
  const eventKeys = Array.from({ length: Math.max(1, nextId) }, (_, i) => pda([Buffer.from("event"), u64(i)], c.pid));
  const fetchMany = async (keys: PublicKey[]) => {
    const out: (Awaited<ReturnType<typeof conn.getAccountInfo>>)[] = [];
    for (let i = 0; i < keys.length; i += 100) out.push(...(await conn.getMultipleAccountsInfo(keys.slice(i, i + 100), "confirmed")));
    return out;
  };
  const [oracleInfos, eventInfos] = await Promise.all([fetchMany(oracleKeys), fetchMany(eventKeys)]);
  const oracles = oracleInfos
    .map((info, i) => (info ? { address: oracleKeys[i].toBase58(), data: c.coder.decode(c.names.oracle, info.data) } : null))
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    .filter((x): x is { address: string; data: any } => !!x);
  const evs: EventAccount[] = eventInfos
    .map((info, i) => (info ? decodeEvent(eventKeys[i].toBase58(), c.coder.decode(c.names.event, info.data)) : null))
    .filter((e): e is EventAccount => !!e)
    .sort((a, b) => a.id - b.id);
  return {
    mode: "chain",
    now: Math.floor(Date.now() / 1000),
    slot,
    programId: c.pid.toBase58(),
    config: decodeConfig(c.coder.decode(c.names.config, cfgInfo.data)),
    oracles: oracles.map((o) => decodeOracle(o.address, o.data)).sort((a, b) => a.assetId - b.assetId),
    vault: vaultInfo
      ? decodeVault(c.coder.decode(c.names.vault, vaultInfo.data))
      : { totalShares: 0, freeUsdc: 0, allocated: 0, feesEarnedYes: 0, feesEarnedNo: 0, pnlRealized: 0 },
    events: evs,
  };
}

/** Snapshot with a 1.5 s shared cache and request coalescing, so many browsers cost one RPC round. */
export async function chainSnapshot(): Promise<Snapshot> {
  if (snapCache && Date.now() - snapCache.at < 2000) return { ...snapCache.snap, now: Math.floor(Date.now() / 1000) };
  if (!inflight) {
    inflight = readSnapshot()
      .then((s) => {
        snapCache = { at: Date.now(), snap: s };
        return s;
      })
      .catch((e) => {
        // An RPC hiccup serves the last good snapshot (up to 5 minutes old) instead of an error page.
        if (snapCache && Date.now() - snapCache.at < 300_000) return { ...snapCache.snap, now: Math.floor(Date.now() / 1000) };
        throw e;
      })
      .finally(() => {
        inflight = null;
      });
  }
  // Stale-while-revalidate: a slow RPC round never blocks a page that already has recent data.
  if (snapCache && Date.now() - snapCache.at < 60_000) {
    inflight.catch(() => {});
    return { ...snapCache.snap, now: Math.floor(Date.now() / 1000) };
  }
  return inflight;
}

async function accountsOf(owner: string): Promise<WorldAccount[]> {
  const c = await ctx();
  const ownerKey = new PublicKey(owner);
  // WorldAccount layout: 8 discriminator + bump u8 + version u8 + owner (offset 10), as in the SDK
  const rows = await all(c, "worldAccount", [{ memcmp: { offset: 10, bytes: ownerKey.toBase58() } }]);
  const snap = await chainSnapshot().catch(() => null);
  return rows.map((r) => {
    const evId = Number((r.data as { eventId?: { toString(): string } }).eventId?.toString() ?? 0);
    const n = snap?.events.find((e) => e.id === evId)?.markets.length ?? 3;
    return decodeWorldAccount(r.address, r.data, n);
  });
}

/** Practice USDC balance (any token program) of the configured mint. */
export async function usdcBalance(owner: string, mint: string): Promise<number> {
  try {
    const res = await connection().getParsedTokenAccountsByOwner(new PublicKey(owner), { mint: new PublicKey(mint) }, "confirmed");
    return res.value.reduce((s, a) => s + Number(a.account.data.parsed?.info?.tokenAmount?.uiAmount ?? 0), 0);
  } catch {
    return 0;
  }
}

export const chainSource: DataSource = {
  mode: "chain",
  snapshot: chainSnapshot,
  async account(eventId: number, owner: string) {
    const c = await ctx();
    const addr = pda([Buffer.from("acct"), u64le(eventId), new PublicKey(owner).toBuffer()], c.pid);
    const info = await connection().getAccountInfo(addr, "confirmed");
    if (!info) return null;
    const snap = await chainSnapshot().catch(() => null);
    const n = snap?.events.find((e) => e.id === eventId)?.markets.length ?? 3;
    return decodeWorldAccount(addr.toBase58(), c.coder.decode(c.names.worldAccount, info.data), n);
  },
  accounts: accountsOf,
  async lp(owner: string): Promise<LpPosition | null> {
    const c = await ctx();
    const addr = pda([Buffer.from("lp"), new PublicKey(owner).toBuffer()], c.pid);
    const info = await connection().getAccountInfo(addr, "confirmed");
    if (!info) return null;
    return decodeLp(c.coder.decode(c.names.lpPosition, info.data));
  },
  indexer: serverIndexer,
};

/**
 * True when the IDL loads and every account type round-trips through the coder and our decoders
 * (decodes a zeroed account of each type). Used by /api/health.
 */
export async function chainReady(): Promise<{ ok: boolean; reason?: string; program?: string }> {
  try {
    const c = await ctx();
    const failures: string[] = [];
    const run: [AccountKind, (d: never) => unknown][] = [
      ["config", (d) => decodeConfig(d)],
      ["vault", (d) => decodeVault(d)],
      ["oracle", (d) => decodeOracle("", d)],
      ["event", (d) => decodeEvent("", d)],
      ["worldAccount", (d) => decodeWorldAccount("", d)],
      ["lpPosition", (d) => decodeLp(d)],
    ];
    for (const [k, fn] of run) {
      try {
        const buf = Buffer.alloc(c.coder.size(c.names[k]) + 64);
        c.disc[k].copy(buf, 0);
        fn(c.coder.decode(c.names[k], buf) as never);
      } catch (e) {
        failures.push(`${k}: ${e instanceof Error ? e.message : "decode failed"}`);
      }
    }
    return failures.length ? { ok: false, reason: failures.join("; "), program: c.pid.toBase58() } : { ok: true, program: c.pid.toBase58() };
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : "Unknown error" };
  }
}
