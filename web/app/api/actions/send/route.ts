/**
 * Sends a Blink transaction for the /blink page, now that /api/rpc no longer forwards sendTransaction.
 * It only sends what /api/actions/trade built: the relayer must be the fee payer and its signature must be valid
 * (it signs only after its checks, simulation and budgets), and every other signature must be present and valid.
 * So this cannot send anything the relayer did not already approve; it only saves the page a public RPC.
 * POST { transaction: base64 } → { signature }
 */
import { Transaction } from "@solana/web3.js";
import { clientIp, connection, json, relayerKeypair } from "@/lib/server/env";
import { allow } from "@/lib/server/rateLimit";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const relayer = relayerKeypair();
  if (!relayer) return json({ error: "Blinks are not configured on this server yet." }, 503);
  if (!allow(`blink-send:${clientIp(req)}`, 10, 0.3)) return json({ error: "Too many requests at once. Wait a few seconds." }, 429);
  let tx: Transaction;
  try {
    const body = (await req.json()) as { transaction?: string };
    if (typeof body.transaction !== "string" || body.transaction.length > 4000) throw new Error("bad");
    tx = Transaction.from(Buffer.from(body.transaction, "base64"));
  } catch {
    return json({ error: "Send the signed transaction as base64 in the transaction field." }, 400);
  }
  if (!tx.feePayer?.equals(relayer.publicKey)) return json({ error: "Only Blink transactions from this site are sent here." }, 400);
  const relayerSig = tx.signatures.find((s) => s.publicKey.equals(relayer.publicKey))?.signature;
  if (!relayerSig || !tx.verifySignatures(true)) return json({ error: "The transaction is missing a signature. Sign it again." }, 400);
  try {
    const signature = await connection().sendRawTransaction(tx.serialize(), { preflightCommitment: "confirmed", maxRetries: 3 });
    return json({ signature });
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e);
    const msg = /Blockhash not found|block height exceeded/i.test(m)
      ? "The transaction expired before it was sent. Try again."
      : (m.match(/Error Message: ([^.\n]+)/)?.[1] ?? "The network refused this transaction. Try again in a moment.");
    return json({ error: msg.endsWith(".") ? msg : `${msg}.` }, 400);
  }
}
