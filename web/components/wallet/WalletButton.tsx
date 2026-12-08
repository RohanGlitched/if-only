"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useWallet } from "@solana/wallet-adapter-react";
import { WalletReadyState, type WalletName } from "@solana/wallet-adapter-base";
import { usePractice, useActiveAccount, setActivePreference, usePrivyBridge } from "./WalletProviders";
import { useTrader, useUserState } from "@/lib/tx/useTrader";
import { Button, Spinner } from "@/components/ui/primitives";
import { explorerAddr } from "@/components/ui/Toast";
import { shortAddr, usd } from "@/lib/format";
import { useData } from "@/components/data/DataProvider";
import { useTotalValue } from "./useTotalValue";
import { SignInDialog } from "./SignInDialog";

const KNOWN = [
  { name: "Solflare", url: "https://solflare.com/download", logo: "/wallets/solflare.svg", note: "Browser extension and mobile app" },
  { name: "Phantom", url: "https://phantom.com/download", logo: "/wallets/phantom.svg", note: "Browser extension and mobile app" },
  { name: "Backpack", url: "https://backpack.app/download", logo: "/wallets/backpack.png", note: "Browser extension" },
] as const;

const MWA_NAME = "Mobile Wallet Adapter";

/** The brand domain: wallet deep links always open it, whichever host served this page. */
const BRAND_ORIGIN = "https://ifonlymarkets.xyz";

/** Opens this page inside the wallet's in-app browser, where Wallet Standard signing works. */
function browseLink(wallet: string): string | null {
  const origin = BRAND_ORIGIN;
  const here = encodeURIComponent(`${origin}${window.location.pathname}${window.location.search}${window.location.hash}`);
  const ref = encodeURIComponent(origin);
  if (wallet === "Solflare") return `https://solflare.com/ul/v1/browse/${here}?ref=${ref}`;
  if (wallet === "Phantom") return `https://phantom.app/ul/browse/${here}?ref=${ref}`;
  return null;
}

