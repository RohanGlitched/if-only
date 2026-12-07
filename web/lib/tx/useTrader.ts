"use client";

import { useCallback, useEffect, useState } from "react";
import { useData } from "@/components/data/DataProvider";
import { useActiveAccount } from "@/components/wallet/WalletProviders";
import { useToast, explorerTx } from "@/components/ui/Toast";
import type { World, WorldAccount } from "@/lib/data/types";
import * as preview from "./previewLedger";

export interface UserState {
  usdc: number;
  accounts: WorldAccount[];
  loading: boolean;
}

/** The connected user's USDC and world accounts. */
export function useUserState(): UserState {
  const { mode, snapshot } = useData();
  const acct = useActiveAccount();
  const [state, setState] = useState<UserState>({ usdc: 0, accounts: [], loading: true });
  const owner = acct.address;

  useEffect(() => {
    if (!owner) {
      setState({ usdc: 0, accounts: [], loading: false });
      return;
    }
    if (mode === "mock") {
      const read = () => {
        const l = preview.loadLedger(owner);
        setState({ usdc: l.usdc, accounts: Object.values(l.accounts), loading: false });
      };
      read();
      window.addEventListener("ifonly:ledger", read);
      return () => window.removeEventListener("ifonly:ledger", read);
    }
    let stop = false;
    const load = async () => {
      try {
        const res = await fetch(`/api/account?owner=${owner}`, { cache: "no-store" });
        if (!res.ok) throw new Error();
        const j = (await res.json()) as { usdc: number; accounts: WorldAccount[] };
        if (!stop) setState({ usdc: j.usdc, accounts: j.accounts, loading: false });
      } catch {
        if (!stop) setState((s) => ({ ...s, loading: false }));
      }
    };
    load();
    const onTx = () => load();
    window.addEventListener("ifonly:ledger", onTx);
    const id = setInterval(load, 4000);
    return () => {
      stop = true;
      clearInterval(id);
      window.removeEventListener("ifonly:ledger", onTx);
    };
    // snapshot.now changes every poll; re-reading on it keeps balances fresh in chain mode
  }, [owner, mode, snapshot?.slot]);

  return state;
}

export type Action =
  | { kind: "faucet" }
  | { kind: "split"; eventId: number; usd: number }
  | { kind: "merge"; eventId: number; usd: number }
  | { kind: "swap"; eventId: number; dir: "noToYes" | "yesToNo"; amountIn: number; minOut: number }
  | { kind: "trade"; eventId: number; world: World; marketIdx: number; size: number; maxSlippageBps: number }
  | { kind: "land"; eventId: number };

export interface ActionCopy {
  pending: string;
  done: string;
}

/** Runs actions for the active account with toasts. Returns the signature or null. */
export function useTrader() {
  const { mode, snapshot } = useData();
  const acct = useActiveAccount();
  const { toast, update } = useToast();
  const [busy, setBusy] = useState<string | null>(null);

  const run = useCallback(
    async (a: Action, copy: ActionCopy): Promise<string | null> => {
      if (!acct.address) {
        toast({ tone: "info", title: "Connect a wallet first", body: "Use the practice wallet to start in one click." });
        window.dispatchEvent(new Event("ifonly:open-wallet"));
        return null;
      }
      if (!snapshot) return null;
      setBusy(a.kind);
      const id = toast({ tone: "pending", title: copy.pending });
      try {
        let sig: string;
        if (mode === "mock") {
          await new Promise((r) => setTimeout(r, 380));
          const o = acct.address;
          if (a.kind === "faucet") sig = preview.previewFaucet(o).sig;
          else if (a.kind === "split") sig = preview.previewSplit(o, snapshot, a.eventId, a.usd).sig;
          else if (a.kind === "merge") sig = preview.previewMerge(o, snapshot, a.eventId, a.usd).sig;
          else if (a.kind === "swap") sig = preview.previewSwap(o, snapshot, a.eventId, a.dir, a.amountIn).sig;
          else if (a.kind === "trade") sig = preview.previewTrade(o, snapshot, a.eventId, a.world, a.marketIdx, a.size).sig;
          else sig = preview.previewLand(o, snapshot, a.eventId).sig;
          update(id, { tone: "success", title: copy.done, body: "Preview data: nothing was sent to a chain." });
        } else {
          // loaded on demand: keeps Anchor out of the server render
          const { chainActions } = await import("./chainActions");
          const res = await chainActions.run(a, acct);
          sig = res.sig;
          update(id, { tone: "success", title: copy.done, href: explorerTx(sig), ...(res.notice ? { body: res.notice, duration: 10_000 } : {}) });
          window.dispatchEvent(new CustomEvent("ifonly:ledger"));
        }
        return sig;
      } catch (e) {
        const msg = e instanceof Error ? e.message : "Something went wrong. Try again.";
        update(id, { tone: "error", title: `${copy.pending.replace(/…$/, "")} did not go through`, body: msg });
        return null;
      } finally {
        setBusy(null);
      }
    },
    [acct, snapshot, mode, toast, update],
  );

  return { run, busy, account: acct };
}
