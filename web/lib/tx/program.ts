"use client";

/**
 * Minimal browser-side port of the program SDK (iff/sdk): PDAs, an Anchor Program built from the bundled IDL,
 * and cached reads of config, events and oracles. Kept inside web/ so the app builds standalone.
 */
import { AnchorProvider, Program, type Idl } from "@coral-xyz/anchor";
import { Connection, Keypair, PublicKey, type AccountMeta } from "@solana/web3.js";
import idl from "@/lib/idl/if_only.json";
import { PROGRAM_ID, PYTH_DEVNET } from "./programInfo";

/** u64 little-endian without Buffer.writeBigUInt64LE (missing from the browser Buffer polyfill). */
const u64le = (v: number | bigint) => {
  const out = new Uint8Array(8);
  new DataView(out.buffer).setBigUint64(0, BigInt(v), true);
  return Buffer.from(out);
};
const pda = (seeds: (Buffer | Uint8Array)[]) => PublicKey.findProgramAddressSync(seeds, PROGRAM_ID)[0];

export const configPda = () => pda([Buffer.from("config")]);
export const vaultPda = () => pda([Buffer.from("vault")]);
export const oraclePda = (assetId: number) => pda([Buffer.from("oracle"), Buffer.from([assetId])]);
export const eventPda = (eventId: number) => pda([Buffer.from("event"), u64le(eventId)]);
export const escrowPda = (eventId: number) => pda([Buffer.from("escrow"), u64le(eventId)]);
export const accountPda = (eventId: number, owner: PublicKey) => pda([Buffer.from("acct"), u64le(eventId), owner.toBuffer()]);

/** Read-only wallet: this client only fetches accounts and builds instructions. */
class ReadonlyWallet {
  publicKey = Keypair.generate().publicKey;
  async signTransaction<T>(): Promise<T> {
    throw new Error("read-only wallet");
  }
  async signAllTransactions<T>(): Promise<T[]> {
    throw new Error("read-only wallet");
  }
}

let conn: Connection | null = null;
let prog: Program | null = null;

export function rpcConnection(): Connection {
  if (!conn) {
    const origin = typeof window !== "undefined" ? window.location.origin : "http://localhost:3000";
    conn = new Connection(`${origin}/api/rpc/devnet`, { commitment: "confirmed" });
  }
  return conn;
}

export function program(): Program {
  if (!prog) {
    const provider = new AnchorProvider(rpcConnection(), new ReadonlyWallet() as never, { commitment: "confirmed" });
    prog = new Program({ ...(idl as Idl), address: PROGRAM_ID.toBase58() } as Idl, provider);
  }
  return prog;
}

// Anchor's typed namespaces are generic over the IDL type; we use the untyped surface.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyAccounts = any;
export const accounts = (): AnyAccounts => program().account;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const methods = (): any => program().methods;

export interface ChainConfig {
  usdcMint: PublicKey;
  tokenProgram: PublicKey;
  vaultUsdc: PublicKey;
  admin: PublicKey;
}

let cfgCache: Promise<ChainConfig> | null = null;

export function chainConfig(): Promise<ChainConfig> {
  if (!cfgCache) {
    cfgCache = (async () => {
      const c = await accounts().config.fetchNullable(configPda());
      if (!c) throw new Error("The If Only program is not set up on devnet yet. Try again later.");
      return { usdcMint: c.usdcMint, tokenProgram: c.tokenProgram, vaultUsdc: c.vaultUsdc, admin: c.admin };
    })().catch((e) => {
      cfgCache = null;
      throw e;
    });
  }
  return cfgCache;
}

export interface ChainEventLite {
  id: number;
  status: number;
  outcome: number;
  nMarkets: number;
  assetIds: number[];
  /** v3: creator-funded events land with their own price accounts (positions are cash-settled). */
  creatorFunded: boolean;
  /** Per market: skew scale and the skew of each world (asset 6dp), for fill quotes. */
  markets: { skewScale: bigint; skew: [bigint, bigint] }[];
}

