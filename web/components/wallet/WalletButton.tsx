"use client";

import { useEffect, useRef, useState } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import { WalletReadyState, type WalletName } from "@solana/wallet-adapter-base";
import { usePractice, useActiveAccount, setActivePreference } from "./WalletProviders";
import { useTrader, useUserState } from "@/lib/tx/useTrader";
import { Button, Spinner } from "@/components/ui/primitives";
import { explorerAddr } from "@/components/ui/Toast";
import { shortAddr, usd } from "@/lib/format";
import { useData } from "@/components/data/DataProvider";

const KNOWN = [
  { name: "Solflare", url: "https://solflare.com/download", color: "#FC9F2A", note: "Browser extension and mobile" },
  { name: "Phantom", url: "https://phantom.com/download", color: "#AB9FF2", note: "Browser extension and mobile" },
  { name: "Backpack", url: "https://backpack.app/download", color: "#E33E3F", note: "Browser extension" },
];

export function WalletButton({ compact = false }: { compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const [menu, setMenu] = useState(false);
  const acct = useActiveAccount();
  const { usdc, loading } = useUserState();
  const { run } = useTrader();

  // Fund the first screen: a wallet that arrives empty gets practice USDC once per session.
  useEffect(() => {
    if (!acct.address || loading || usdc > 0) return;
    const key = `ifonly.funded.${acct.address}`;
    if (sessionStorage.getItem(key)) return;
    sessionStorage.setItem(key, "1");
    run({ kind: "faucet" }, { pending: "Sending 1,000 practice USDC…", done: "Your wallet has 1,000 practice USDC" });
  }, [acct.address, loading, usdc, run]);

  useEffect(() => {
    const o = () => setOpen(true);
    window.addEventListener("ifonly:open-wallet", o);
    return () => window.removeEventListener("ifonly:open-wallet", o);
  }, []);

  if (!acct.address) {
    return (
      <>
        <Button size="sm" onClick={() => setOpen(true)} loading={acct.connecting}>
          Connect
        </Button>
        {open && <ConnectDialog onClose={() => setOpen(false)} />}
      </>
    );
  }

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setMenu((m) => !m)}
        aria-expanded={menu}
        aria-haspopup="menu"
        className="flex h-9 items-center gap-2 rounded-[10px] border border-line bg-surface pr-3 pl-1.5 text-sm hover:border-line-2"
      >
        <AccountAvatar kind={acct.kind} icon={acct.icon} />
        {!compact && <span className="num text-ink">{usd(usdc, 2)}</span>}
        <span className="num text-ink-2 max-sm:hidden">{shortAddr(acct.address)}</span>
      </button>
      {menu && <AccountMenu onClose={() => setMenu(false)} onSwitch={() => { setMenu(false); setOpen(true); }} />}
      {open && <ConnectDialog onClose={() => setOpen(false)} />}
    </div>
  );
}

function AccountAvatar({ kind, icon }: { kind: "practice" | "wallet" | null; icon?: string }) {
  if (kind === "wallet" && icon)
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={icon} alt="" width={22} height={22} className="h-[22px] w-[22px] rounded-[6px]" />;
  return (
    <span className="flex h-[22px] w-[22px] items-center justify-center rounded-[6px] bg-raised" aria-hidden="true">
      <svg width="16" height="12" viewBox="0 0 28 20" fill="none">
        <path d="M2 10H10.5" stroke="var(--ink)" strokeWidth="2.6" strokeLinecap="round" />
        <path d="M10.5 10C16 10 16.5 3 25.5 3" stroke="var(--yes)" strokeWidth="2.6" strokeLinecap="round" />
        <path d="M10.5 10C16 10 16.5 17 25.5 17" stroke="var(--no)" strokeWidth="2.6" strokeLinecap="round" />
      </svg>
    </span>
  );
}

