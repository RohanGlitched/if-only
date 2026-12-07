"use client";

import { PublicKey, Transaction, type TransactionInstruction } from "@solana/web3.js";
import type { ActiveAccount } from "@/components/wallet/WalletProviders";
import { CancelledError, RateLimitedError, type Action } from "./useTrader";
import { buildInstructions } from "./instructions";
import { explainError } from "./errors";
import { RELAYER_PAYS_RENT } from "@/lib/data/rent";

interface RelayInfo {
  feePayer: string;
  blockhash: string;
  lastValidBlockHeight: number;
}

const REJECTED = /User rejected|rejected the request|declined|cancel|denied|aborted|closed the (popup|window)|4001/i;

/**
 * Ask the relayer for its fee payer and a fresh blockhash, sign as owner, and let it co-sign and send.
 * `onSigned` runs once the wallet has signed, so the UI can move from "Approve in …" to "Confirming…".
 */
export async function sendViaRelay(ixs: TransactionInstruction[], acct: ActiveAccount, onSigned?: () => void): Promise<string> {
  if (!acct.signTransaction || !acct.address) throw new Error("Connect a wallet first.");
  const infoRes = await fetch("/api/relay", { cache: "no-store" });
  if (!infoRes.ok) throw new Error("The fee relayer is not available right now. Try again in a minute.");
  const info = (await infoRes.json()) as RelayInfo;
  const tx = new Transaction({ feePayer: new PublicKey(info.feePayer), blockhash: info.blockhash, lastValidBlockHeight: info.lastValidBlockHeight });
  tx.add(...ixs);
  let signed: Transaction;
  try {
    signed = await acct.signTransaction(tx);
  } catch (e) {
    const text = e instanceof Error ? `${e.name} ${e.message}` : String(e);
    if (acct.kind === "wallet" && (REJECTED.test(text) || /WalletSignTransactionError/.test(text))) throw new CancelledError(acct.label);
    throw new Error(`${acct.label} could not sign this transaction. Nothing was sent.`);
  }
  onSigned?.();
  const raw = signed.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64");
  const res = await fetch("/api/relay", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ tx: raw }),
  });
  const j = (await res.json().catch(() => ({}))) as { signature?: string; error?: string };
  if (!res.ok || !j.signature) throw new Error(j.error ? explainError(j.error) : "The relayer could not send this transaction.");
  return j.signature;
}

export const chainActions = {
  /** Returns the signature, plus a plain notice when something optional was skipped (e.g. the faucet's rent top-up). */
  async run(a: Action, acct: ActiveAccount, onSigned?: () => void): Promise<{ sig: string; notice?: string; usdc?: number }> {
    if (a.kind === "faucet") {
      const res = await fetch("/api/faucet", {
        method: "POST",
        headers: { "content-type": "application/json" },
        // v3: the relayer pays world-account rent (open_account_v2), so the wallet needs no devnet SOL top-up.
        body: JSON.stringify({ owner: acct.address, rent: !RELAYER_PAYS_RENT }),
      });
      const j = (await res.json().catch(() => ({}))) as { signature?: string; error?: string; notice?: string; usdc?: number | null; retryAfter?: number };
      if (res.status === 429) throw new RateLimitedError(j.error ?? "The faucet is resting for a few minutes.", Number(j.retryAfter ?? res.headers.get("retry-after") ?? 0) || 0);
      if (!res.ok || !j.signature) throw new Error(j.error ?? "The faucet could not send practice USDC right now.");
      return { sig: j.signature, notice: j.notice, usdc: typeof j.usdc === "number" ? j.usdc : undefined };
    }
    try {
      const ixs = await buildInstructions(a, acct.address!);
      return { sig: await sendViaRelay(ixs, acct, onSigned) };
    } catch (e) {
      if (e instanceof CancelledError) throw e;
      throw new Error(explainError(e));
    }
  },
};
