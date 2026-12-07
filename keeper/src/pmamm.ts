// PREDICT's pm-AMM program on devnet (https://predict-pm-amm.dev): constants and a signing client for the twin markets.
// The same program id runs on mainnet with real USDC; this module only ever uses the devnet mock USDC mint.
import { AnchorProvider, Wallet } from "@anchor-lang/core";
import { PmAmmClient } from "@pm-amm/sdk";
import { conn, Keypair, PublicKey } from "./common";

export const PM_AMM_PROGRAM = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
/** PREDICT's devnet mock USDC (mUSDC), 6 decimals. */
export const PM_AMM_USDC = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
export const PM_AMM_FAUCET = "https://pm-amm-devnet.vercel.app/api/faucet";
/** Reference app market page: /market/<numeric market id>. */
export const pmAmmAppUrl = (marketId: number | string) => `https://pm-amm-devnet.vercel.app/market/${marketId}`;
export const explorerAccount = (a: string) => `https://explorer.solana.com/address/${a}?cluster=devnet`;

/** Twin market ids are fixed per If Only event so their addresses are known before creation: BASE + eventId. */
export const TWIN_ID_BASE = 7_700_000_000_000;
export const twinMarketId = (eventId: number) => TWIN_ID_BASE + eventId;

export function pmAmmClient(kp: Keypair): PmAmmClient {
  const provider = new AnchorProvider(conn as any, new Wallet(kp as any), { commitment: "confirmed", preflightCommitment: "confirmed" });
  return PmAmmClient.fromProvider(provider, PM_AMM_PROGRAM, PM_AMM_USDC);
}

/** Initial price in bps from a fair probability, inside the program's [100, 9900] window. */
export const priceBps = (p: number) => Math.max(100, Math.min(9900, Math.round(p * 10_000)));

/** Market names are 1..64 bytes on-chain. */
export function marketName(q: string): string {
  let s = q.trim();
  while (Buffer.byteLength(s, "utf8") > 64) s = s.slice(0, -1);
  return s;
}

/** Faucet claim: 1,000 mUSDC per wallet per hour. Returns the amount, or the wait in seconds when refused. */
export async function claimFaucet(wallet: PublicKey): Promise<{ ok: true; amount: number; sol: number } | { ok: false; retryS: number; error: string }> {
  const r = await fetch(PM_AMM_FAUCET, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ wallet: wallet.toBase58() }),
    signal: AbortSignal.timeout(30_000),
  });
  const j: any = await r.json().catch(() => ({}));
  if (r.ok && j.ok) return { ok: true, amount: Number(j.amount ?? 0), sol: Number(j.sol ?? 0) };
  const h = Number(r.headers.get("retry-after"));
  const m = String(j.error ?? "").match(/(\d+)\s*(h|min|m|s)/);
  const fromText = m ? Number(m[1]) * (m[2] === "h" ? 3600 : m[2] === "s" ? 1 : 60) : 0;
  return { ok: false, retryS: Number.isFinite(h) && h > 0 ? h : fromText || 900, error: String(j.error ?? `HTTP ${r.status}`).slice(0, 120) };
}
