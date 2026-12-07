/** Operational health: relayer balance vs reserve, faucet authority, RPC slot, data mode. No secrets. */
import { LAMPORTS_PER_SOL } from "@solana/web3.js";
import { connection, faucetKeypair, json, programId, relayerKeypair, usdcMint } from "@/lib/server/env";
import { dataMode } from "@/lib/data/source";
import { chainReady } from "@/lib/data/chain";
import { indexerUrl } from "@/lib/data/serverIndexer";

export const dynamic = "force-dynamic";

const RESERVE_SOL = 0.05;

export async function GET() {
  const conn = connection();
  const relayer = relayerKeypair();
  const faucet = faucetKeypair();
  const mint = usdcMint();
  const out: Record<string, unknown> = { data: dataMode(), program: programId()?.toBase58() ?? null, generated_at: Math.floor(Date.now() / 1000) };
  try {
    out.rpc = { ok: true, slot: await conn.getSlot("confirmed") };
  } catch {
    out.rpc = { ok: false, error: "The RPC did not answer." };
  }
  if (relayer) {
    try {
      const bal = (await conn.getBalance(relayer.publicKey, "confirmed")) / LAMPORTS_PER_SOL;
      out.relayer = { address: relayer.publicKey.toBase58(), sol: bal, reserve_sol: RESERVE_SOL, ok: bal >= RESERVE_SOL };
    } catch {
      out.relayer = { address: relayer.publicKey.toBase58(), ok: false, error: "Could not read the relayer balance." };
    }
  } else out.relayer = { ok: false, error: "Not configured." };
  if (faucet && mint) {
    try {
      const info = await conn.getParsedAccountInfo(mint, "confirmed");
      const parsed = (info.value?.data as { parsed?: { info?: { mintAuthority?: string } } } | undefined)?.parsed;
      const auth = parsed?.info?.mintAuthority;
      out.faucet = { mint: mint.toBase58(), authority: faucet.publicKey.toBase58(), ok: auth === faucet.publicKey.toBase58() };
    } catch {
      out.faucet = { mint: mint.toBase58(), ok: false, error: "Could not read the mint." };
    }
  } else out.faucet = { ok: false, error: "Not configured." };
  out.idl = await chainReady();
  out.indexer = { configured: !!indexerUrl() };
  const ok = (out.rpc as { ok: boolean }).ok && (out.relayer as { ok: boolean }).ok && (out.faucet as { ok: boolean }).ok;
  return json({ ok, ...out }, ok ? 200 : 503, { "cache-control": "no-store" });
}
