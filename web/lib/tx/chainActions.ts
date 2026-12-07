"use client";

import { PublicKey, Transaction, type TransactionInstruction } from "@solana/web3.js";
import type { ActiveAccount } from "@/components/wallet/WalletProviders";
import type { Action } from "./useTrader";
import { buildInstructions } from "./instructions";
import { explainError } from "./errors";

interface RelayInfo {
  feePayer: string;
  blockhash: string;
  lastValidBlockHeight: number;
}

/** Ask the relayer for its fee payer and a fresh blockhash, sign as owner, and let it co-sign and send. */
export async function sendViaRelay(ixs: TransactionInstruction[], acct: ActiveAccount): Promise<string> {
  if (!acct.signTransaction || !acct.address) throw new Error("Connect a wallet first.");
  const infoRes = await fetch("/api/relay", { cache: "no-store" });
  if (!infoRes.ok) throw new Error("The fee relayer is not available right now. Try again in a minute.");
  const info = (await infoRes.json()) as RelayInfo;
  const tx = new Transaction({ feePayer: new PublicKey(info.feePayer), blockhash: info.blockhash, lastValidBlockHeight: info.lastValidBlockHeight });
  tx.add(...ixs);
  let signed: Transaction;
  try {
    signed = await acct.signTransaction(tx);
  } catch {
    throw new Error("The wallet did not sign. Nothing was sent.");
  }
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
  async run(a: Action, acct: ActiveAccount): Promise<{ sig: string; notice?: string }> {
    if (a.kind === "faucet") {
      const res = await fetch("/api/faucet", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ owner: acct.address }),
      });
      const j = (await res.json().catch(() => ({}))) as { signature?: string; error?: string; notice?: string };
      if (!res.ok || !j.signature) throw new Error(j.error ?? "The faucet could not send practice USDC right now.");
      return { sig: j.signature, notice: j.notice };
    }
    try {
      const ixs = await buildInstructions(a, acct.address!);
      return { sig: await sendViaRelay(ixs, acct) };
    } catch (e) {
      throw new Error(explainError(e));
    }
  },
};
