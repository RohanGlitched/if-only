"use client";

import { BN } from "@coral-xyz/anchor";
import { ComputeBudgetProgram, PublicKey, SystemProgram, type TransactionInstruction } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import type { Action } from "./useTrader";
import {
  accountExists,
  accountPda,
  chainConfig,
  configPda,
  escrowPda,
  eventPda,
  fetchEventLite,
  methods,
  priceAccounts,
} from "./program";
import { REALITY_ID } from "./programInfo";

/** Dollars or asset units to the program's 6-decimal integers. */
export function to6(v: number): BN {
  if (!Number.isFinite(v)) throw new Error("Enter a valid number.");
  return new BN(Math.round(v * 1_000_000).toString());
}

let relayerCache: PublicKey | null = null;

/** The relayer's public key; it pays fees and rent for new accounts. */
export async function relayerPubkey(): Promise<PublicKey> {
  if (relayerCache) return relayerCache;
  const res = await fetch("/api/relay", { cache: "no-store" });
  const j = (await res.json().catch(() => ({}))) as { feePayer?: string; error?: string };
  if (!res.ok || !j.feePayer) throw new Error(j.error ?? "The fee relayer is not available right now. Try again in a minute.");
  relayerCache = new PublicKey(j.feePayer);
  return relayerCache;
}

const cu = (units: number) => ComputeBudgetProgram.setComputeUnitLimit({ units });

/**
 * Instructions for one user action, in order. The relayer is the fee payer (set by sendViaRelay);
 * the owner signs. Prepends open_account when the owner's world account for the event is missing,
 * and creates the owner's Token-2022 USDC account when USDC moves.
 */
export async function buildInstructions(a: Action, ownerStr: string): Promise<TransactionInstruction[]> {
  if (a.kind === "faucet") throw new Error("The faucet is served by /api/faucet.");
  const owner = new PublicKey(ownerStr);
  const [cfg, ev] = await Promise.all([chainConfig(), fetchEventLite(a.eventId)]);
  const eventId = ev.id;
  const acct = accountPda(eventId, owner);
  const ixs: TransactionInstruction[] = [];

  const ownerUsdc = getAssociatedTokenAddressSync(cfg.usdcMint, owner, true, cfg.tokenProgram);
  const moveAccounts = {
    owner,
    config: configPda(),
    event: eventPda(eventId),
    acct,
    escrow: escrowPda(eventId),
    ownerUsdc,
    usdcMint: cfg.usdcMint,
    tokenProgram: cfg.tokenProgram,
  };

  if (a.kind === "land") {
    // Permissionless crank run by the owner: the owner pays rent if its Reality account is new.
    // The relayer only pays the fee; it is never an account in our instructions.
    const ix: TransactionInstruction = await methods()
      .land()
      .accountsPartial({
        cranker: owner,
        config: configPda(),
        event: eventPda(eventId),
        acct,
        owner,
        reality: eventPda(REALITY_ID),
        realityAcct: accountPda(REALITY_ID, owner),
        escrow: escrowPda(eventId),
        realityEscrow: escrowPda(REALITY_ID),
        usdcMint: cfg.usdcMint,
        tokenProgram: cfg.tokenProgram,
        systemProgram: SystemProgram.programId,
      })
      // v2: Reality's prices, read-only, for the landing guards (ignored by older deployments)
      .remainingAccounts(await priceAccounts(await fetchEventLite(REALITY_ID), false))
      .instruction();
    return [cu(400_000), ix];
  }

  if (!(await accountExists(acct))) {
    ixs.push(
      await methods()
        .openAccount()
        .accountsPartial({ owner, event: eventPda(eventId), acct, systemProgram: SystemProgram.programId })
        .instruction(),
    );
  }

  switch (a.kind) {
    case "split": {
      if (!(a.usd > 0)) throw new Error("Enter an amount above zero.");
      ixs.push(await methods().split(to6(a.usd)).accountsPartial(moveAccounts).instruction());
      return ixs;
    }
    case "merge": {
      if (!(a.usd > 0)) throw new Error("Enter an amount above zero.");
      const relayer = await relayerPubkey();
      ixs.unshift(createAssociatedTokenAccountIdempotentInstruction(relayer, ownerUsdc, owner, cfg.usdcMint, cfg.tokenProgram));
      ixs.unshift(cu(400_000));
      ixs.push(
        await methods()
          .merge(to6(a.usd))
          .accountsPartial(moveAccounts)
          .remainingAccounts(await priceAccounts(ev))
          .instruction(),
      );
      return ixs;
    }
    case "swap": {
      if (!(a.amountIn > 0)) throw new Error("Enter an amount above zero.");
      const dir = a.dir === "noToYes" ? 0 : 1;
      const minOut = to6(Math.max(0, a.minOut));
      ixs.unshift(cu(600_000));
      ixs.push(
        await methods()
          .swap(dir, to6(a.amountIn), minOut)
          .accountsPartial({ owner, config: configPda(), event: eventPda(eventId), acct })
          .remainingAccounts(await priceAccounts(ev))
          .instruction(),
      );
      return ixs;
    }
    case "trade": {
      const size = to6(a.size);
      if (size.isZero()) throw new Error("Enter a size above zero.");
      if (a.marketIdx < 0 || a.marketIdx >= ev.nMarkets) throw new Error("That market does not exist in this event.");
      const slip = Math.max(1, Math.min(65_535, Math.round(a.maxSlippageBps)));
      ixs.unshift(cu(500_000));
      ixs.push(
        await methods()
          .trade(a.world, a.marketIdx, size, slip)
          .accountsPartial({ owner, config: configPda(), event: eventPda(eventId), acct })
          .remainingAccounts(await priceAccounts(ev))
          .instruction(),
      );
      return ixs;
    }
  }
  throw new Error("That action is not supported.");
}
