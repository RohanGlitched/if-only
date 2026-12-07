/**
 * Fee relayer. The browser builds a transaction with the relayer as fee payer, signs it as the owner,
 * and posts it here. We check that it only touches our program and the token programs, simulate it to
 * bound what it can cost the relayer, co-sign as fee payer, send, and wait for confirmation.
 */
import { ComputeBudgetProgram, PublicKey, Transaction } from "@solana/web3.js";
import { ASSOCIATED_TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { clientIp, connection, json, programId, relayerKeypair, RELAYER_LOW_MESSAGE, RELAYER_POLICY } from "@/lib/server/env";
import { allow } from "@/lib/server/rateLimit";
import { loadIdl } from "@/lib/server/idl";

export const dynamic = "force-dynamic";

const NOT_CONFIGURED = "The fee relayer is not configured on this server yet.";
const MAX_TX_BYTES = 1232;
const MAX_IXS = 12;
/** Most a single relayed transaction may cost the relayer: fee plus rent for new accounts. */
const MAX_RELAYER_SPEND_LAMPORTS = 15_000_000; // 0.015 SOL
/** Stop relaying below this reserve (RELAYER_POLICY.relayReserveSol). */
const RESERVE_LAMPORTS = Math.round(RELAYER_POLICY.relayReserveSol * 1e9);

export async function GET(req: Request) {
  const relayer = relayerKeypair();
  if (!relayer) return json({ error: NOT_CONFIGURED }, 503);
  if (!allow(`relay-get:${clientIp(req)}`, 30, 1)) return json({ error: "Too many requests. Wait a few seconds." }, 429);
  try {
    const { blockhash, lastValidBlockHeight } = await connection().getLatestBlockhash("confirmed");
    return json({ feePayer: relayer.publicKey.toBase58(), blockhash, lastValidBlockHeight }, 200, { "cache-control": "no-store" });
  } catch {
    return json({ error: "Devnet did not answer. Try again in a moment." }, 503);
  }
}

async function explain(logs: string[] | null | undefined, err: unknown): Promise<string> {
  const text = (logs ?? []).join("\n");
  const m = text.match(/custom program error: 0x([0-9a-f]+)/i) ?? text.match(/Error Number: (\d+)/);
  if (m) {
    const code = m[0].includes("0x") ? parseInt(m[1], 16) : Number(m[1]);
    const idl = await loadIdl();
    const hit = (idl?.errors ?? []).find((e) => e.code === code);
    if (hit?.msg) return hit.msg.endsWith(".") ? hit.msg : `${hit.msg}.`;
  }
  if (/insufficient funds|insufficient lamports/i.test(text)) return "An account in this transaction does not have enough balance.";
  if (/Blockhash not found|block height exceeded/i.test(text + String(err))) return "The transaction expired before it was sent. Try again.";
  if (/already in use/i.test(text)) return "That account already exists.";
  return "The program rejected this transaction. Check the amounts and try again.";
}

export async function POST(req: Request) {
  const relayer = relayerKeypair();
  const pid = programId();
  if (!relayer || !pid) return json({ error: NOT_CONFIGURED }, 503);
  const ip = clientIp(req);
  if (!allow(`relay:${ip}`, 20, 0.5)) return json({ error: "Too many transactions from this network. Wait a few seconds." }, 429);

  let tx: Transaction;
  try {
    const body = (await req.json()) as { tx?: string };
    if (typeof body.tx !== "string" || body.tx.length > 4000) return json({ error: "Send the signed transaction as base64 in the tx field." }, 400);
    const raw = Buffer.from(body.tx, "base64");
    if (raw.length > MAX_TX_BYTES) return json({ error: "That transaction is too large." }, 400);
    tx = Transaction.from(raw);
  } catch {
    return json({ error: "Could not read that transaction. Only legacy transactions are relayed." }, 400);
  }

  // 1. Fee payer must be us, and we only appear where it is safe.
  if (!tx.feePayer || !tx.feePayer.equals(relayer.publicKey)) return json({ error: "The fee payer must be the relayer returned by GET /api/relay." }, 400);
  if (!tx.recentBlockhash) return json({ error: "The transaction has no recent blockhash." }, 400);
  if (tx.instructions.length === 0 || tx.instructions.length > MAX_IXS) return json({ error: `Send between 1 and ${MAX_IXS} instructions.` }, 400);

  const allowed = new Set([pid.toBase58(), TOKEN_PROGRAM_ID.toBase58(), TOKEN_2022_PROGRAM_ID.toBase58(), ASSOCIATED_TOKEN_PROGRAM_ID.toBase58(), ComputeBudgetProgram.programId.toBase58()]);
  const owners = new Set<string>();
  let misuse = false;
  for (const ix of tx.instructions) {
    const prog = ix.programId.toBase58();
    if (!allowed.has(prog)) return json({ error: "This transaction calls a program the relayer does not pay for." }, 400);
    const isOurs = prog === pid.toBase58();
    const isAta = prog === ASSOCIATED_TOKEN_PROGRAM_ID.toBase58();
    ix.keys.forEach((k, i) => {
      if (k.isSigner && !k.pubkey.equals(relayer.publicKey)) owners.add(k.pubkey.toBase58());
      if (k.pubkey.equals(relayer.publicKey)) {
        // The relayer may only fund rent: as payer of our program's inits or as ATA payer (index 0).
        const ok = isOurs || (isAta && i === 0);
        if (!ok) misuse = true;
      }
    });
  }
  if (misuse) return json({ error: "The relayer can only pay fees and rent; it cannot be used as an account in this transaction." }, 400);
  if (owners.size === 0) return json({ error: "The transaction must be signed by the wallet that owns the accounts." }, 400);
  for (const o of owners) if (!allow(`relay-owner:${o}`, 12, 0.2)) return json({ error: "Too many transactions from this wallet. Wait a few seconds." }, 429);

  // 2. Owner signatures must already be present and valid.
  tx.partialSign(relayer);
  if (!tx.verifySignatures(true)) return json({ error: "The wallet signature is missing or does not match. Sign again." }, 400);

  const conn = connection();
  try {
    // 3. Bound the relayer's cost, and stop optional traffic below the reserve.
    const pre = await conn.getBalance(relayer.publicKey, "confirmed");
    if (pre < RESERVE_LAMPORTS) return json({ error: RELAYER_LOW_MESSAGE, relayerLow: true }, 503);
    const sim = await conn.simulateTransaction(tx, undefined, [relayer.publicKey]);
    if (sim.value.err) return json({ error: await explain(sim.value.logs, sim.value.err), logs: sim.value.logs?.slice(-8) }, 400);
    const post = sim.value.accounts?.[0]?.lamports;
    if (typeof post === "number" && pre - post > MAX_RELAYER_SPEND_LAMPORTS) return json({ error: "This transaction would cost the relayer more than it pays for." }, 400);

    // 4. Send and confirm.
    const signature = await conn.sendRawTransaction(tx.serialize(), { skipPreflight: true, maxRetries: 3 });
    const bh = await conn.getLatestBlockhash("confirmed");
    const conf = await conn.confirmTransaction({ signature, blockhash: tx.recentBlockhash, lastValidBlockHeight: bh.lastValidBlockHeight }, "confirmed");
    if (conf.value.err) {
      const t = await conn.getTransaction(signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 }).catch(() => null);
      return json({ error: await explain(t?.meta?.logMessages, conf.value.err), signature }, 400);
    }
    return json({ signature }, 200);
  } catch (e) {
    return json({ error: await explain(null, e) }, 502);
  }
}