/** Fresh read of the event (status and markets change, so this is not cached). */
export async function fetchEventLite(eventId: number): Promise<ChainEventLite> {
  const e = await accounts().event.fetchNullable(eventPda(eventId));
  if (!e) throw new Error("This event does not exist on devnet.");
  const n = Number(e.nMarkets);
  const mk = (e.markets as { assetId: number; skewScale: { toString(): string }; worlds: { skew: { toString(): string } }[] }[]).slice(0, n);
  return {
    id: eventId,
    status: Number(e.status),
    outcome: Number(e.outcome),
    nMarkets: n,
    assetIds: mk.map((m) => Number(m.assetId)),
    creatorFunded: !!e.creatorFunded,
    markets: mk.map((m) => ({ skewScale: BigInt(m.skewScale.toString()), skew: [BigInt(m.worlds[0].skew.toString()), BigInt(m.worlds[1].skew.toString())] })),
  };
}

/** Reads a PriceUpdateV2 account: price (6dp) and publish time, or null. Layout as in the program's oracle.rs. */
function readPyth(data: Uint8Array): { price: bigint; ts: number } | null {
  // DataView, not Buffer.readBigInt64LE (missing from the browser Buffer polyfill)
  if (data.length < 8 + 32 + 1 + 32 + 28) return null;
  const v = data[40];
  const o = v === 1 ? 41 : v === 0 ? 42 : -1;
  if (o < 0) return null;
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const raw = dv.getBigInt64(o + 32, true);
  const expo = dv.getInt32(o + 48, true);
  const ts = Number(dv.getBigInt64(o + 52, true));
  if (raw <= BigInt(0)) return null;
  const shift = expo + 6;
  // no BigInt "**": a down-levelled build could turn it into Math.pow
  let scale = BigInt(1);
  for (let i = 0; i < Math.abs(shift); i++) scale *= BigInt(10);
  const price = shift >= 0 ? raw * scale : raw / scale;
  return { price, ts };
}

/** The price the program will use for an asset (6dp): the newer of the Oracle cache and its Pyth account. */
export async function oraclePrice(assetId: number): Promise<bigint> {
  const o = await accounts().oracle.fetchNullable(oraclePda(assetId));
  if (!o) throw new Error("This market has no price oracle.");
  let price = BigInt(o.price.toString());
  let ts = Number(o.publishTs.toString());
  const info = await rpcConnection().getAccountInfo(await pythFor(assetId), "confirmed").catch(() => null);
  const p = info ? readPyth(info.data) : null;
  if (p && p.ts >= ts) {
    price = p.price;
    ts = p.ts;
  }
  if (price <= BigInt(0)) throw new Error("The oracle has no price yet. Try again in a few seconds.");
  return price;
}

const pythCache = new Map<number, PublicKey>();

async function pythFor(assetId: number): Promise<PublicKey> {
  const hit = pythCache.get(assetId);
  if (hit) return hit;
  try {
    const o = await accounts().oracle.fetchNullable(oraclePda(assetId));
    if (o?.pythAccount) {
      pythCache.set(assetId, o.pythAccount as PublicKey);
      return o.pythAccount as PublicKey;
    }
  } catch {}
  const fb = PYTH_DEVNET[assetId];
  if (!fb) throw new Error("This market has no price oracle.");
  return fb;
}

/** Remaining accounts the program reads prices from: [oracle, pyth] per event market, in order. Writable lets the program cache the price. */
export async function priceAccounts(ev: ChainEventLite, writable = true): Promise<AccountMeta[]> {
  const metas: AccountMeta[] = [];
  for (const a of ev.assetIds) {
    metas.push({ pubkey: oraclePda(a), isSigner: false, isWritable: writable });
    metas.push({ pubkey: await pythFor(a), isSigner: false, isWritable: false });
  }
  return metas;
}

export async function accountExists(pk: PublicKey): Promise<boolean> {
  const info = await rpcConnection().getAccountInfo(pk, "confirmed");
  return !!info;
}
