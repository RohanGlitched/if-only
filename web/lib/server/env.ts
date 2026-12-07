/** Server-only environment access. Never import from client components. */
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import bs58 from "bs58";

export const RPC_URL = process.env.SOLANA_RPC_URL || "https://api.devnet.solana.com";

let conn: Connection | null = null;
export function connection(): Connection {
  if (!conn) conn = new Connection(RPC_URL, { commitment: "confirmed" });
  return conn;
}

export function programId(): PublicKey | null {
  const v = process.env.IFONLY_PROGRAM_ID || process.env.NEXT_PUBLIC_IFONLY_PROGRAM_ID;
  if (!v) return null;
  try {
    return new PublicKey(v);
  } catch {
    return null;
  }
}

export function usdcMint(): PublicKey | null {
  const v = process.env.IFONLY_USDC_MINT;
  if (!v) return null;
  try {
    return new PublicKey(v);
  } catch {
    return null;
  }
}

/** Parses a secret key given as base58 or a JSON byte array. Returns null when absent or invalid. */
export function keypairFromEnv(name: string): Keypair | null {
  const raw = process.env[name]?.trim();
  if (!raw) return null;
  try {
    if (raw.startsWith("[")) return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(raw) as number[]));
    return Keypair.fromSecretKey(bs58.decode(raw));
  } catch {
    return null;
  }
}

/**
 * Relayer SOL policy, shared by /api/faucet, /api/relay and /api/health.
 * - The faucet sends a practice wallet rent (RENT_TOPUP_SOL) only while the relayer keeps FAUCET_RESERVE_SOL after it.
 * - The relay pauses below RELAY_RESERVE_SOL so fees for existing wallets keep working the longest.
 */
export const RELAYER_POLICY = {
  faucetReserveSol: 0.1,
  /** upper bound of one top-up; the faucet sends exactly the rent for `rentAccounts` world accounts, less what the wallet holds */
  rentTopUpSol: 0.012,
  rentAccounts: 6,
  rentFloorSol: 0.004,
  relayReserveSol: 0.05,
} as const;

/** Shown when the relayer is too low to pay. Plain and polite: nothing is lost, it is just paused. */
export const RELAYER_LOW_MESSAGE =
  "Our fee helper is low on devnet SOL, so sponsored transactions are paused for now. Nothing in your wallet is affected. Please try again a little later.";
/** Shown with a faucet mint that went through without the rent top-up. */
export const RENT_SKIPPED_NOTICE =
  "Our fee helper is low on devnet SOL, so this wallet did not get SOL for account rent this time. Please try again later, or add a little devnet SOL from faucet.solana.com.";

let relayer: Keypair | null | undefined;
export function relayerKeypair(): Keypair | null {
  if (relayer === undefined) relayer = keypairFromEnv("RELAYER_SECRET_KEY");
  return relayer;
}

let faucet: Keypair | null | undefined;
export function faucetKeypair(): Keypair | null {
  if (faucet === undefined) faucet = keypairFromEnv("FAUCET_SECRET_KEY");
  return faucet;
}

export function clientIp(req: Request): string {
  const h = req.headers;
  return (h.get("x-forwarded-for")?.split(",")[0] || h.get("x-real-ip") || "local").trim();
}

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...headers },
  });
}
