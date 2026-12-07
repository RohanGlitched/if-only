/**
 * Practice USDC faucet: mints 1,000 test USDC (6 decimals) to the owner's associated token account.
 * Mint authority: FAUCET_SECRET_KEY. Fees and ATA rent: the relayer (falls back to the faucet key).
 */
import { PublicKey, Transaction } from "@solana/web3.js";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createMintToInstruction,
  getAssociatedTokenAddressSync,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import { clientIp, connection, faucetKeypair, json, relayerKeypair, usdcMint } from "@/lib/server/env";
import { allow, cooldown, release } from "@/lib/server/rateLimit";

export const dynamic = "force-dynamic";

const AMOUNT = BigInt(1_000) * BigInt(1_000_000);
const OWNER_WINDOW_SEC = 600;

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
    const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
    const tx = new Transaction({ feePayer: payer.publicKey, blockhash, lastValidBlockHeight }).add(
      createAssociatedTokenAccountIdempotentInstruction(payer.publicKey, ata, owner, mint, tokenProgram),
      createMintToInstruction(mint, ata, authority.publicKey, AMOUNT, [], tokenProgram),
    );
    const signers = payer.publicKey.equals(authority.publicKey) ? [payer] : [payer, authority];
    tx.sign(...signers);
    const signature = await conn.sendRawTransaction(tx.serialize(), { maxRetries: 3 });
    const conf = await conn.confirmTransaction({ signature, blockhash, lastValidBlockHeight }, "confirmed");
    if (conf.value.err) throw new Error("The mint transaction failed on devnet.");
    return json({ signature, amount: 1000, ata: ata.toBase58() });
  } catch (e) {
    release(`faucet:${owner.toBase58()}`);
    const msg = e instanceof Error && /^The /.test(e.message) ? e.message : "The faucet could not send practice USDC right now. Try again in a minute.";
    return json({ error: msg }, 502);
  }
}

export function GET() {
  return json({ error: "Request practice USDC with POST { owner }." }, 405);
}