function AccountMenu({ onClose, onSwitch }: { onClose: () => void; onSwitch: () => void }) {
  const acct = useActiveAccount();
  const practice = usePractice();
  const { run, busy } = useTrader();
  const { usdc } = useUserState();
  const { mode } = useData();
  const ref = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [confirmForget, setConfirmForget] = useState(false);

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    setTimeout(() => document.addEventListener("mousedown", onDoc), 0);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  const copy = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(what);
      setTimeout(() => setCopied(null), 1600);
    } catch {}
  };

  return (
    <div ref={ref} role="menu" className="sheet-enter absolute right-0 z-50 mt-2 w-[300px] rounded-[14px] border border-line bg-surface p-2 shadow-[var(--popover-shadow)]">
      <div className="px-2.5 pt-2 pb-3">
        <div className="text-xs text-ink-2">{acct.label}</div>
        <div className="mt-1 flex items-center justify-between gap-2">
          <span className="font-mono text-[13px] text-ink">{shortAddr(acct.address ?? "", 6)}</span>
          <button type="button" className="text-xs text-ink-2 hover:text-ink" onClick={() => copy(acct.address ?? "", "addr")}>
            {copied === "addr" ? "Copied" : "Copy"}
          </button>
        </div>
        <div className="mt-3 flex items-baseline justify-between">
          <span className="text-xs text-ink-2">Practice USDC</span>
          <span className="num text-base font-semibold text-ink">{usd(usdc, 2)}</span>
        </div>
      </div>
      <div className="h-px bg-line" />
      <div className="flex flex-col py-1">
        <MenuItem
          onClick={() => run({ kind: "faucet" }, { pending: "Sending 1,000 practice USDC…", done: "Added 1,000 practice USDC" })}
          disabled={busy === "faucet"}
        >
          {busy === "faucet" ? <Spinner className="h-3.5 w-3.5" /> : null}
          Get 1,000 practice USDC
        </MenuItem>
        {mode === "chain" && acct.address && (
          <MenuItem href={explorerAddr(acct.address)}>View on Solana Explorer</MenuItem>
        )}
        <MenuItem onClick={onSwitch}>Switch wallet</MenuItem>
        {acct.kind === "practice" && (
          <MenuItem onClick={() => copy(practice.exportSecret() ?? "", "key")}>
            {copied === "key" ? "Secret key copied. Keep it private." : "Back up secret key"}
          </MenuItem>
        )}
      </div>
      <div className="h-px bg-line" />
      <div className="flex flex-col py-1">
        {acct.kind === "practice" ? (
          confirmForget ? (
            <div className="px-2.5 py-2 text-sm">
              <p className="text-ink-2">This deletes the key from this browser. Practice funds on it can no longer be used.</p>
              <div className="mt-2 flex gap-2">
                <Button size="sm" variant="danger" onClick={() => { practice.forget(); onClose(); }}>
                  Remove wallet
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setConfirmForget(false)}>
                  Keep it
                </Button>
              </div>
            </div>
          ) : (
            <MenuItem onClick={() => setConfirmForget(true)}>Remove practice wallet</MenuItem>
          )
        ) : (
          <MenuItem onClick={() => { acct.disconnect(); onClose(); }}>Disconnect</MenuItem>
        )}
      </div>
    </div>
  );
}

function MenuItem({ children, onClick, href, disabled }: { children: React.ReactNode; onClick?: () => void; href?: string; disabled?: boolean }) {
  const cls = "flex h-9 w-full items-center gap-2 rounded-[8px] px-2.5 text-left text-sm text-ink hover:bg-raised disabled:opacity-50";
  if (href)
    return (
      <a role="menuitem" href={href} target="_blank" rel="noreferrer" className={cls}>
        {children}
      </a>
    );
  return (
    <button role="menuitem" type="button" onClick={onClick} disabled={disabled} className={cls}>
      {children}
    </button>
  );
}

