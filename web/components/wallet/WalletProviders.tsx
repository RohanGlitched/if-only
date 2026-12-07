"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { ConnectionProvider, WalletProvider, useWallet } from "@solana/wallet-adapter-react";
import { Keypair, type Transaction, type VersionedTransaction } from "@solana/web3.js";
import bs58 from "bs58";

const PRACTICE_KEY = "ifonly.practice.v1";
const ACTIVE_KEY = "ifonly.wallet.active";

export type WalletKind = "practice" | "wallet";

interface PracticeCtx {
  keypair: Keypair | null;
  create: () => Keypair;
  forget: () => void;
  exportSecret: () => string | null;
  ready: boolean;
}

const PracticeContext = createContext<PracticeCtx | null>(null);

function PracticeProvider({ children }: { children: React.ReactNode }) {
  const [keypair, setKeypair] = useState<Keypair | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(PRACTICE_KEY);
      if (raw) setKeypair(Keypair.fromSecretKey(bs58.decode(raw)));
    } catch {
      localStorage.removeItem(PRACTICE_KEY);
    }
    setReady(true);
  }, []);

  const create = useCallback(() => {
    const kp = Keypair.generate();
    localStorage.setItem(PRACTICE_KEY, bs58.encode(kp.secretKey));
    localStorage.setItem(ACTIVE_KEY, "practice");
    setKeypair(kp);
    window.dispatchEvent(new Event("ifonly:wallet"));
    return kp;
  }, []);

  const forget = useCallback(() => {
    localStorage.removeItem(PRACTICE_KEY);
    if (localStorage.getItem(ACTIVE_KEY) === "practice") localStorage.removeItem(ACTIVE_KEY);
    setKeypair(null);
    window.dispatchEvent(new Event("ifonly:wallet"));
  }, []);

  const exportSecret = useCallback(() => (keypair ? bs58.encode(keypair.secretKey) : null), [keypair]);

  const value = useMemo(() => ({ keypair, create, forget, exportSecret, ready }), [keypair, create, forget, exportSecret, ready]);
  return <PracticeContext.Provider value={value}>{children}</PracticeContext.Provider>;
}

export function usePractice(): PracticeCtx {
  const c = useContext(PracticeContext);
  if (!c) throw new Error("usePractice must be used inside WalletProviders");
  return c;
}

export function WalletProviders({ children }: { children: React.ReactNode }) {
  const endpoint = useMemo(() => {
    if (typeof window === "undefined") return "http://localhost/api/rpc/devnet";
    return `${window.location.origin}/api/rpc/devnet`;
  }, []);
  // Wallet Standard wallets (Solflare, Phantom, Backpack) register themselves; no adapters needed.
  const wallets = useMemo(() => [], []);
  return (
    <ConnectionProvider endpoint={endpoint} config={{ commitment: "confirmed" }}>
      <WalletProvider wallets={wallets} autoConnect localStorageKey="ifonly.wallet.name">
        <PracticeProvider>{children}</PracticeProvider>
      </WalletProvider>
    </ConnectionProvider>
  );
}

export type AnyTx = Transaction | VersionedTransaction;

export interface ActiveAccount {
  kind: WalletKind | null;
  address: string | null;
  /** display name: "Practice wallet", "Solflare" */
  label: string;
  icon?: string;
  connecting: boolean;
  /** partial-sign as the owner; the relayer adds the fee payer signature */
  signTransaction: (<T extends AnyTx>(tx: T) => Promise<T>) | null;
  disconnect: () => void;
}

/** The one account the app acts for: an installed wallet when connected, else the practice wallet. */
export function useActiveAccount(): ActiveAccount {
  const practice = usePractice();
  const wallet = useWallet();
  const [pref, setPref] = useState<string | null>(null);

  useEffect(() => {
    const read = () => setPref(localStorage.getItem(ACTIVE_KEY));
    read();
    window.addEventListener("ifonly:wallet", read);
    window.addEventListener("storage", read);
    return () => {
      window.removeEventListener("ifonly:wallet", read);
      window.removeEventListener("storage", read);
    };
  }, []);

  const useWalletFirst = wallet.connected && wallet.publicKey && pref !== "practice";

  if (useWalletFirst && wallet.publicKey) {
    return {
      kind: "wallet",
      address: wallet.publicKey.toBase58(),
      label: wallet.wallet?.adapter.name ?? "Wallet",
      icon: wallet.wallet?.adapter.icon,
      connecting: wallet.connecting,
      signTransaction: wallet.signTransaction ? (tx) => wallet.signTransaction!(tx) : null,
      disconnect: () => {
        wallet.disconnect().catch(() => {});
      },
    };
  }
  if (practice.keypair) {
    const kp = practice.keypair;
    return {
      kind: "practice",
      address: kp.publicKey.toBase58(),
      label: "Practice wallet",
      connecting: false,
      signTransaction: async (tx) => {
        if ("version" in tx) tx.sign([kp]);
        else tx.partialSign(kp);
        return tx;
      },
      disconnect: () => {
        localStorage.removeItem(ACTIVE_KEY);
        window.dispatchEvent(new Event("ifonly:wallet"));
      },
    };
  }
  return {
    kind: null,
    address: null,
    label: "",
    connecting: wallet.connecting,
    signTransaction: null,
    disconnect: () => {},
  };
}

export function setActivePreference(kind: WalletKind) {
  localStorage.setItem(ACTIVE_KEY, kind === "practice" ? "practice" : "wallet");
  window.dispatchEvent(new Event("ifonly:wallet"));
}
