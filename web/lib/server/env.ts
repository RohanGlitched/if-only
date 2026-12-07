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
