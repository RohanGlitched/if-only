"use client";

import { BN } from "@coral-xyz/anchor";
import { ComputeBudgetProgram, PublicKey, SystemProgram, type TransactionInstruction } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import type { Action } from "./useTrader";
import {
  accounts,
  accountExists,
  accountPda,
  chainConfig,
  configPda,
  escrowPda,
  eventPda,
  fetchEventLite,
  methods,
  oraclePrice,
  priceAccounts,
} from "./program";
import { REALITY_ID } from "./programInfo";
import idl from "@/lib/idl/if_only.json";
import type { ChainEventLite } from "./program";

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

/** Program v3 instructions in the bundled IDL (open_account_v2, land_v2, trade_v2): the relayer pays rent. */
const HAS_V3 = (idl as { instructions: { name: string }[] }).instructions.some((i) => i.name === "open_account_v2");
/** Program v4 (sweep_rent in the IDL): a landing with no positions pays the winning dollars to the owner's own USDC. */
const HAS_V4 = (idl as { instructions: { name: string }[] }).instructions.some((i) => i.name === "sweep_rent");

/**
 * Worst acceptable fill for trade_v2: the program's fill at the current skew and oracle price, moved by the user's
 * slippage tolerance (up for a buy, down for a sell). A front-run cannot fill the trade past it.
 */
async function worstPrice(ev: ChainEventLite, world: number, m: number, size: BN, slipBps: number): Promise<BN> {
  const q = BigInt(size.toString());
  const S = await oraclePrice(ev.assetIds[m]);
  const { skewScale, skew } = ev.markets[m];
  // BigInt() rather than literals: the web build targets ES2017.
  const [B0, B2, BPS] = [BigInt(0), BigInt(2), BigInt(10_000)];
  const ss2 = B2 * skewScale;
  const fill = (S * (ss2 + B2 * skew[world] + q)) / ss2;
  const t = BigInt(Math.max(1, Math.min(5_000, Math.round(slipBps))));
  const w = q > B0 ? (fill * (BPS + t) + BPS - BigInt(1)) / BPS : (fill * (BPS - t)) / BPS;
  return new BN((w > B0 ? w : B0).toString());
}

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
    // The owner cranks its own landing. v3 (land_v2): the relayer pays the Reality account's rent if one is new,
    // and is recorded as its rent payer, so the rent goes back to the relayer, never to the wallet.
    // v1 fallback: the owner pays that rent.
    const relayer = HAS_V3 ? await relayerPubkey() : null;
    const base = relayer ? methods().landV2() : methods().land();
    // v4 cash landing: with no positions in the winning world and a positive balance, the owner's USDC account goes
    // first in the remaining accounts and the dollars are paid straight to the wallet (no Reality account, no rent).
    let cash = false;
    if (HAS_V4 && ev.status !== 0) {
      const wa = await accounts().worldAccount.fetchNullable(acct).catch(() => null);
      const w = ev.outcome === 1 ? 1 : 0;
      if (wa && !wa.landed) {
        const bal = BigInt(String(wa.bal[w]));
        const pos = (wa.pos[w] as { size: { toString(): string } }[]).slice(0, ev.nMarkets);
        cash = bal > BigInt(0) && pos.every((p) => BigInt(p.size.toString()) === BigInt(0));
      }
    }
    const rem = cash
      ? [{ pubkey: ownerUsdc, isSigner: false, isWritable: true }]
      : // Reality's prices, read-only, for the landing guards; v3: a creator-funded event's own prices (cash settlement)
        await priceAccounts(ev.creatorFunded ? ev : await fetchEventLite(REALITY_ID), false);
    const ix: TransactionInstruction = await base
      .accountsPartial({
        cranker: owner,
        ...(relayer ? { payer: relayer } : {}),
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
      .remainingAccounts(rem)
      .instruction();
    // the wallet's USDC account must exist to be paid; the relayer creates it if it does not (idempotent)
    if (cash && relayer) return [cu(400_000), createAssociatedTokenAccountIdempotentInstruction(relayer, ownerUsdc, owner, cfg.usdcMint, cfg.tokenProgram), ix];
    return [cu(400_000), ix];
  }

  if (!(await accountExists(acct))) {
    // v3: the relayer pays the rent (open_account_v2) and only the relayer gets it back when the account closes,
    // so a wallet with no SOL can trade and the rent cannot be farmed. v1 fallback: the owner pays.
    const relayer = HAS_V3 ? await relayerPubkey() : null;
    ixs.push(
      relayer
        ? await methods()
            .openAccountV2()
            .accountsPartial({ owner, payer: relayer, event: eventPda(eventId), acct, systemProgram: SystemProgram.programId })
            .instruction()
        : await methods()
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
    case "bet": {
      // one transaction: split USDC into YES$ and NO$, then swap the other world's half for the side bet on
      if (!(a.usd > 0)) throw new Error("Enter an amount above zero.");
      const dir = a.dir === "noToYes" ? 0 : 1;
      ixs.unshift(cu(600_000));
      ixs.push(await methods().split(to6(a.usd)).accountsPartial(moveAccounts).instruction());
      ixs.push(
        await methods()
          .swap(dir, to6(a.usd), to6(Math.max(0, a.minOut)))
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
      // v3: trade_v2 bounds the fill by a worst price quoted now, so a front-run cannot move it.
      const m = HAS_V3
        ? methods().tradeV2(a.world, a.marketIdx, size, await worstPrice(ev, a.world, a.marketIdx, size, slip))
        : methods().trade(a.world, a.marketIdx, size, slip);
      ixs.push(
        await m
          .accountsPartial({ owner, config: configPda(), event: eventPda(eventId), acct })
          .remainingAccounts(await priceAccounts(ev))
          .instruction(),
      );
      return ixs;
    }
  }
  throw new Error("That action is not supported.");
}
