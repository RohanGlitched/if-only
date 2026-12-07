"use client";

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";

export type ToastTone = "info" | "success" | "error" | "pending";

export interface ToastInput {
  title: string;
  body?: ReactNode;
  tone?: ToastTone;
  href?: string;
  hrefLabel?: string;
  /** ms; pending toasts stay until updated */
  duration?: number;
}

interface ToastItem extends ToastInput {
  id: number;
}

interface ToastCtx {
  toast: (t: ToastInput) => number;
  update: (id: number, t: ToastInput) => void;
  dismiss: (id: number) => void;
}

const Ctx = createContext<ToastCtx | null>(null);
let seq = 1;

export function explorerTx(sig: string, cluster = process.env.NEXT_PUBLIC_SOLANA_CLUSTER || "devnet"): string {
  return `https://explorer.solana.com/tx/${sig}?cluster=${cluster}`;
}
export function explorerAddr(addr: string, cluster = process.env.NEXT_PUBLIC_SOLANA_CLUSTER || "devnet"): string {
  return `https://explorer.solana.com/address/${addr}?cluster=${cluster}`;
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);

  const dismiss = useCallback((id: number) => setItems((xs) => xs.filter((x) => x.id !== id)), []);

  const schedule = useCallback(
    (id: number, t: ToastInput) => {
      if (t.tone === "pending") return;
      setTimeout(() => dismiss(id), t.duration ?? (t.tone === "error" ? 6000 : 4000));
    },
    [dismiss],
  );

  const toast = useCallback(
    (t: ToastInput) => {
      const id = seq++;
      setItems((xs) => [...xs.slice(-3), { ...t, id }]);
      schedule(id, t);
      return id;
    },
    [schedule],
  );

  const update = useCallback(
    (id: number, t: ToastInput) => {
      setItems((xs) => {
        if (!xs.some((x) => x.id === id)) return [...xs.slice(-3), { ...t, id }];
        return xs.map((x) => (x.id === id ? { ...t, id } : x));
      });
      schedule(id, t);
    },
    [schedule],
  );

  const value = useMemo(() => ({ toast, update, dismiss }), [toast, update, dismiss]);

  return (
    <Ctx.Provider value={value}>
      {children}
      <div
        aria-live="polite"
        className="pointer-events-none fixed inset-x-3 bottom-3 z-[70] flex flex-col items-start gap-2 sm:inset-x-auto sm:left-5 sm:bottom-5 sm:w-[360px] max-lg:bottom-[92px]"
      >
        {items.map((t) => (
          <div
            key={t.id}
            role={t.tone === "error" ? "alert" : "status"}
            data-tone={t.tone ?? "info"}
            className="sheet-enter pointer-events-auto w-full rounded-[10px] border border-line bg-surface p-3.5 shadow-[var(--popover-shadow)]"
          >
            <div className="flex items-start gap-3">
              <ToneIcon tone={t.tone ?? "info"} />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium text-ink">{t.title}</div>
                {t.body && <div className="mt-0.5 text-sm text-ink-2">{t.body}</div>}
                {t.href && (
                  <a href={t.href} target="_blank" rel="noreferrer" className="link mt-1.5 inline-block text-sm">
                    {t.hrefLabel ?? "View on Solana Explorer"}
                  </a>
                )}
              </div>
              <button
                type="button"
                onClick={() => dismiss(t.id)}
                aria-label="Dismiss"
                className="-m-1 rounded-md p-1 text-ink-3 hover:text-ink"
              >
                <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
                  <path d="M3.5 3.5l7 7M10.5 3.5l-7 7" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                </svg>
              </button>
            </div>
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}

function ToneIcon({ tone }: { tone: ToastTone }) {
  if (tone === "pending")
    return (
      <svg className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-ink-2" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <circle cx="8" cy="8" r="6" stroke="currentColor" strokeOpacity="0.25" strokeWidth="2" />
        <path d="M14 8a6 6 0 0 0-6-6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      </svg>
    );
  const col = tone === "success" ? "var(--up)" : tone === "error" ? "var(--down)" : "var(--ink-2)";
  return (
    <svg className="mt-0.5 h-4 w-4 shrink-0" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="8" cy="8" r="7" stroke={col} strokeWidth="1.4" />
      {tone === "success" ? (
        <path d="M5 8.2l2 2 4-4.4" stroke={col} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      ) : tone === "error" ? (
        <path d="M8 4.6v4.2M8 11.2v.2" stroke={col} strokeWidth="1.6" strokeLinecap="round" />
      ) : (
        <path d="M8 7.4v4M8 4.8v.2" stroke={col} strokeWidth="1.6" strokeLinecap="round" />
      )}
    </svg>
  );
}

export function useToast(): ToastCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error("useToast must be used inside ToastProvider");
  return c;
}
