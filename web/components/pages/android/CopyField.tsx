"use client";

import { useState } from "react";

/** A long value (a hash or a command) in monospace that wraps cleanly, with a copy button. */
export function CopyField({ label, value, breakAt }: { label: string; value: string; breakAt?: string }) {
  const [done, setDone] = useState(false);
  // wrap only at the separator (66:FA:…), never inside a pair; break anywhere when there is none
  const sep = breakAt ?? "";
  const parts = sep ? value.split(sep) : null;
  return (
    <div className="flex items-center gap-3 rounded-[8px] border border-line bg-[color:color-mix(in_srgb,var(--bg)_55%,var(--surface))] py-2.5 pr-2.5 pl-4">
      <code className={`min-w-0 flex-1 font-mono text-[13px] leading-[22px] text-ink select-all ${parts ? "break-normal" : "break-all"}`}>
        {parts
          ? parts.map((x, i) => (
              <span key={i}>
                <span className="whitespace-nowrap">
                  {x}
                  {i < parts.length - 1 && sep.trim() ? sep : ""}
                </span>
                {i < parts.length - 1 && (sep.trim() ? <wbr /> : " ")}
              </span>
            ))
          : value}
      </code>
      <button
        type="button"
        aria-label={`Copy ${label}`}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            setDone(true);
            setTimeout(() => setDone(false), 1600);
          } catch {
            // the value stays selectable by hand
          }
        }}
        className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border border-line-2 px-2.5 text-xs font-medium text-ink-2 transition-colors hover:border-ink-3 hover:text-ink"
      >
        {done ? (
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
            <path d="M2.5 6.5l2.2 2.2 4.8-5" stroke="var(--up)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        ) : (
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
            <rect x="3.75" y="3.75" width="6.5" height="6.5" rx="1.5" stroke="currentColor" strokeWidth="1.2" />
            <path d="M8.25 2.25v-.5a1 1 0 0 0-1-1h-5.5a1 1 0 0 0-1 1v5.5a1 1 0 0 0 1 1h.5" stroke="currentColor" strokeWidth="1.2" />
          </svg>
        )}
        <span aria-live="polite">{done ? "Copied" : "Copy"}</span>
      </button>
    </div>
  );
}
