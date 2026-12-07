"use client";

/**
 * LP deposit and withdraw through the practice wallet (or any wallet) and the fee relayer.
 * Mirrors sdk/src/client.ts vaultDepositIx / vaultWithdrawIx with the web's bundled IDL.
 */
import { BN } from "@coral-xyz/anchor";
import { ComputeBudgetProgram, PublicKey, SystemProgram, type TransactionInstruction } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import type { ActiveAccount } from "@/components/wallet/WalletProviders";
import { accounts, chainConfig, configPda, methods, rpcConnection, vaultPda } from "@/lib/tx/program";
import { PROGRAM_ID } from "@/lib/tx/programInfo";
import { sendViaRelay } from "@/lib/tx/chainActions";
import { explainError } from "@/lib/tx/errors";

const E6 = 1_000_000;

export const lpPda = (owner: PublicKey) => PublicKey.findProgramAddressSync([Buffer.from("lp"), owner.toBuffer()], PROGRAM_ID)[0];

const raw6 = (v: number) => {
  if (!Number.isFinite(v) || v <= 0) throw new Error("Enter an amount above zero.");
  return new BN(Math.floor(v * E6).toString());
};

export interface LpState {
  shares: number;
  lastDepositTs: number | null;
}

/** The owner's LP position, or zero shares when it does not exist yet. */
export async function readLp(owner: string): Promise<LpState> {
  const a = await accounts().lpPosition.fetchNullable(lpPda(new PublicKey(owner)));
  if (!a) return { shares: 0, lastDepositTs: null };
  const shares = Number(a.shares.toString()) / E6;
  const ts = a.lastDepositTs ?? a.last_deposit_ts;
  return { shares, lastDepositTs: ts != null ? Number(ts.toString()) : null };
}

async function build(kind: "deposit" | "withdraw", owner: PublicKey, amount: number): Promise<TransactionInstruction[]> {
  const cfg = await chainConfig();
  const ownerUsdc = getAssociatedTokenAddressSync(cfg.usdcMint, owner, true, cfg.tokenProgram);
  const common = {
    owner,
    config: configPda(),
    vault: vaultPda(),
    lp: lpPda(owner),
    usdcMint: cfg.usdcMint,
    ownerUsdc,
    vaultUsdc: cfg.vaultUsdc,
    tokenProgram: cfg.tokenProgram,
  };
  const cu = ComputeBudgetProgram.setComputeUnitLimit({ units: 200_000 });
  if (kind === "deposit") {
    return [cu, await methods().vaultDeposit(raw6(amount)).accountsPartial({ ...common, systemProgram: SystemProgram.programId }).instruction()];
  }
  // withdraw pays out to the wallet's USDC account; if it was closed, the wallet pays to open it again
  const ata = (await rpcConnection().getAccountInfo(ownerUsdc, "confirmed").catch(() => null))
    ? []
    : [createAssociatedTokenAccountIdempotentInstruction(owner, ownerUsdc, owner, cfg.usdcMint, cfg.tokenProgram)];
  return [cu, ...ata, await methods().vaultWithdraw(raw6(amount)).accountsPartial(common).instruction()];
}

/** Ask the server to send exactly the LP account rent when the wallet cannot pay it (once per wallet). */
export async function ensureVaultRent(owner: string): Promise<void> {
  const r = await fetch("/api/rent/vault", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ owner }) });
  if (r.ok) return;
  const body = (await r.json().catch(() => ({}))) as { error?: string };
  // A wallet that already has SOL or an LP account is fine; only surface real blockers.
  if (r.status === 429 && /already got/.test(body.error ?? "")) return;
  throw new Error(body.error ?? "Could not prepare the vault deposit. Try again in a minute.");
}

/** Deposit USDC (dollars) or withdraw shares; returns the signature. Errors are one plain sentence. */
export async function vaultAction(kind: "deposit" | "withdraw", amount: number, acct: ActiveAccount): Promise<string> {
  if (!acct.address) throw new Error("Connect a wallet first.");
  try {
    // vault_deposit makes the depositor pay rent for the LP position account; a practice wallet holds no SOL.
    if (kind === "deposit") await ensureVaultRent(acct.address);
    const ixs = await build(kind, new PublicKey(acct.address), amount);
    return await sendViaRelay(ixs, acct);
  } catch (e) {
    throw new Error(explainError(e));
  }
}
