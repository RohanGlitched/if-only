"use client";

/**
 * LP deposit and withdraw through the practice wallet (or any wallet) and the fee relayer.
 * Mirrors sdk/src/client.ts vaultDepositIx / vaultWithdrawIx with the web's bundled IDL.
 */
import { BN } from "@coral-xyz/anchor";
import { ComputeBudgetProgram, PublicKey, SystemProgram, type TransactionInstruction } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import type { ActiveAccount } from "@/components/wallet/WalletProviders";
import { accounts, chainConfig, configPda, methods, vaultPda } from "@/lib/tx/program";
import { PROGRAM_ID } from "@/lib/tx/programInfo";
import { relayerPubkey } from "@/lib/tx/instructions";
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
  const relayer = await relayerPubkey();
  return [
    cu,
    createAssociatedTokenAccountIdempotentInstruction(relayer, ownerUsdc, owner, cfg.usdcMint, cfg.tokenProgram),
    await methods().vaultWithdraw(raw6(amount)).accountsPartial(common).instruction(),
  ];
}

/** Deposit USDC (dollars) or withdraw shares; returns the signature. Errors are one plain sentence. */
export async function vaultAction(kind: "deposit" | "withdraw", amount: number, acct: ActiveAccount): Promise<string> {
  if (!acct.address) throw new Error("Connect a wallet first.");
  try {
    const ixs = await build(kind, new PublicKey(acct.address), amount);
    return await sendViaRelay(ixs, acct);
  } catch (e) {
    throw new Error(explainError(e));
  }
}
