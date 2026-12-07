/**
 * Practice USDC faucet: mints 1,000 test USDC (6 decimals) to the owner's associated token account.
 * Mint authority: FAUCET_SECRET_KEY, a key that only holds the test-USDC mint authority (no program role).
 * Fees, ATA rent and the practice-wallet SOL top-up: the relayer (falls back to the faucet key).
 * SOL policy: RELAYER_POLICY in lib/server/env.ts.
 */
import { LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createMintToInstruction,
  getAssociatedTokenAddressSync,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import { clientIp, connection, faucetKeypair, json, relayerKeypair, usdcMint, RELAYER_LOW_MESSAGE, RELAYER_POLICY, RENT_SKIPPED_NOTICE } from "@/lib/server/env";
import { allow, cooldown, release } from "@/lib/server/rateLimit";

export const dynamic = "force-dynamic";

const AMOUNT = BigInt(1_000) * BigInt(1_000_000);
const OWNER_WINDOW_SEC = 600;
/** Rent for the owner's world accounts (open_account is paid by the owner). Sent only when the wallet is nearly empty. */
const RENT_TOPUP_LAMPORTS = Math.round(RELAYER_POLICY.rentTopUpSol * LAMPORTS_PER_SOL);
const RENT_FLOOR_LAMPORTS = Math.round(RELAYER_POLICY.rentFloorSol * LAMPORTS_PER_SOL);
/** Keep this much SOL on the relayer for fees after any top-up. */
const RELAYER_RESERVE_LAMPORTS = Math.round(RELAYER_POLICY.faucetReserveSol * LAMPORTS_PER_SOL);
/** Below this the relayer cannot be trusted to pay the mint's fee and ATA rent. */
const RELAYER_MIN_LAMPORTS = Math.round(RELAYER_POLICY.relayReserveSol * LAMPORTS_PER_SOL);

export async function POST(req: Request) {
  const authority = faucetKeypair();
  const mint = usdcMint();
  if (!authority || !mint) return json({ error: "The practice USDC faucet is not configured on this server yet." }, 503);
  const payer = relayerKeypair() ?? authority;

  let owner: PublicKey;
  try {
    const body = (await req.json()) as { owner?: string };
    owner = new PublicKey(String(body.owner ?? ""));
  } catch {
    return json({ error: "Send a valid wallet address in the owner field." }, 400);
  }

  const ip = clientIp(req);
  if (!allow(`faucet-ip:${ip}`, 4, 1 / 300)) return json({ error: "This network has used the faucet a lot. Try again in a few minutes." }, 429);
  const wait = cooldown(`faucet:${owner.toBase58()}`, OWNER_WINDOW_SEC);
  if (wait > 0) return json({ error: `This wallet got practice USDC recently. Try again in ${Math.ceil(wait / 60)} min.` }, 429);

  const conn = connection();
  try {
    const mintInfo = await conn.getAccountInfo(mint, "confirmed");
    if (!mintInfo) throw new Error("The practice USDC mint was not found on this cluster.");
    const tokenProgram = mintInfo.owner.equals(TOKEN_2022_PROGRAM_ID) ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID;
    const ata = getAssociatedTokenAddressSync(mint, owner, true, tokenProgram);
    const [{ blockhash, lastValidBlockHeight }, ownerLamports, payerLamports] = await Promise.all([
      conn.getLatestBlockhash("confirmed"),
      conn.getBalance(owner, "confirmed"),
      conn.getBalance(payer.publicKey, "confirmed"),
    ]);
    if (payerLamports < RELAYER_MIN_LAMPORTS) {
      release(`faucet:${owner.toBase58()}`);
      return json({ error: RELAYER_LOW_MESSAGE, relayerLow: true }, 503);
    }
    const tx = new Transaction({ feePayer: payer.publicKey, blockhash, lastValidBlockHeight }).add(
      createAssociatedTokenAccountIdempotentInstruction(payer.publicKey, ata, owner, mint, tokenProgram),
      createMintToInstruction(mint, ata, authority.publicKey, AMOUNT, [], tokenProgram),
    );
    // A practice wallet holds no SOL; give it enough rent to open its world accounts.
    const needsRent = ownerLamports < RENT_FLOOR_LAMPORTS;
    const topUp = needsRent && payerLamports >= RELAYER_RESERVE_LAMPORTS + RENT_TOPUP_LAMPORTS;
    if (topUp) tx.add(SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: owner, lamports: RENT_TOPUP_LAMPORTS - ownerLamports }));
    const signers = payer.publicKey.equals(authority.publicKey) ? [payer] : [payer, authority];
    tx.sign(...signers);
    const signature = await conn.sendRawTransaction(tx.serialize(), { maxRetries: 3 });
    const conf = await conn.confirmTransaction({ signature, blockhash, lastValidBlockHeight }, "confirmed");
    if (conf.value.err) throw new Error("The mint transaction failed on devnet.");
    return json({ signature, amount: 1000, ata: ata.toBase58(), rentTopUp: topUp, ...(needsRent && !topUp ? { notice: RENT_SKIPPED_NOTICE } : {}) });
  } catch (e) {
    release(`faucet:${owner.toBase58()}`);
    const msg = e instanceof Error && /^The /.test(e.message) ? e.message : "The faucet could not send practice USDC right now. Try again in a minute.";
    return json({ error: msg }, 502);
  }
}

export function GET() {
  return json({ error: "Request practice USDC with POST { owner }." }, 405);
}
