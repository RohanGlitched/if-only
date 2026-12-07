/**
 * Vault rent: the program's vault_deposit makes the depositor pay rent for their LP position account.
 * Practice wallets hold no SOL on program v3, so this sends exactly that rent, once per wallet ever,
 * and only to a wallet that has no LP position yet and holds practice USDC to deposit.
 * Fees for the deposit itself are paid by the relayer through /api/relay.
 */
import { LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import { getAssociatedTokenAddressSync, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { clientIp, connection, json, programId, relayerKeypair, usdcMint, RELAYER_LOW_MESSAGE, RELAYER_POLICY } from "@/lib/server/env";
import { allow } from "@/lib/server/rateLimit";
import { checkLimits, claimOnce, refund, type Limit } from "@/lib/server/limits";
import idl from "@/lib/idl/if_only.json";

export const dynamic = "force-dynamic";

const RESERVE_LAMPORTS = Math.round(RELAYER_POLICY.faucetReserveSol * LAMPORTS_PER_SOL);
const MAX_LAMPORTS = 5_000_000; // hard cap: an LP position account costs far less than 0.005 SOL
const MIN_USDC = 1; // the wallet must hold practice USDC to deposit

function accountSpace(name: string, fallback: number): number {
  type T = string | { array?: [T, number]; defined?: { name: string } | string };
  const types = new Map((idl as { types: { name: string; type: { kind: string; fields?: { type: T }[] } }[] }).types.map((t) => [t.name, t]));
  const prim: Record<string, number> = { u8: 1, i8: 1, bool: 1, u16: 2, i16: 2, u32: 4, i32: 4, u64: 8, i64: 8, f64: 8, u128: 16, i128: 16, pubkey: 32 };
  const size = (t: T): number => {
    if (typeof t === "string") return prim[t] ?? NaN;
    if (t.array) return size(t.array[0]) * t.array[1];
    const n = typeof t.defined === "string" ? t.defined : t.defined?.name;
    const d = n ? types.get(n) : undefined;
    return d?.type.kind === "struct" ? (d.type.fields ?? []).reduce((a, f) => a + size(f.type), 0) : NaN;
  };
  const n = 8 + size({ defined: { name } });
  return Number.isFinite(n) ? n : fallback;
}

export async function POST(req: Request) {
  const payer = relayerKeypair();
  const pid = programId();
  const mint = usdcMint();
  if (!payer || !pid || !mint) return json({ error: "Vault rent sponsoring is not configured on this server." }, 503);

  let owner: PublicKey;
  try {
    const body = (await req.json()) as { owner?: string };
    owner = new PublicKey(String(body.owner ?? ""));
  } catch {
    return json({ error: "Send a valid wallet address in the owner field." }, 400);
  }
  const ip = clientIp(req);
  if (!allow(`vault-rent-burst:${ip}`, 4, 0.2)) return json({ error: "Too many requests at once. Wait a few seconds and try again.", retryAfter: 10 }, 429);

  const w = owner.toBase58();
  const conn = connection();
  const lp = PublicKey.findProgramAddressSync([Buffer.from("lp"), owner.toBuffer()], pid)[0];
  const [lpInfo, ownerLamports, payerLamports, rent, mintInfo] = await Promise.all([
    conn.getAccountInfo(lp, "confirmed"),
    conn.getBalance(owner, "confirmed"),
    conn.getBalance(payer.publicKey, "confirmed"),
    conn.getMinimumBalanceForRentExemption(accountSpace("LpPosition", 128)),
    conn.getAccountInfo(mint, "confirmed"),
  ]);
  if (lpInfo) return json({ ok: true, needed: 0, note: "This wallet already has a vault position, so no rent is needed." });
  const need = Math.min(MAX_LAMPORTS, rent - ownerLamports);
  if (need <= 0) return json({ ok: true, needed: 0 });

  const tokenProgram = mintInfo?.owner.equals(TOKEN_2022_PROGRAM_ID) ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID;
  const ata = getAssociatedTokenAddressSync(mint, owner, true, tokenProgram);
  const usdc = await conn.getTokenAccountBalance(ata, "confirmed").then((b) => Number(b.value.uiAmount ?? 0)).catch(() => 0);
  if (usdc < MIN_USDC) return json({ error: "Get practice USDC first, then deposit to the vault." }, 400);
  if (payerLamports < RESERVE_LAMPORTS + need) return json({ error: RELAYER_LOW_MESSAGE, relayerLow: true }, 503);

  const budget: Limit[] = [
    { key: `vault-rent-ip:${ip}`, max: 20, windowSec: 3600 },
    { key: "vault-rent-all", max: 30, windowSec: 3600 },
  ];
  const over = await checkLimits(budget, req);
  if (over) return json({ error: "Vault rent sponsoring is at its hourly limit. Try again later.", retryAfter: 600 }, 429);
  const first = await claimOnce(`vault-rent-w:${w}`, req);
  if (!first) {
    await refund(budget, req);
    return json({ error: "This wallet already got devnet SOL for vault rent once." }, 429);
  }
  try {
    const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
    const tx = new Transaction({ feePayer: payer.publicKey, blockhash, lastValidBlockHeight }).add(
      SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: owner, lamports: need }),
    );
    tx.sign(payer);
    const signature = await conn.sendRawTransaction(tx.serialize(), { maxRetries: 3 });
    const conf = await conn.confirmTransaction({ signature, blockhash, lastValidBlockHeight }, "confirmed");
    if (conf.value.err) throw new Error("transfer failed");
    return json({ ok: true, needed: need, signature });
  } catch (e) {
    console.error("vault rent failed", e instanceof Error ? e.message : e);
    await refund([...budget, { key: `vault-rent-w:${w}`, max: 1, windowSec: 365 * 86400 }], req);
    return json({ error: "Could not send vault rent right now. Try again in a minute." }, 502);
  }
}

export function GET() {
  return json({ error: "Request vault rent with POST { owner }." }, 405);
}
