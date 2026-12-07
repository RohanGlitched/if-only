/**
 * Practice USDC faucet: mints 1,000 test USDC (6 decimals) to the owner's associated token account.
 * Mint authority: FAUCET_SECRET_KEY, a key that only holds the test-USDC mint authority (no program role).
 * Fees, ATA rent and the practice-wallet SOL top-up: the relayer (falls back to the faucet key).
 *
 * Limits are shared across server instances in Firestore (lib/server/limits.ts):
 * - each wallet: once per 30 minutes;
 * - each network (IP): 10 per hour, generous because judges in one room share an IP;
 * - everyone: 300 mints and 20 SOL top-ups per hour.
 * The SOL top-up is the exact rent for RELAYER_POLICY.rentAccounts world accounts, once per wallet ever.
 * After a mint, the wallet's network is recorded as a keyed hash (never the IP) in Firestore iff_wallet_meta/{wallet},
 * so the indexer can tell the team's own test wallets from people (iff_config/teamIpHashes).
 */
import { createHmac } from "crypto";
import { after } from "next/server";
import { LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createMintToInstruction,
  getAssociatedTokenAddressSync,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import { clientIp, connection, faucetKeypair, json, relayerKeypair, usdcMint, RELAYER_LOW_MESSAGE, RELAYER_POLICY, RENT_SKIPPED_NOTICE } from "@/lib/server/env";
import { allow } from "@/lib/server/rateLimit";
import { checkLimits, claimOnce, refund, type Limit } from "@/lib/server/limits";
import { FIRESTORE_DOCS, firestoreIndexerOn, firestoreToken } from "@/lib/data/indexerFirestore";
import idl from "@/lib/idl/if_only.json";

export const dynamic = "force-dynamic";

const AMOUNT = BigInt(1_000) * BigInt(1_000_000);
const WALLET_WINDOW_SEC = 1800;
/** Keep this much SOL on the relayer for fees after any top-up. */
const RELAYER_RESERVE_LAMPORTS = Math.round(RELAYER_POLICY.faucetReserveSol * LAMPORTS_PER_SOL);
/** Below this the relayer cannot be trusted to pay the mint's fee and ATA rent. */
const RELAYER_MIN_LAMPORTS = Math.round(RELAYER_POLICY.relayReserveSol * LAMPORTS_PER_SOL);
const MAX_TOPUP_LAMPORTS = Math.round(RELAYER_POLICY.rentTopUpSol * LAMPORTS_PER_SOL);

/** On-chain size of a WorldAccount, from the bundled IDL (8-byte discriminator plus fixed-size fields). */
function worldAccountSpace(): number {
  type T = string | { array?: [T, number]; defined?: { name: string } | string };
  const types = new Map((idl as { types: { name: string; type: { kind: string; fields?: { type: T }[] } }[] }).types.map((t) => [t.name, t]));
  const prim: Record<string, number> = { u8: 1, i8: 1, bool: 1, u16: 2, i16: 2, u32: 4, i32: 4, u64: 8, i64: 8, f64: 8, u128: 16, i128: 16, pubkey: 32 };
  const size = (t: T): number => {
    if (typeof t === "string") return prim[t] ?? NaN;
    if (t.array) return size(t.array[0]) * t.array[1];
    const name = typeof t.defined === "string" ? t.defined : t.defined?.name;
    const d = name ? types.get(name) : undefined;
    return d?.type.kind === "struct" ? (d.type.fields ?? []).reduce((a, f) => a + size(f.type), 0) : NaN;
  };
  const n = 8 + size({ defined: { name: "WorldAccount" } });
  return Number.isFinite(n) ? n : 259;
}
let rentNeed: number | null = null;
const RENT_ONCE = (w: string): Limit => ({ key: `rent-w:${w}`, max: 1, windowSec: 365 * 86400 });

/** HMAC-SHA256 of the client IP keyed with the faucet key's secret: comparable to iff_config/teamIpHashes, not reversible. */
const ipHash = (ip: string, key: Uint8Array) => createHmac("sha256", Buffer.from(key)).update(ip).digest("hex").slice(0, 32);

/** Adds the IP hash to iff_wallet_meta/{wallet} (array union). Best effort: never fails the faucet. */
async function recordWallet(wallet: string, hash: string, req: Request) {
  if (!firestoreIndexerOn()) return;
  const name = `${FIRESTORE_DOCS.root}/iff_wallet_meta/${wallet}`;
  const now = String(Math.floor(Date.now() / 1000));
  await fetch(`${FIRESTORE_DOCS.api}/${FIRESTORE_DOCS.root}:commit`, {
    method: "POST",
    headers: { authorization: `Bearer ${await firestoreToken(req)}`, "content-type": "application/json", "x-goog-user-project": FIRESTORE_DOCS.project },
    body: JSON.stringify({
      writes: [
        {
          update: { name, fields: { wallet: { stringValue: wallet }, source: { stringValue: "faucet" }, lastAt: { integerValue: now } } },
          updateMask: { fieldPaths: ["wallet", "source", "lastAt"] },
          updateTransforms: [
            { fieldPath: "ipHashes", appendMissingElements: { values: [{ stringValue: hash }] } },
            { fieldPath: "firstAt", minimum: { integerValue: now } },
            { fieldPath: "claims", increment: { integerValue: "1" } },
          ],
        },
      ],
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(4000),
  }).catch(() => null);
}

export async function POST(req: Request) {
  const authority = faucetKeypair();
  const mint = usdcMint();
  if (!authority || !mint) return json({ error: "The practice USDC faucet is not configured on this server yet." }, 503);
  const payer = relayerKeypair() ?? authority;

  let owner: PublicKey;
  // Program v3 clients (open_account_v2: the relayer pays world-account rent) send rent: false and get no SOL.
  let wantRent = true;
  try {
    const body = (await req.json()) as { owner?: string; rent?: boolean };
    owner = new PublicKey(String(body.owner ?? ""));
    wantRent = body.rent !== false;
  } catch {
    return json({ error: "Send a valid wallet address in the owner field." }, 400);
  }

  const ip = clientIp(req);
  if (!allow(`faucet-burst:${ip}`, 6, 0.2)) return json({ error: "Too many faucet requests at once. Wait a few seconds and try again.", retryAfter: 10 }, 429);
  const w = owner.toBase58();
  const limits: Limit[] = [
    { key: `faucet-w:${w}`, max: 1, windowSec: WALLET_WINDOW_SEC },
    { key: `faucet-ip:${ip}`, max: 40, windowSec: 3600 },
    { key: "faucet-all", max: 300, windowSec: 3600 },
  ];
  const over = await checkLimits(limits, req);
  if (over) {
    const now = Math.floor(Date.now() / 1000);
    const wait = over.windowSec - (now % over.windowSec);
    const mins = Math.max(1, Math.ceil(wait / 60));
    const error =
      over.key.startsWith("faucet-w:")
        ? `This wallet got practice USDC in the last 30 minutes. You can ask again in ${mins} min.`
        : over.key.startsWith("faucet-ip:")
          ? `This network has used the faucet ${over.max} times this hour. It resets in ${mins} min.`
          : `The faucet has sent its hourly budget. It resets in ${mins} min.`;
    return json({ error, retryAfter: wait }, 429);
  }

  const conn = connection();
  let topUpClaimed = false;
  try {
    const mintInfo = await conn.getAccountInfo(mint, "confirmed");
    if (!mintInfo) throw new Error("The practice USDC mint was not found on this cluster.");
    const tokenProgram = mintInfo.owner.equals(TOKEN_2022_PROGRAM_ID) ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID;
    const ata = getAssociatedTokenAddressSync(mint, owner, true, tokenProgram);
    const [{ blockhash, lastValidBlockHeight }, ownerLamports, payerLamports] = await Promise.all([
      conn.getLatestBlockhash("confirmed"),
      conn.getBalance(owner, "confirmed"),
      conn.getBalance(payer.publicKey, "confirmed"),
      rentNeed === null ? conn.getMinimumBalanceForRentExemption(worldAccountSpace()).then((r) => (rentNeed = r * RELAYER_POLICY.rentAccounts)) : null,
    ]);
    if (payerLamports < RELAYER_MIN_LAMPORTS) {
      await refund(limits, req);
      return json({ error: RELAYER_LOW_MESSAGE, relayerLow: true }, 503);
    }
    const tx = new Transaction({ feePayer: payer.publicKey, blockhash, lastValidBlockHeight }).add(
      createAssociatedTokenAccountIdempotentInstruction(payer.publicKey, ata, owner, mint, tokenProgram),
      createMintToInstruction(mint, ata, authority.publicKey, AMOUNT, [], tokenProgram),
    );
    // A practice wallet holds no SOL: send exactly the rent for its world accounts, once per wallet.
    const need = wantRent ? Math.min(MAX_TOPUP_LAMPORTS, (rentNeed ?? 0) - ownerLamports) : 0;
    const needsRent = need > 0;
    let topUp = false;
    let notice: string | undefined;
    if (needsRent && payerLamports >= RELAYER_RESERVE_LAMPORTS + need) {
      const first = await claimOnce(`rent-w:${w}`, req);
      const budget = first ? await checkLimits([{ key: `rent-ip:${ip}`, max: 20, windowSec: 3600 }, { key: "rent-all", max: 30, windowSec: 3600 }], req) : null;
      topUp = first && !budget;
      if (first && budget) await refund([RENT_ONCE(w)], req);
      if (!first) notice = "This wallet already got devnet SOL for account rent once, so this time it got USDC only.";
      else if (budget) notice = "Devnet SOL for account rent is at its hourly limit, so this wallet got USDC only. Ask again later for the rent.";
    } else if (needsRent) notice = RENT_SKIPPED_NOTICE;
    topUpClaimed = topUp;
    if (topUp) tx.add(SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: owner, lamports: need }));
    const signers = payer.publicKey.equals(authority.publicKey) ? [payer] : [payer, authority];
    tx.sign(...signers);
    const signature = await conn.sendRawTransaction(tx.serialize(), { maxRetries: 3 });
    const conf = await conn.confirmTransaction({ signature, blockhash, lastValidBlockHeight }, "confirmed");
    if (conf.value.err) throw new Error("The mint transaction failed on devnet.");
    const hash = ipHash(ip, authority.secretKey);
    after(() => recordWallet(w, hash, req).catch(() => {}));
    const usdc = await conn
      .getTokenAccountBalance(ata, "confirmed")
      .then((b) => Number(b.value.uiAmount ?? 0))
      .catch(() => null);
    return json({
      signature,
      amount: 1000,
      usdc,
      ata: ata.toBase58(),
      rentTopUp: topUp,
      rentLamports: topUp ? need : 0,
      ...(notice ? { notice } : {}),
    });
  } catch (e) {
    console.error("faucet failed", e instanceof Error ? e.message : e);
    await refund(topUpClaimed ? [...limits, RENT_ONCE(owner.toBase58())] : limits, req);
    const msg = e instanceof Error && /^The /.test(e.message) ? e.message : "The faucet could not send practice USDC right now. Try again in a minute.";
    return json({ error: msg }, 502);
  }
}

export function GET() {
  return json({ error: "Request practice USDC with POST { owner }." }, 405);
}
