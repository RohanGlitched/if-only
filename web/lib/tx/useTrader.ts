"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useData } from "@/components/data/DataProvider";
import { useActiveAccount } from "@/components/wallet/WalletProviders";
import { useToast, explorerTx } from "@/components/ui/Toast";
import type { World, WorldAccount } from "@/lib/data/types";
import * as preview from "./previewLedger";
import type { ProgramEvent } from "./events";

export interface UserState {
  usdc: number;
  accounts: WorldAccount[];
  loading: boolean;
}

const EMPTY: UserState = { usdc: 0, accounts: [], loading: false };
const LOADING: UserState = { usdc: 0, accounts: [], loading: true };

/**
 * One shared reader of /api/account per owner: every component that shows balances subscribes to it,
 * so a page polls once every 4 s instead of once per component.
 */
const store = {
  owner: null as string | null,
  state: LOADING as UserState,
  listeners: new Set<() => void>(),
  timer: null as ReturnType<typeof setInterval> | null,
  seq: 0,
  set(s: UserState) {
    this.state = s;
    this.listeners.forEach((l) => l());
  },
  async load(owner: string) {
    const my = ++this.seq;
    try {
      const res = await fetch(`/api/account?owner=${owner}`, { cache: "no-store" });
      if (!res.ok) throw new Error();
      const j = (await res.json()) as { usdc: number; accounts: WorldAccount[] };
      if (this.owner === owner && my === this.seq) this.set({ usdc: j.usdc, accounts: j.accounts, loading: false });
    } catch {
      if (this.owner === owner && this.state.loading) this.set({ ...this.state, loading: false });
    }
  },
  start(owner: string) {
    if (this.owner !== owner) {
      this.owner = owner;
      this.set(LOADING);
      if (this.timer) clearInterval(this.timer);
      this.timer = null;
    }
    if (!this.timer) {
      this.load(owner);
      this.timer = setInterval(() => document.visibilityState !== "hidden" && this.owner && this.load(this.owner), 4000);
    }
  },
  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  },
};

/** Re-read balances now and again shortly after (devnet reads can trail a confirmation by a moment). */
export function refreshUserState() {
  const o = store.owner;
  if (!o) return;
  store.load(o);
  setTimeout(() => store.owner === o && store.load(o), 1500);
  setTimeout(() => store.owner === o && store.load(o), 4500);
}

/** Sets the USDC balance right away from a known answer (the faucet returns the new balance). */
export function setKnownUsdc(owner: string, usdc: number) {
  if (store.owner === owner) store.set({ ...store.state, usdc, loading: false });
}

function useChainUserState(owner: string | null, enabled: boolean): UserState {
  const subscribe = useCallback(
    (l: () => void) => {
      if (!owner || !enabled) return () => {};
      store.listeners.add(l);
      store.start(owner);
      const onTx = () => refreshUserState();
      window.addEventListener("ifonly:ledger", onTx);
      return () => {
        store.listeners.delete(l);
        window.removeEventListener("ifonly:ledger", onTx);
        if (store.listeners.size === 0) store.stop();
      };
    },
    [owner, enabled],
  );
  const get = useCallback(() => (owner && enabled && store.owner === owner ? store.state : owner && enabled ? LOADING : EMPTY), [owner, enabled]);
  return useSyncExternalStore(subscribe, get, () => EMPTY);
}

/** The connected user's USDC and world accounts. */
export function useUserState(): UserState {
  const { mode } = useData();
  const acct = useActiveAccount();
  const owner = acct.address;
  const chain = useChainUserState(owner, mode !== "mock");
  const [mock, setMock] = useState<UserState>(EMPTY);

  useEffect(() => {
    if (mode !== "mock" || !owner) return;
    const read = () => {
      const l = preview.loadLedger(owner);
      setMock({ usdc: l.usdc, accounts: Object.values(l.accounts), loading: false });
    };
    read();
    window.addEventListener("ifonly:ledger", read);
    return () => window.removeEventListener("ifonly:ledger", read);
  }, [owner, mode]);

  if (!owner) return EMPTY;
  return mode === "mock" ? mock : chain;
}

export type Action =
  | { kind: "faucet" }
  | { kind: "split"; eventId: number; usd: number }
  | { kind: "merge"; eventId: number; usd: number }
  | { kind: "swap"; eventId: number; dir: "noToYes" | "yesToNo"; amountIn: number; minOut: number }
  /** split `usd` and swap the other half in one transaction: a bet straight from USDC */
  | { kind: "bet"; eventId: number; dir: "noToYes" | "yesToNo"; usd: number; minOut: number }
  | { kind: "trade"; eventId: number; world: World; marketIdx: number; size: number; maxSlippageBps: number }
  | { kind: "land"; eventId: number };

export interface ActionCopy {
  pending: string;
  done: string;
  /** Optional detail from the transaction's program events, e.g. realized P&L of a close. */
  describe?: (events: ProgramEvent[]) => string | null;
}

/** Thrown when the user cancels in their wallet: shown neutrally, never as a failure. */
export class CancelledError extends Error {
  constructor(public wallet: string) {
    super(`Cancelled in ${wallet}. Nothing was sent.`);
    this.name = "CancelledError";
  }
}

/** Thrown when the faucet's hourly or per-wallet limit is used up: a wait, not a failure. */
export class RateLimitedError extends Error {
  constructor(
    message: string,
    public retryAfterS: number,
  ) {
    super(message);
    this.name = "RateLimitedError";
  }
}