function platform(): "ios" | "android" | "desktop" {
  const ua = navigator.userAgent;
  if (/android/i.test(ua)) return "android";
  if (/iphone|ipad|ipod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return "ios";
  return "desktop";
}

export function WalletButton({ compact = false }: { compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const [signin, setSignin] = useState(false);
  const [menu, setMenu] = useState(false);
  const acct = useActiveAccount();
  const { usdc, loading } = useUserState();
  const value = useTotalValue();
  const { run } = useTrader();

  // Fund the first screen: a wallet that arrives empty gets 1,000 USDC once per session.
  useEffect(() => {
    if (!acct.address || loading || usdc > 0 || value.total > 1) return;
    const key = `ifonly.funded.${acct.address}`;
    if (sessionStorage.getItem(key)) return;
    sessionStorage.setItem(key, "1");
    run({ kind: "faucet" }, { pending: "Sending 1,000 USDC…", done: "Your wallet has 1,000 USDC" });
  }, [acct.address, loading, usdc, value.total, run]);

  const privy = usePrivyBridge();
  // Privy is the sign-in. The one-click browser wallet stays reachable for scripted demos and tests (?instant).
  const signIn = () => {
    if (privy.enabled && !new URLSearchParams(window.location.search).has("instant")) setSignin(true);
    else setOpen(true);
  };

  useEffect(() => {
    window.addEventListener("ifonly:open-wallet", signIn);
    return () => window.removeEventListener("ifonly:open-wallet", signIn);
  });

  if (!acct.address) {
    return (
      <>
        <Button size="sm" onClick={signIn} loading={acct.connecting || (privy.enabled && !privy.ready)}>
          Sign in
        </Button>
        {open && <ConnectDialog onClose={() => setOpen(false)} />}
        {signin && <SignInDialog onClose={() => setSignin(false)} />}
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
        title={loading ? undefined : `Total value ${usd(value.total, 2)}: USDC ${usd(value.usdc, 2)}${value.inEvents > 0.005 ? `, in events ${usd(value.inEvents, 2)}` : ""}${value.inReality > 0.005 ? `, in Reality ${usd(value.inReality, 2)}` : ""}`}
        className="flex h-9 items-center gap-2 rounded-full border border-line bg-[color:color-mix(in_srgb,var(--surface)_70%,transparent)] pr-3.5 pl-1.5 text-sm transition-colors hover:border-line-2"
      >
        <AccountAvatar kind={acct.kind} icon={acct.icon} />
        {!compact &&
          (loading ? (
            <span className="skeleton block h-4 w-14" aria-label="Loading balance" />
          ) : (
            <span className="num text-ink" aria-label={`Total value ${usd(value.total, 2)}`}>
              {usd(value.total, 2)}
            </span>
          ))}
        <span className="num text-ink-2 max-sm:hidden">{shortAddr(acct.address)}</span>
      </button>
      {menu && <AccountMenu onClose={() => setMenu(false)} onSwitch={() => { setMenu(false); signIn(); }} />}
      {open && <ConnectDialog onClose={() => setOpen(false)} />}
    </div>
  );
}

function AccountAvatar({ kind, icon }: { kind: "practice" | "wallet" | "privy" | null; icon?: string }) {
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
  const { loading } = useUserState();
  const value = useTotalValue();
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
    <div ref={ref} role="menu" className="pop-enter absolute right-0 z-50 mt-2 w-[300px] rounded-[12px] border border-line-2 bg-surface p-2 shadow-[var(--popover-shadow)]">
      <div className="px-2.5 pt-2 pb-3">
        <div className="text-xs text-ink-2">{acct.label}</div>
        <div className="mt-1 flex items-center justify-between gap-2">
          <span className="font-mono text-[13px] text-ink">{shortAddr(acct.address ?? "", 6)}</span>
          <button type="button" className="text-xs text-ink-2 hover:text-ink" onClick={() => copy(acct.address ?? "", "addr")}>
            {copied === "addr" ? "Copied" : "Copy"}
          </button>
        </div>
        <div className="mt-3 flex items-baseline justify-between">
          <span className="text-xs text-ink-2">Total value</span>
          {loading ? <span className="skeleton block h-5 w-20" /> : <span className="num text-base font-semibold text-ink">{usd(value.total, 2)}</span>}
        </div>
        {!loading && (
          <dl className="num mt-1.5 flex flex-col gap-0.5 text-xs">
            <div className="flex justify-between">
              <dt className="text-ink-2">USDC</dt>
              <dd className="text-ink">{usd(value.usdc, 2)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-ink-2">In events, at today&apos;s odds</dt>
              <dd className="text-ink">{usd(value.inEvents, 2)}</dd>
            </div>
            {value.inReality > 0.005 && (
              <div className="flex justify-between">
                <dt className="text-ink-2">In Reality</dt>
                <dd className="text-ink">{usd(value.inReality, 2)}</dd>
              </div>
            )}
          </dl>
        )}
      </div>
      <div className="h-px bg-line" />
      <div className="flex flex-col py-1">
        <MenuItem
          onClick={() => run({ kind: "faucet" }, { pending: "Sending 1,000 USDC…", done: "Added 1,000 USDC" })}
          disabled={busy === "faucet"}
        >
          {busy === "faucet" ? <Spinner className="h-3.5 w-3.5" /> : null}
          Get 1,000 USDC
        </MenuItem>
        {mode === "chain" && acct.address && (
          <MenuItem href={explorerAddr(acct.address)}>View on Solana Explorer</MenuItem>
        )}
        {acct.kind !== "privy" && <MenuItem onClick={onSwitch}>Switch wallet</MenuItem>}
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
              <p className="text-ink-2">This deletes the key from this browser. Funds on it can no longer be used.</p>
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
            <MenuItem onClick={() => setConfirmForget(true)}>Remove instant wallet</MenuItem>
          )
        ) : (
          <MenuItem onClick={() => { acct.disconnect(); onClose(); }}>{acct.kind === "privy" ? "Sign out" : "Disconnect"}</MenuItem>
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
  const privy = usePrivyBridge();
  const wallet = useWallet();
  const [pending, setPending] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [restore, setRestore] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const [os] = useState(platform);

  // Escape closes; Tab stays inside the dialog; focus returns where it was.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") return onClose();
      if (e.key !== "Tab" || !dialogRef.current) return;
      const els = [...dialogRef.current.querySelectorAll<HTMLElement>('a[href],button:not([disabled]),textarea,input,[tabindex]:not([tabindex="-1"])')].filter((x) => x.offsetParent !== null);
      if (!els.length) return;
      const first = els[0];
      const last = els[els.length - 1];
      const at = document.activeElement;
      if (e.shiftKey && (at === first || !dialogRef.current.contains(at))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (at === last || !dialogRef.current.contains(at))) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    const prev = document.activeElement as HTMLElement | null;
    dialogRef.current?.querySelector<HTMLElement>("[data-autofocus]")?.focus();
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
        const who = pending === MWA_NAME ? "The wallet app" : pending;
        setErr(`${who} did not connect. Open it, unlock it, and try again.`);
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
  const mwa = detected.find((d) => d.adapter.name === MWA_NAME);
  const match = (name: string) => detected.find((d) => d.adapter.name !== MWA_NAME && d.adapter.name.toLowerCase().startsWith(name.toLowerCase()));
  const others = detected.filter((d) => d.adapter.name !== MWA_NAME && !KNOWN.some((k) => d.adapter.name.toLowerCase().startsWith(k.name.toLowerCase())));
  const mobile = os !== "desktop";

  const pick = (name: string) => {
    setErr(null);
    setPending(name);
    wallet.select(name as WalletName);
  };

  const startPrivy = () => {
    onClose();
    if (privy.address) setActivePreference("privy");
    else privy.login();
  };

  const startPractice = () => {
    if (!practice.keypair) practice.create();
    else setActivePreference("practice");
    onClose();
  };

  // portalled: the top bar's backdrop blur would otherwise become the containing block of this fixed dialog
  return createPortal(
    <div className="fixed inset-0 z-[80] flex items-end justify-center sm:items-center" role="presentation">
      <button type="button" aria-label="Close" tabIndex={-1} onClick={onClose} className="absolute inset-0 bg-[rgb(4_6_16/0.62)] backdrop-blur-[3px]" />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="connect-title"
        className="sheet-enter relative max-h-[92dvh] w-full max-w-[440px] overflow-y-auto rounded-t-[16px] border border-line-2 bg-surface bg-[radial-gradient(60%_120px_at_0%_0%,var(--yes-glow),transparent),radial-gradient(60%_120px_at_100%_0%,var(--no-glow),transparent)] p-5 pb-[max(20px,env(safe-area-inset-bottom))] shadow-[var(--popover-shadow)] sm:rounded-[16px] sm:p-6"
      >
        <div className="flex items-start justify-between">
          <h2 id="connect-title" className="display text-lg">
            Sign in to If Only
          </h2>
          <button type="button" onClick={onClose} aria-label="Close" className="-m-1 rounded-md p-1 text-ink-3 hover:text-ink">
            <svg width="16" height="16" viewBox="0 0 14 14" aria-hidden="true">
              <path d="M3.5 3.5l7 7M10.5 3.5l-7 7" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
            </svg>
          </button>
        </div>

        {privy.enabled && (
          <button
            type="button"
            data-autofocus
            onClick={startPrivy}
            disabled={!privy.ready}
            className="group mt-5 flex w-full items-center gap-3 rounded-[12px] border border-line-2 bg-ink p-4 text-left text-bg transition-opacity hover:opacity-90 disabled:opacity-60"
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] bg-bg">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <rect x="3" y="5" width="18" height="14" rx="3" stroke="var(--ink)" strokeWidth="1.8" />
                <path d="M4 7l8 6 8-6" stroke="var(--yes)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold">{privy.address ? "Continue as you" : "Continue with email or Google"}</span>
              <span className="mt-0.5 block text-xs opacity-75">{privy.email ?? "A Solana wallet is created for you. Secured by Privy."}</span>
            </span>
            {!privy.ready && <Spinner />}
          </button>
        )}
        <button
          type="button"
          {...(privy.enabled ? {} : { "data-autofocus": true })}
          onClick={startPractice}
          className="group mt-2.5 flex w-full items-start gap-3 rounded-[12px] border border-line-2 bg-[color:color-mix(in_srgb,var(--raised)_70%,transparent)] p-4 text-left transition-colors hover:border-ink-3"
        >
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] bg-surface">
            <svg width="22" height="16" viewBox="0 0 28 20" fill="none" aria-hidden="true">
              <path d="M2 10H10.5" stroke="var(--ink)" strokeWidth="2.4" strokeLinecap="round" />
              <path d="M10.5 10C16 10 16.5 3 25.5 3" stroke="var(--yes)" strokeWidth="2.4" strokeLinecap="round" />
              <path d="M10.5 10C16 10 16.5 17 25.5 17" stroke="var(--no)" strokeWidth="2.4" strokeLinecap="round" />
            </svg>
          </span>
          <span className="min-w-0">
            <span className="block text-sm font-semibold text-ink">{practice.keypair ? "Use your instant wallet" : "Instant wallet"}</span>
            <span className="mt-1 block text-sm text-ink-2">
              One click, nothing to install. The key stays in this browser, fees are paid for you, and you get 1,000 USDC.
            </span>
          </span>
        </button>
        {restore ? (
          <RestorePractice onDone={onClose} onCancel={() => setRestore(false)} />
        ) : (
          <button type="button" onClick={() => setRestore(true)} className="mt-2 text-xs text-ink-2 underline decoration-[color:var(--line-2)] underline-offset-[3px] hover:text-ink">
            Restore an instant wallet from a backed-up key
          </button>
        )}

        <div className="mt-6 text-xs text-ink-2">Or connect a Solana wallet</div>
        <ul className="mt-2 flex flex-col gap-1.5">
          {KNOWN.map((k) => {
            const found = match(k.name);
            const featured = k.name === "Solflare";
            const rowCls = `flex min-h-14 w-full items-center gap-3 rounded-[10px] border px-3 py-2.5 text-left transition-colors hover:border-line-2 disabled:opacity-60 ${featured ? "border-line-2 bg-raised" : "border-line"}`;
            const title = (
              <span className="flex items-center gap-2">
                <span className="text-sm font-medium text-ink">{k.name}</span>
                {featured && <span className="rounded-full border border-line-2 px-1.5 py-px text-[11px] leading-4 text-ink-2">Recommended</span>}
              </span>
            );
            // eslint-disable-next-line @next/next/no-img-element
            const logo = <img src={found?.adapter.icon ?? k.logo} alt="" width={28} height={28} className="h-7 w-7 shrink-0 rounded-[7px]" />;
            if (found)
              return (
                <li key={k.name}>
                  <button type="button" disabled={!!pending} onClick={() => pick(found.adapter.name)} className={rowCls}>
                    {logo}
                    <span className="min-w-0 flex-1">
                      {title}
                      <span className="block text-xs text-ink-2">{featured ? "Detected. Our relayer pays the fees" : "Detected"}</span>
                    </span>
                    {pending === found.adapter.name ? <Spinner /> : <span className="text-xs text-ink-2">Connect</span>}
                  </button>
                </li>
              );
            const link = mobile ? browseLink(k.name) : null;
            // no documented in-app browse link for Backpack on phones, and its extension does not exist there: hide it
            if (mobile && !link) return null;
            if (link)
              return (
                <li key={k.name}>
                  <a href={link} className={rowCls}>
                    {logo}
                    <span className="min-w-0 flex-1">
                      {title}
                      <span className="block text-xs text-ink-2">Opens this page in the {k.name} app</span>
                    </span>
                    <span className="text-xs whitespace-nowrap text-ink">Open in {k.name}</span>
                  </a>
                  {featured && os === "android" && mwa && (
                    <button
                      type="button"
                      disabled={!!pending}
                      onClick={() => pick(MWA_NAME)}
                      className="mt-1 flex w-full items-center justify-between gap-2 rounded-[8px] px-3 py-2 text-left text-xs text-ink-2 hover:bg-raised hover:text-ink"
                    >
                      <span>Or stay in this browser and approve in the Solflare app</span>
                      {pending === MWA_NAME ? <Spinner className="h-3.5 w-3.5" /> : <span className="text-ink">Connect</span>}
                    </button>
                  )}
                </li>
              );
            return (
              <li key={k.name}>
                <a href={k.url} target="_blank" rel="noreferrer" className={rowCls}>
                  {logo}
                  <span className="min-w-0 flex-1">
                    {title}
                    <span className="block text-xs text-ink-2">{k.note}</span>
                  </span>
                  <span className="text-xs text-ink-2">Install</span>
                </a>
              </li>
            );
          })}
          {others.map((d) => (
            <li key={d.adapter.name}>
              <button
                type="button"
                disabled={!!pending}
                onClick={() => pick(d.adapter.name)}
                className="flex min-h-14 w-full items-center gap-3 rounded-[10px] border border-line px-3 py-2.5 text-left transition-colors hover:border-line-2 disabled:opacity-60"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={d.adapter.icon} alt="" width={28} height={28} className="h-7 w-7 rounded-[7px]" />
                <span className="flex-1">
                  <span className="block text-sm font-medium text-ink">{d.adapter.name}</span>
                  <span className="block text-xs text-ink-2">Detected</span>
                </span>
                {pending === d.adapter.name ? <Spinner /> : <span className="text-xs text-ink-2">Connect</span>}
              </button>
            </li>
          ))}
        </ul>
        {err && (
          <p role="alert" className="mt-3 text-sm text-down">
            {err}
          </p>
        )}
        <p className="mt-5 text-xs text-ink-3">
          Our relayer pays the network fees, so you never need SOL.
        </p>
      </div>
    </div>,
    document.body,
  );
}

function RestorePractice({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const practice = usePractice();
  const [text, setText] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const current = practice.keypair?.publicKey.toBase58() ?? null;
  const go = () => {
    try {
      const kp = practice.importSecret(text);
      setText("");
      if (kp.publicKey.toBase58() !== current) sessionStorage.setItem(`ifonly.funded.${kp.publicKey.toBase58()}`, "1");
      onDone();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "That key did not work.");
    }
  };
  return (
    <div className="mt-3 rounded-[10px] border border-line p-3">
      <label htmlFor="restore-key" className="text-xs text-ink-2">
        Paste the secret key you backed up
      </label>
      <textarea
        id="restore-key"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setErr(null);
        }}
        rows={2}
        autoComplete="off"
        spellCheck={false}
        className="mt-1.5 w-full resize-none rounded-[8px] border border-line bg-raised px-3 py-2 font-mono text-xs text-ink outline-none focus:border-line-2"
      />
      {current && (
        <p className="mt-1.5 text-xs text-ink-2">
          This replaces the instant wallet in this browser ({shortAddr(current, 4)}).{" "}
          <button
            type="button"
            className="text-ink underline decoration-[color:var(--line-2)] underline-offset-[3px]"
            onClick={() =>
              navigator.clipboard
                .writeText(practice.exportSecret() ?? "")
                .then(() => setCopied(true))
                .catch(() => {})
            }
          >
            {copied ? "Current key copied" : "Back up the current key first"}
          </button>
        </p>
      )}
      {err && <p className="mt-1.5 text-xs text-down">{err}</p>}
      <div className="mt-2.5 flex gap-2">
        <Button size="sm" disabled={!text.trim()} onClick={go}>
          Restore wallet
        </Button>
        <Button size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
