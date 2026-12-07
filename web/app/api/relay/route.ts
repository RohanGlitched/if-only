/**
 * Fee relayer. The browser builds a transaction with the relayer as fee payer, signs it as the owner,
 * and posts it here. The policy (lib/server/relayPolicy.ts) allowlists what may be in it; then we simulate,
 * check the relayer's balance change is no more than the fee plus allowed account rent, co-sign, send and confirm.
 *
 * Program v3: the relayer also pays the rent of a wallet's world accounts (open_account_v2, and the Reality account
 * land_v2 may create). The program records the relayer as the rent payer and refunds that rent only to it, so a
 * wallet with no SOL can trade and the rent cannot be farmed. Budgets cap how much rent can be locked per hour.
 */
import { PublicKey, Transaction } from "@solana/web3.js";
import { clientIp, connection, json, programId, relayerKeypair, usdcMint, RELAYER_LOW_MESSAGE, RELAYER_POLICY } from "@/lib/server/env";
import { allow } from "@/lib/server/rateLimit";
import { checkLimits, claimOnce } from "@/lib/server/limits";
import { checkRelayPolicy } from "@/lib/server/relayPolicy";
import { loadIdl } from "@/lib/server/idl";

export const dynamic = "force-dynamic";

const NOT_CONFIGURED = "The fee relayer is not configured on this server yet.";
const MAX_TX_BYTES = 1232;
/** Rent for one Token-2022 associated token account (165 bytes + account type + ImmutableOwner), the only rent the relayer pays. */
const ATA_SPACE = 170;
let ataRent: number | null = null;
/** WorldAccount: 8-byte discriminator + 251 bytes (unchanged since v1). */
const WORLD_ACCOUNT_SPACE = 259;
let worldRent: number | null = null;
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

  // 1. Only allowlisted instructions, and the relayer only as fee payer or as payer of the signer's own USDC account.
  const policy = checkRelayPolicy(tx, relayer.publicKey, pid, usdcMint());
  if (!policy.ok) return json({ error: policy.error }, 400);
  for (const o of policy.owners) if (!allow(`relay-owner:${o}`, 12, 0.2)) return json({ error: "Too many transactions from this wallet. Wait a few seconds." }, 429);

  // 2. Owner signatures must already be present and valid.
  tx.partialSign(relayer);
  if (!tx.verifySignatures(true)) return json({ error: "The wallet signature is missing or does not match. Sign again." }, 400);

  const conn = connection();
  try {
    // 3. Shared budgets (Firestore), the reserve, and a simulation that bounds what the relayer spends.
    const msg = tx.compileMessage();
    const [over, pre, feeRes, sim] = await Promise.all([
      checkLimits(
        [
          ...policy.owners.map((o) => ({ key: `relay-w:${o}`, max: 150, windowSec: 3600 })),
          { key: `relay-ip:${ip}`, max: 600, windowSec: 3600 },
          { key: "relay-all", max: 6000, windowSec: 3600 },
        ],
        req,
      ),
      conn.getBalance(relayer.publicKey, "confirmed"),
      conn.getFeeForMessage(msg, "confirmed"),
      conn.simulateTransaction(tx, undefined, [relayer.publicKey]),
    ]);
    if (over) return json({ error: over.key === "relay-all" ? "The fee relayer is at its hourly budget. Try again in a few minutes." : "This wallet or network has sent a lot of transactions this hour. Try again later." }, 429);
    if (pre < RESERVE_LAMPORTS) return json({ error: RELAYER_LOW_MESSAGE, relayerLow: true }, 503);
    if (sim.value.err) return json({ error: await explain(sim.value.logs, sim.value.err), logs: sim.value.logs?.slice(-8) }, 400);
    const fee = feeRes.value ?? 0;
    if (!feeRes.value) return json({ error: "The transaction expired before it was sent. Try again." }, 400);

    // Rent the relayer may pay: one USDC account per wallet, ever, and only when it does not exist yet.
    let allowedRent = 0;
    if (policy.ataCreates.length) {
      const infos = await conn.getMultipleAccountsInfo(
        policy.ataCreates.map((a) => new PublicKey(a.ata)),
        "confirmed",
      );
      const missing = policy.ataCreates.filter((_, i) => !infos[i]);
      if (missing.length) {
        ataRent ??= await conn.getMinimumBalanceForRentExemption(ATA_SPACE);
        for (const m of missing) {
          if (!(await claimOnce(`relay-ata:${m.owner}`, req))) return json({ error: "The relayer already paid for this wallet's USDC account once. Pay its rent from the wallet this time." }, 400);
        }
        allowedRent = missing.length * ataRent;
      }
    }
    // v3: world-account rent the relayer sponsors, for accounts that do not exist yet (refunded to it on close).
    if (policy.rentCreates.length) {
      const infos = await conn.getMultipleAccountsInfo(
        policy.rentCreates.map((a) => new PublicKey(a.account)),
        "confirmed",
      );
      const missing = policy.rentCreates.filter((_, i) => !infos[i]);
      if (missing.length) {
        worldRent ??= await conn.getMinimumBalanceForRentExemption(WORLD_ACCOUNT_SPACE);
        const owners = [...new Set(missing.map((m) => m.owner))];
        const over2 = await checkLimits(
          [
            ...owners.map((o) => ({ key: `relay-rent-w:${o}`, max: 12, windowSec: 3600 })),
            { key: `relay-rent-ip:${ip}`, max: 40, windowSec: 3600 },
            { key: "relay-rent-all", max: 400, windowSec: 3600 },
          ],
          req,
        );
        if (over2)
          return json(
            { error: over2.key === "relay-rent-all" ? "The fee relayer has sponsored its hourly budget of new accounts. Try again in a few minutes." : "This wallet or network opened a lot of new accounts this hour. Try again later." },
            429,
          );
        allowedRent += missing.length * worldRent;
      }
    }
    let post = sim.value.accounts?.[0]?.lamports;
    if (typeof post !== "number") return json({ error: "Devnet did not return the simulation result. Try again." }, 503);
    let spend = pre - post;
    if (spend > fee + allowedRent) {
      // Another relayed transaction may have landed between the two reads: measure once more, back to back.
      const pre2 = await conn.getBalance(relayer.publicKey, "confirmed");
      const sim2 = await conn.simulateTransaction(tx, undefined, [relayer.publicKey]);
      post = sim2.value.accounts?.[0]?.lamports ?? 0;
      spend = sim2.value.err ? Infinity : pre2 - post;
    }
    if (spend > fee + allowedRent) return json({ error: "This transaction would cost the relayer more than the network fee." }, 400);

    // 4. Send and confirm.
    const signature = await conn.sendRawTransaction(tx.serialize(), { skipPreflight: true, maxRetries: 3 });
    const bh = await conn.getLatestBlockhash("confirmed");
    const conf = await conn.confirmTransaction({ signature, blockhash: tx.recentBlockhash!, lastValidBlockHeight: bh.lastValidBlockHeight }, "confirmed");
    if (conf.value.err) {
      const t = await conn.getTransaction(signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 }).catch(() => null);
      return json({ error: await explain(t?.meta?.logMessages, conf.value.err), signature }, 400);
    }
    return json({ signature }, 200);
  } catch (e) {
    return json({ error: await explain(null, e) }, 502);
  }
}
