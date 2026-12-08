"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePrivy, useLoginWithEmail, useLoginWithOAuth } from "@privy-io/react-auth";
import { Spinner } from "@/components/ui/primitives";
import { useData } from "@/components/data/DataProvider";
import { heroCandidates, heroWorlds, tabLabel, seamOf } from "@/components/hero/heroData";
import { odds, usd } from "@/lib/format";

/**
 * If Only's own sign-in sheet on Privy's headless auth: email code, Google, or a Solana wallet (Privy's wallet list).
 * Privy creates an embedded Solana wallet for accounts that have none, and the app's relayer pays every fee.
 */
export function SignInDialog({ onClose }: { onClose: () => void }) {
  const privy = usePrivy();
  const { sendCode, loginWithCode, state } = useLoginWithEmail();
  const { initOAuth, loading: oauthLoading } = useLoginWithOAuth();
  const [email, setEmail] = useState("");
  const [step, setStep] = useState<"start" | "code">("start");
  const [digits, setDigits] = useState<string[]>(["", "", "", "", "", ""]);
  const [err, setErr] = useState<string | null>(null);
  const [resendIn, setResendIn] = useState(0);
  const dialogRef = useRef<HTMLDivElement>(null);
  const boxes = useRef<(HTMLInputElement | null)[]>([]);

  const sending = state.status === "sending-code";
  const checking = state.status === "submitting-code";

  // signed in: a beat of confirmation, then close
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!privy.authenticated) return;
    setDone(true);
    const t = setTimeout(onClose, 1100);
    return () => clearTimeout(t);
  }, [privy.authenticated, onClose]);

  // Escape closes; Tab stays inside; focus returns where it was
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") return onClose();
      if (e.key !== "Tab" || !dialogRef.current) return;
      const els = [...dialogRef.current.querySelectorAll<HTMLElement>('button:not([disabled]),input,a[href]')].filter((x) => x.offsetParent !== null);
      if (!els.length) return;
      const first = els[0], last = els[els.length - 1], at = document.activeElement;
      if (e.shiftKey && (at === first || !dialogRef.current.contains(at))) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && (at === last || !dialogRef.current.contains(at))) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKey);
    const prev = document.activeElement as HTMLElement | null;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
      prev?.focus?.();
    };
  }, [onClose]);

  useEffect(() => {
    if (resendIn <= 0) return;
    const t = setTimeout(() => setResendIn((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [resendIn]);

  const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim());

  const send = async () => {
    if (!validEmail || sending) return;
    setErr(null);
    try {
      await sendCode({ email: email.trim() });
      setStep("code");
      setDigits(["", "", "", "", "", ""]);
      setResendIn(30);
      setTimeout(() => boxes.current[0]?.focus(), 60);
    } catch {
      setErr("That code could not be sent. Check the address and try again.");
    }
  };

  const submit = async (code: string) => {
    setErr(null);
    try {
      await loginWithCode({ code });
    } catch {
      setErr("That code did not match. Check the email and try again.");
      setDigits(["", "", "", "", "", ""]);
      setTimeout(() => boxes.current[0]?.focus(), 30);
    }
  };

  const setDigit = (i: number, v: string) => {
    const clean = v.replace(/\D/g, "");
    if (clean.length > 1) {
      // pasted or autofilled the whole code
      const next = clean.slice(0, 6).split("");
      while (next.length < 6) next.push("");
      setDigits(next);
      const filled = next.join("");
      if (filled.length === 6) submit(filled);
      else boxes.current[Math.min(5, clean.length)]?.focus();
      return;
    }
    const next = [...digits];
    next[i] = clean;
    setDigits(next);
    if (clean && i < 5) boxes.current[i + 1]?.focus();
    if (next.every((d) => d)) submit(next.join(""));
  };

  const google = async () => {
    setErr(null);
    try {
      await initOAuth({ provider: "google" });
    } catch {
      setErr("Google sign-in did not open. Try again, or use email.");
    }
  };

  const wallet = () => {
    onClose();
    privy.login({ loginMethods: ["wallet"] });
  };

  return createPortal(
    <div className="fixed inset-0 z-[80] flex items-end justify-center sm:items-center" role="presentation">
      <button type="button" aria-label="Close" tabIndex={-1} onClick={onClose} className="absolute inset-0 bg-[rgb(4_6_16/0.66)] backdrop-blur-[4px]" />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="signin-title"
        className="sheet-enter relative grid w-full max-w-[420px] overflow-hidden rounded-t-[22px] border border-line-2 bg-surface shadow-[0_40px_120px_-30px_rgb(0_0_0/0.8),var(--popover-shadow)] sm:rounded-[22px] md:max-w-[800px] md:grid-cols-[360px_minmax(0,1fr)]"
      >
        <BrandPane />
        <div className="relative flex flex-col px-6 pt-7 pb-[max(24px,env(safe-area-inset-bottom))] sm:px-8 md:justify-center md:py-10">
          {done && <DoneOverlay />}
          <button type="button" onClick={onClose} aria-label="Close" className="absolute top-4 right-4 rounded-md p-1.5 text-ink-3 transition-colors hover:text-ink">
            <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
              <path d="M3.5 3.5l7 7M10.5 3.5l-7 7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
          </button>

          <div className="flex flex-col items-center text-center md:items-start md:text-left">
            <span className="signin-mark flex h-14 w-14 items-center justify-center rounded-[16px] border border-line-2 bg-[color:color-mix(in_srgb,var(--bg)_70%,transparent)] md:hidden">
              <svg width="34" height="24" viewBox="0 0 28 20" fill="none" aria-hidden="true">
                <path className="signin-stem" d="M2 10H10.5" stroke="var(--ink)" strokeWidth="2.4" strokeLinecap="round" />
                <path className="signin-arm" d="M10.5 10C16 10 16.5 3 25.5 3" stroke="var(--yes)" strokeWidth="2.4" strokeLinecap="round" />
                <path className="signin-arm" d="M10.5 10C16 10 16.5 17 25.5 17" stroke="var(--no)" strokeWidth="2.4" strokeLinecap="round" />
              </svg>
            </span>
            <h2 id="signin-title" className="display mt-5 text-[22px] text-ink md:mt-0 md:text-[26px]">
              {step === "code" ? "Check your email" : "Sign in to If Only"}
            </h2>
            <p className="mt-1.5 text-sm text-ink-2">
              {step === "code" ? (
                <>
                  A 6-digit code went to <span className="text-ink">{email.trim()}</span>
                </>
              ) : (
                "New here? The same step creates your account."
              )}
            </p>
          </div>

          {step === "start" ? (
            <>
              <form
                className="mt-7"
                onSubmit={(e) => {
                  e.preventDefault();
                  send();
                }}
              >
                <label htmlFor="signin-email" className="mb-2 block text-xs font-medium text-ink-2">
                  Email
                </label>
                <div className="flex h-12 items-center gap-2.5 rounded-[12px] border border-line-2 bg-[color:color-mix(in_srgb,var(--bg)_55%,transparent)] px-4 transition-[border-color,box-shadow] focus-within:border-[color:var(--yes)] focus-within:shadow-[0_0_0_4px_var(--yes-tint-2)]">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true" className="shrink-0 text-ink-3">
                    <rect x="3" y="5" width="18" height="14" rx="3" stroke="currentColor" strokeWidth="1.8" />
                    <path d="M4 7l8 6 8-6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  <input
                    id="signin-email"
                    type="email"
                    inputMode="email"
                    autoComplete="email"
                    autoFocus
                    placeholder="you@example.com"
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      setErr(null);
                    }}
                    className="h-full min-w-0 flex-1 bg-transparent text-[15px] text-ink outline-none placeholder:text-ink-3"
                  />
                </div>
                <button
                  type="submit"
                  disabled={!validEmail || sending}
                  className="mt-3 flex h-12 w-full items-center justify-center gap-2 rounded-[12px] bg-ink text-[15px] font-semibold text-bg transition-[opacity,transform] hover:opacity-92 active:scale-[0.99] disabled:opacity-35"
                >
                  {sending ? <Spinner className="h-4 w-4" /> : null}
                  {sending ? "Sending code" : "Continue with email"}
                </button>
              </form>

              <div className="my-6 flex items-center gap-3 text-xs text-ink-3">
                <span className="h-px flex-1 bg-line" />
                or continue with
                <span className="h-px flex-1 bg-line" />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={google}
                  disabled={oauthLoading}
                  className="flex h-12 w-full items-center justify-center gap-2.5 rounded-[12px] border border-line-2 bg-raised text-sm font-medium text-ink transition-colors hover:border-ink-3 disabled:opacity-60"
                >
                  {oauthLoading ? (
                    <Spinner />
                  ) : (
                    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
                      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
                      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
                      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
                      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
                    </svg>
                  )}
                  Google
                </button>
                <button
                  type="button"
                  onClick={wallet}
                  className="flex h-12 w-full items-center justify-center gap-2.5 rounded-[12px] border border-line-2 bg-raised text-sm font-medium text-ink transition-colors hover:border-ink-3"
                >
                  <span className="flex -space-x-1.5" aria-hidden="true">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src="/wallets/solflare.svg" alt="" width={20} height={20} className="h-5 w-5 rounded-[6px] ring-2 ring-[color:var(--raised)]" />
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src="/wallets/phantom.svg" alt="" width={20} height={20} className="h-5 w-5 rounded-[6px] ring-2 ring-[color:var(--raised)]" />
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src="/wallets/backpack.png" alt="" width={20} height={20} className="h-5 w-5 rounded-[6px] ring-2 ring-[color:var(--raised)]" />
                  </span>
                  Wallet
                </button>
              </div>
            </>
          ) : (
            <div className="mt-7">
              <div className="flex justify-center gap-2 md:justify-start" onPaste={(e) => { const t = e.clipboardData.getData("text"); if (/\d{6}/.test(t)) { e.preventDefault(); setDigit(0, t); } }}>
                {digits.map((d, i) => (
                  <input
                    key={i}
                    ref={(el) => {
                      boxes.current[i] = el;
                    }}
                    value={d}
                    onChange={(e) => setDigit(i, e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Backspace" && !digits[i] && i > 0) boxes.current[i - 1]?.focus();
                    }}
                    inputMode="numeric"
                    autoComplete={i === 0 ? "one-time-code" : "off"}
                    aria-label={`Digit ${i + 1}`}
                    maxLength={6}
                    disabled={checking}
                    className={`num h-14 w-11 rounded-[12px] border bg-[color:color-mix(in_srgb,var(--bg)_55%,transparent)] text-center text-[22px] font-semibold text-ink outline-none transition-colors focus:border-[color:var(--yes)] disabled:opacity-60 ${d ? "border-ink-3" : "border-line-2"}`}
                  />
                ))}
              </div>
              <div className="mt-5 flex items-center justify-between text-sm">
                <button type="button" onClick={() => { setStep("start"); setErr(null); }} className="text-ink-2 transition-colors hover:text-ink">
                  Use another email
                </button>
                {checking ? (
                  <span className="flex items-center gap-2 text-ink-2">
                    <Spinner className="h-3.5 w-3.5" /> Signing in
                  </span>
                ) : (
                  <button type="button" disabled={resendIn > 0 || sending} onClick={send} className="text-ink-2 transition-colors hover:text-ink disabled:opacity-50">
                    {resendIn > 0 ? `Resend in ${resendIn}s` : "Resend code"}
                  </button>
                )}
              </div>
            </div>
          )}

          {err && (
            <p role="alert" className="mt-4 text-center text-sm text-down">
              {err}
            </p>
          )}

          <p className="mt-8 flex items-center justify-center gap-1.5 text-xs text-ink-3 md:justify-start">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <rect x="4.5" y="10.5" width="15" height="10" rx="2.5" stroke="currentColor" strokeWidth="2" />
              <path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" stroke="currentColor" strokeWidth="2" />
            </svg>
            Secured by Privy. Your wallet is yours on every device.
          </p>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** The left pane: the featured event's two worlds, live, split at its odds. */
function BrandPane() {
  const { views, now, snapshot } = useData();
  const view = views.length ? heroCandidates(views, now, snapshot?.flagship ?? [])[0] ?? null : null;
  const w = view ? heroWorlds(view, now) : null;
  const p = w?.p ?? 0.5;
  const seam = seamOf(p) * 100; // background split follows the odds
  return (
    <div className="relative hidden min-h-[520px] flex-col justify-between overflow-hidden border-r border-line bg-bg p-8 md:flex">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0" style={{ background: `linear-gradient(90deg, var(--yes-tint-2) 0%, transparent ${seam}%, transparent ${seam}%, var(--no-tint-2) 100%)` }} />

      <div className="relative flex items-center gap-2.5">
        <span className="signin-mark flex h-9 w-9 items-center justify-center rounded-[10px] border border-line-2 bg-surface">
          <svg width="22" height="16" viewBox="0 0 28 20" fill="none" aria-hidden="true">
            <path className="signin-stem" d="M2 10H10.5" stroke="var(--ink)" strokeWidth="2.6" strokeLinecap="round" />
            <path className="signin-arm" d="M10.5 10C16 10 16.5 3 25.5 3" stroke="var(--yes)" strokeWidth="2.6" strokeLinecap="round" />
            <path className="signin-arm" d="M10.5 10C16 10 16.5 17 25.5 17" stroke="var(--no)" strokeWidth="2.6" strokeLinecap="round" />
          </svg>
        </span>
        <span className="display text-[17px] text-ink">If Only</span>
      </div>

      {w && view ? (
        <div className="relative">
          <div className="flex items-center gap-2 text-xs text-ink-2">
            <span className="live-dot" aria-hidden="true" />
            Live now: {tabLabel(view)}
          </div>
          <div className="mt-5 flex items-end justify-between">
            <div>
              <div className="text-xs font-medium text-yes-ink">YES world</div>
              <div className="num display mt-1 text-[34px] leading-none text-ink">{odds(p)}</div>
            </div>
            <div className="text-right">
              <div className="text-xs font-medium text-no-ink">NO world</div>
              <div className="num display mt-1 text-[34px] leading-none text-ink">{odds(1 - p)}</div>
            </div>
          </div>
          {/* the split itself: one bar, two worlds, the seam at the odds */}
          <div className="relative mt-4 flex h-2 gap-[3px]">
            <span className="h-full rounded-l-full bg-[color:var(--yes)]" style={{ width: `${Math.max(4, p * 100)}%` }} />
            <span className="h-full flex-1 rounded-r-full bg-[color:var(--no)] opacity-90" />
            <span aria-hidden="true" className="signin-notch absolute -top-1.5 h-5 w-[3px] -translate-x-1/2 rounded-full bg-ink" style={{ left: `${Math.max(4, p * 100)}%` }} />
          </div>
          <div className="num mt-2.5 flex justify-between text-xs text-ink-2">
            <span>
              {w.m.symbol} {usd(w.m.cYes, w.m.cYes < 100 ? 2 : 0)} if YES
            </span>
            <span>
              {usd(w.m.cNo, w.m.cNo < 100 ? 2 : 0)} if NO
            </span>
          </div>
        </div>
      ) : (
        <div />
      )}

      <div className="relative">
        <p className="display text-[24px] leading-[1.15] text-ink">
          One account.
          <br />
          Both worlds.
        </p>
        <ul className="mt-5 flex flex-col gap-2.5 text-sm text-ink-2">
          {["1,000 USDC to start", "Every network fee paid for you", "A Solana wallet, made for you"].map((t) => (
            <li key={t} className="flex items-center gap-2.5">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true" className="shrink-0">
                <path d="M5 12.5l4.5 4.5L19 7.5" stroke="var(--yes)" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              {t}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/** Shown for a beat after sign-in, while the wallet is created. */
function DoneOverlay() {
  return (
    <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-surface/95 text-center backdrop-blur-[2px]">
      <span className="signin-done flex h-14 w-14 items-center justify-center rounded-full border border-[color:var(--yes)] bg-[color:var(--yes-tint-2)]">
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M5 12.5l4.5 4.5L19 7.5" stroke="var(--ink)" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </span>
      <p className="display mt-4 text-lg text-ink">You&apos;re in</p>
      <p className="mt-1 text-sm text-ink-2">Setting up your wallet and 1,000 USDC.</p>
    </div>
  );
}
