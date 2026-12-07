"use client";

/**
 * Can this wallet pay the rent for a new world account? Program v1's open_account makes the owner pay it, so a
 * wallet with no devnet SOL cannot open its first account in an event. Once the IDL has open_account_v2 (the
 * relayer pays the rent), this always says yes.
 */
import { useEffect, useState } from "react";
import { RELAYER_PAYS_RENT, WORLD_ACCOUNT_RENT_LAMPORTS } from "@/lib/data/rent";

export { RELAYER_PAYS_RENT, WORLD_ACCOUNT_RENT_LAMPORTS };

async function rpc<R>(method: string, params: unknown[]): Promise<R | null> {
  try {
    const r = await fetch("/api/rpc/devnet", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    const j = (await r.json()) as { result?: R };
    return j.result ?? null;
  } catch {
    return null;
  }
}

export interface RentCheck {
  /** true when opening a new account here would fail for want of SOL */
  short: boolean;
  lamports: number | null;
  need: number;
}

/**
 * Re-checks when the owner, the need for a new account or `nonce` changes (pass something that changes after
 * a faucet call). Unknown balances count as enough, so a slow RPC never blocks a trade.
 */
export function useRentCheck(owner: string | null, needsAccount: boolean, nonce: unknown): RentCheck {
  const [lamports, setLamports] = useState<number | null>(null);
  const active = !!owner && needsAccount && !RELAYER_PAYS_RENT;
  useEffect(() => {
    if (!active || !owner) return;
    let stop = false;
    const read = () =>
      rpc<{ value: number }>("getBalance", [owner, { commitment: "confirmed" }]).then((r) => {
        if (!stop && r && typeof r.value === "number") setLamports(r.value);
      });
    read();
    const id = setInterval(read, 8000);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, [active, owner, nonce]);
  const need = WORLD_ACCOUNT_RENT_LAMPORTS;
  return { short: active && lamports !== null && lamports < need, lamports: active ? lamports : null, need };
}