export function ConnectDialog({ onClose }: { onClose: () => void }) {
  const practice = usePractice();
  const wallet = useWallet();
  const [pending, setPending] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    const prev = document.activeElement as HTMLElement | null;
    dialogRef.current?.querySelector<HTMLElement>("button")?.focus();
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
      prev?.focus?.();
    };
  }, [onClose]);

  // Connect once the selected wallet is set.
  useEffect(() => {
    if (!pending || !wallet.wallet || wallet.wallet.adapter.name !== pending || wallet.connected || wallet.connecting) return;
    wallet
      .connect()
      .then(() => {
        setActivePreference("wallet");
        onClose();
      })
      .catch(() => {
        setErr(`${pending} did not connect. Open ${pending}, unlock it, and try again.`);
        setPending(null);
      });
  }, [pending, wallet, onClose]);

  useEffect(() => {
    if (pending && wallet.connected && wallet.wallet?.adapter.name === pending) {
      setActivePreference("wallet");
      onClose();
    }
  }, [pending, wallet.connected, wallet.wallet, onClose]);

  const detected = wallet.wallets.filter((w) => w.readyState === WalletReadyState.Installed || w.readyState === WalletReadyState.Loadable);
  const rows = [
    ...KNOWN.map((k) => ({ ...k, found: detected.find((d) => d.adapter.name.toLowerCase().startsWith(k.name.toLowerCase())) })),
    ...detected
      .filter((d) => !KNOWN.some((k) => d.adapter.name.toLowerCase().startsWith(k.name.toLowerCase())))
      .map((d) => ({ name: d.adapter.name, url: d.adapter.url, color: "#888", note: "Detected", found: d })),
  ];

  const startPractice = async () => {
    const isNew = !practice.keypair;
    if (isNew) practice.create();
    else setActivePreference("practice");
    onClose();
  };

  return (
    <div className="fixed inset-0 z-[80] flex items-end justify-center sm:items-center" role="presentation">
      <button type="button" aria-label="Close" onClick={onClose} className="absolute inset-0 bg-[rgb(6_9_22/0.55)]" />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="connect-title"
        className="sheet-enter relative w-full max-w-[440px] rounded-t-[14px] border border-line bg-surface p-5 shadow-[var(--popover-shadow)] sm:rounded-[14px] sm:p-6"
      >
        <div className="flex items-start justify-between">
          <h2 id="connect-title" className="display text-lg">
            Connect to If Only
          </h2>
          <button type="button" onClick={onClose} aria-label="Close" className="-m-1 rounded-md p-1 text-ink-3 hover:text-ink">
            <svg width="16" height="16" viewBox="0 0 14 14" aria-hidden="true">
              <path d="M3.5 3.5l7 7M10.5 3.5l-7 7" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
            </svg>
          </button>
        </div>

        <button
          type="button"
          onClick={startPractice}
          className="group mt-5 flex w-full items-start gap-3 rounded-[10px] border border-line bg-raised p-4 text-left transition-colors hover:border-line-2"
        >
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] bg-surface">
            <svg width="22" height="16" viewBox="0 0 28 20" fill="none" aria-hidden="true">
              <path d="M2 10H10.5" stroke="var(--ink)" strokeWidth="2.4" strokeLinecap="round" />
              <path d="M10.5 10C16 10 16.5 3 25.5 3" stroke="var(--yes)" strokeWidth="2.4" strokeLinecap="round" />
              <path d="M10.5 10C16 10 16.5 17 25.5 17" stroke="var(--no)" strokeWidth="2.4" strokeLinecap="round" />
            </svg>
          </span>
          <span className="min-w-0">
            <span className="block text-sm font-semibold text-ink">{practice.keypair ? "Use your practice wallet" : "Start with a practice wallet"}</span>
            <span className="mt-1 block text-sm text-ink-2">
              One click, nothing to install. A key is created and kept in this browser, fees are paid for you, and you get 1,000 practice USDC.
            </span>
          </span>
        </button>

        <div className="mt-6 text-xs text-ink-2">Or connect a Solana wallet</div>
        <ul className="mt-2 flex flex-col gap-1.5">
          {rows.map((r) => (
            <li key={r.name}>
              {r.found ? (
                <button
                  type="button"
                  disabled={!!pending}
                  onClick={() => {
                    setErr(null);
                    setPending(r.found!.adapter.name);
                    wallet.select(r.found!.adapter.name as WalletName);
                  }}
                  className={`flex h-14 w-full items-center gap-3 rounded-[10px] border px-3 text-left transition-colors hover:border-line-2 disabled:opacity-60 ${r.name === "Solflare" ? "border-line-2 bg-raised" : "border-line"}`}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={r.found.adapter.icon} alt="" width={28} height={28} className="h-7 w-7 rounded-[7px]" />
                  <span className="flex-1">
                    <span className="block text-sm font-medium text-ink">{r.name}</span>
                    <span className="block text-xs text-ink-2">{r.name === "Solflare" ? "Detected. Works with devnet out of the box" : "Detected"}</span>
                  </span>
                  {pending === r.found.adapter.name ? <Spinner /> : <span className="text-xs text-ink-2">Connect</span>}
                </button>
              ) : (
                <a
                  href={r.url}
                  target="_blank"
                  rel="noreferrer"
                  className={`flex h-14 w-full items-center gap-3 rounded-[10px] border px-3 transition-colors hover:border-line-2 ${r.name === "Solflare" ? "border-line-2 bg-raised" : "border-line"}`}
                >
                  <span className="flex h-7 w-7 items-center justify-center rounded-[7px] text-[13px] font-bold text-white" style={{ background: r.color }} aria-hidden="true">
                    {r.name[0]}
                  </span>
                  <span className="flex-1">
                    <span className="block text-sm font-medium text-ink">{r.name}</span>
                    <span className="block text-xs text-ink-2">{r.note}</span>
                  </span>
                  <span className="text-xs text-ink-2">Install</span>
                </a>
              )}
            </li>
          ))}
        </ul>
        {err && <p className="mt-3 text-sm text-down">{err}</p>}
        <p className="mt-5 text-xs text-ink-3">
          If Only runs on Solana devnet with practice dollars. Switch your wallet to devnet if it asks. Fees are paid by our relayer.
        </p>
      </div>
    </div>
  );
}