/** When the faucet answers again for this browser (ms since epoch), shared by every faucet button on the page. */
const faucetWait = {
  until: 0,
  listeners: new Set<() => void>(),
  set(untilMs: number) {
    this.until = untilMs;
    try {
      sessionStorage.setItem("ifonly:faucet-until", String(untilMs));
    } catch {}
    this.listeners.forEach((l) => l());
  },
  load() {
    try {
      const v = Number(sessionStorage.getItem("ifonly:faucet-until") ?? 0);
      if (v > this.until) this.until = v;
    } catch {}
    return this.until;
  },
};

/** Seconds until the faucet can be asked again (0 when it can), ticking once a second. */
export function useFaucetCooldown(): number {
  const [left, setLeft] = useState(0);
  useEffect(() => {
    const tick = () => setLeft(Math.max(0, Math.ceil((faucetWait.load() - Date.now()) / 1000)));
    tick();
    faucetWait.listeners.add(tick);
    const id = setInterval(tick, 1000);
    return () => {
      faucetWait.listeners.delete(tick);
      clearInterval(id);
    };
  }, []);
  return left;
}

/** "23:00" for a faucet countdown. */
export function waitClock(s: number): string {
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
}

/** Runs actions for the active account with toasts. Returns the signature or null. */
export function useTrader() {
  const { mode, snapshot } = useData();
  const acct = useActiveAccount();
  const { toast, update } = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const again = useRef<((a: Action, copy: ActionCopy) => Promise<string | null>) | null>(null);

  const run = useCallback(
    async (a: Action, copy: ActionCopy): Promise<string | null> => {
      if (!acct.address) {
        toast({ tone: "info", title: "Connect a wallet first", body: "Use the practice wallet to start in one click." });
        window.dispatchEvent(new Event("ifonly:open-wallet"));
        return null;
      }
      if (!snapshot) return null;
      setBusy(a.kind);
      const external = acct.kind === "wallet" && a.kind !== "faucet";
      const id = toast(external ? { tone: "pending", title: `Approve in ${acct.label}…`, body: copy.pending.replace(/…$/, "") } : { tone: "pending", title: copy.pending });
      const retry = () => {
        again.current?.(a, copy);
      };
      try {
        let sig: string;
        if (mode === "mock") {
          await new Promise((r) => setTimeout(r, 380));
          const o = acct.address;
          if (a.kind === "faucet") sig = preview.previewFaucet(o).sig;
          else if (a.kind === "split") sig = preview.previewSplit(o, snapshot, a.eventId, a.usd).sig;
          else if (a.kind === "merge") sig = preview.previewMerge(o, snapshot, a.eventId, a.usd).sig;
          else if (a.kind === "swap") sig = preview.previewSwap(o, snapshot, a.eventId, a.dir, a.amountIn).sig;
          else if (a.kind === "bet") {
            preview.previewSplit(o, snapshot, a.eventId, a.usd);
            sig = preview.previewSwap(o, snapshot, a.eventId, a.dir, a.usd).sig;
          }
          else if (a.kind === "trade") sig = preview.previewTrade(o, snapshot, a.eventId, a.world, a.marketIdx, a.size).sig;
          else sig = preview.previewLand(o, snapshot, a.eventId).sig;
          update(id, { tone: "success", title: copy.done, body: "Preview data: nothing was sent to a chain." });
        } else {
          // loaded on demand: keeps Anchor out of the server render
          const { chainActions } = await import("./chainActions");
          const res = await chainActions.run(a, acct, () => update(id, { tone: "pending", title: "Confirming on Solana…", body: copy.pending.replace(/…$/, "") }));
          sig = res.sig;
          if (a.kind === "faucet" && typeof res.usdc === "number") setKnownUsdc(acct.address, res.usdc);
          update(id, { tone: "success", title: copy.done, href: explorerTx(sig), ...(res.notice ? { body: res.notice, duration: 10_000 } : {}) });
          window.dispatchEvent(new CustomEvent("ifonly:ledger"));
          if (copy.describe) {
            const { txEvents } = await import("./events");
            txEvents(sig)
              .then((evs) => {
                const body = copy.describe!(evs);
                if (body) update(id, { tone: "success", title: copy.done, body, href: explorerTx(sig), duration: 9000 });
              })
              .catch(() => {});
          }
        }
        return sig;
      } catch (e) {
        if (e instanceof CancelledError || (e instanceof Error && e.name === "CancelledError")) {
          update(id, { tone: "info", title: `Cancelled in ${acct.label}`, body: "Nothing was sent." });
          return null;
        }
        if (e instanceof RateLimitedError || (e instanceof Error && e.name === "RateLimitedError")) {
          const wait = (e as RateLimitedError).retryAfterS ?? 0;
          if (wait > 0) faucetWait.set(Date.now() + wait * 1000);
          const mins = Math.max(1, Math.ceil(wait / 60));
          update(id, { tone: "info", title: wait > 0 ? `Practice USDC resets in ${mins} min` : "Practice USDC is resting", body: e.message, duration: 10_000 });
          return null;
        }
        const msg = e instanceof Error ? e.message : "Something went wrong. Try again.";
        const limited = /in \d+ min|resets in|hourly/i.test(msg);
        update(id, {
          tone: "error",
          title: `${copy.pending.replace(/…$/, "")} did not go through`,
          body: msg,
          duration: 12_000,
          ...(limited ? {} : { action: { label: "Try again", onClick: retry } }),
        });
        return null;
      } finally {
        setBusy(null);
      }
    },
    [acct, snapshot, mode, toast, update],
  );

  useEffect(() => {
    again.current = run;
  }, [run]);

  return { run, busy, account: acct };
}
