"use client";

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";

export type ToastTone = "info" | "success" | "error" | "pending";

export interface ToastInput {
  title: string;
  body?: ReactNode;
  tone?: ToastTone;
  href?: string;
  hrefLabel?: string;
  /** a button in the toast, e.g. "Try again" */
  action?: { label: string; onClick: () => void };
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
/** last schedule time per toast, so an update restarts its timer instead of an older timer closing it early */
const stamps = new Map<number, number>();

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
      const at = Date.now();
      stamps.set(id, at);
      setTimeout(() => stamps.get(id) === at && dismiss(id), t.duration ?? (t.tone === "error" ? 8000 : 4500));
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
  const terminal = (usePathname() ?? "").startsWith("/trade");

  return (
    <Ctx.Provider value={value}>
      {children}
      {/* Phones: at the top, clear of the trade bar and the ticket sheet. Desktop: bottom right; in the terminal, left of the ticket and above the status line, never over the event rail. */}
      <div
        aria-live="polite"
        className={`pointer-events-none fixed inset-x-3 top-[max(8px,env(safe-area-inset-top))] z-[70] flex flex-col items-stretch gap-2 lg:inset-x-auto lg:top-auto lg:w-[360px] lg:items-end ${
          terminal ? "lg:right-[calc(max(0px,_(100vw_-_1520px)_/_2)_+_356px)] lg:bottom-12 2xl:right-[calc(max(0px,_(100vw_-_1520px)_/_2)_+_384px)]" : "lg:right-5 lg:bottom-20"
        }`}
      >
        {items.map((t, i) => (
          <div
            key={t.id}
            role={t.tone === "error" ? "alert" : "status"}
            data-tone={t.tone ?? "info"}
            className={`sheet-enter pointer-events-auto w-full rounded-[12px] border border-line-2 bg-[color:color-mix(in_srgb,var(--surface)_92%,transparent)] p-3.5 shadow-[var(--popover-shadow)] backdrop-blur-md max-lg:p-3 ${i < items.length - 2 ? "max-lg:hidden" : ""}`}
          >
            <div className="flex items-start gap-3">
              <ToneIcon tone={t.tone ?? "info"} />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium text-ink">{t.title}</div>
                {t.body && <div className="mt-0.5 text-sm text-ink-2">{t.body}</div>}
                {(t.href || t.action) && (
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1">
                    {t.action && (
                      <button
                        type="button"
                        onClick={() => {
                          dismiss(t.id);
                          t.action!.onClick();
                        }}
                        className="text-sm font-medium text-ink underline decoration-[color:var(--line-2)] underline-offset-[3px] hover:decoration-[color:var(--ink)]"
                      >
                        {t.action.label}
                      </button>
                    )}
                    {t.href && (
                      <a href={t.href} target="_blank" rel="noreferrer" className="link text-sm">
                        {t.hrefLabel ?? "View on Solana Explorer"}
                      </a>
                    )}
                  </div>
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
