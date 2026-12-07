// Shared setup for the keeper, bots and indexer: env, connection, keys, SDK client, tx sending, logging.
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import {
  ComputeBudgetProgram,
  Connection,
  Keypair,
  PublicKey,
  Transaction,
  TransactionInstruction,
} from "@solana/web3.js";
import * as anchor from "@coral-xyz/anchor";
import { IfOnlyClient } from "../../sdk/src/client";

/** Loads KEY=VALUE lines from a .env file into process.env (does not override existing vars). */
export function loadEnvFile(file: string) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    let v = m[2];
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (process.env[m[1]] === undefined) process.env[m[1]] = v;
  }
}

// Env file: IFONLY_ENV, else ./.env next to the bundle / cwd.
loadEnvFile(process.env.IFONLY_ENV ?? path.join(process.cwd(), ".env"));

export const ROOT = process.env.IFONLY_HOME ?? process.cwd();
export const RPC = process.env.IFONLY_RPC ?? "https://api.devnet.solana.com";
export const WS = process.env.IFONLY_WS;

// Every RPC call gets a timeout, so a stuck HTTP request can never stall a loop.
const timedFetch: any = (url: any, init: any) => fetch(url, { ...init, signal: AbortSignal.timeout(Number(process.env.RPC_TIMEOUT_MS ?? 30_000)) });
export const conn = new Connection(RPC, { commitment: "confirmed", wsEndpoint: WS, fetch: timedFetch });

export const loadKey = (p: string) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(p, "utf8"))));
export const keyPath = (envName: string, fallback: string) => {
  const p = process.env[envName] ?? fallback;
  return p.startsWith("~") ? path.join(os.homedir(), p.slice(1)) : p;
};

export const sdk = IfOnlyClient.connect(conn);

export const USD = 1_000_000n;
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const nowS = () => Math.floor(Date.now() / 1000);
export const big = (v: any): bigint => BigInt(v.toString());

const TAG = (process.env.IFONLY_ROLE ?? path.basename(process.argv[1] ?? "x").replace(/\.(c?js|ts)$/, "")).slice(0, 8);
export function log(...a: any[]) {
  const t = new Date().toISOString().slice(11, 19);
  console.log(`${t} ${TAG} ${a.map((x) => (typeof x === "string" ? x : JSON.stringify(x, (_, v) => (typeof v === "bigint" ? v.toString() : v)))).join(" ")}`);
}

export const errMsg = (e: any): string => {
  const logs: string[] | undefined = e?.logs ?? e?.transactionLogs;
  const anchorErr = logs?.find((l) => l.includes("Error Message:") || l.includes("custom program error"));
  return (anchorErr ?? String(e?.message ?? e)).split("\n")[0].slice(0, 200);
};

/**
 * Signs and sends a transaction, waits for confirmation via polling (cheap on rate limits).
 * Returns the signature, or throws with the program error.
 */
export async function send(
  ixs: TransactionInstruction[],
  signers: Keypair[],
  opts: { cu?: number; skipPreflight?: boolean; priorityMicroLamports?: number } = {},
): Promise<string> {
  const tx = new Transaction();
  if (opts.cu) tx.add(ComputeBudgetProgram.setComputeUnitLimit({ units: opts.cu }));
  if (opts.priorityMicroLamports) tx.add(ComputeBudgetProgram.setComputeUnitPrice({ microLamports: opts.priorityMicroLamports }));
  tx.add(...ixs);
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
  tx.recentBlockhash = blockhash;
  tx.feePayer = signers[0].publicKey;
  tx.sign(...signers);
  const raw = tx.serialize();
  const sig = await conn.sendRawTransaction(raw, { skipPreflight: opts.skipPreflight ?? false, preflightCommitment: "confirmed", maxRetries: 3 });
  const deadline = Date.now() + 60_000;
  let resent = 0;
  while (Date.now() < deadline) {
    await sleep(1500);
    const st = (await conn.getSignatureStatuses([sig])).value[0];
    if (st?.err) {
      const t = await conn.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 }).catch(() => null);
      const e: any = new Error(`tx failed ${JSON.stringify(st.err)}`);
      e.logs = t?.meta?.logMessages;
      throw e;
    }
    if (st && (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized")) return sig;
    const h = await conn.getBlockHeight("confirmed").catch(() => 0);
    if (h > lastValidBlockHeight) break;
    if (++resent % 4 === 0) await conn.sendRawTransaction(raw, { skipPreflight: true, maxRetries: 0 }).catch(() => {});
  }
  throw new Error(`tx not confirmed: ${sig}`);
}

/** Process-wide crash guards so a systemd service logs and keeps going rather than dying on a stray rejection. */
export function guardProcess() {
  process.on("unhandledRejection", (e) => log("unhandledRejection", errMsg(e)));
  process.on("uncaughtException", (e) => log("uncaughtException", errMsg(e)));
}

export function readJson<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}
export function writeJson(file: string, v: any) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(v, (_, x) => (typeof x === "bigint" ? x.toString() : x), 2));
  fs.renameSync(tmp, file);
}

export { PublicKey, Keypair, anchor };
