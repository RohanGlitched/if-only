"use client";

import { useEffect, useState } from "react";

export interface TocItem {
  id: string;
  label: string;
  /** nested items render indented */
  sub?: boolean;
  /** a group label shown above the first item of each group */
  group?: string;
}

function useActiveSection(ids: string[]): string {
  const [active, setActive] = useState(ids[0] ?? "");
  useEffect(() => {
    const els = ids.map((id) => document.getElementById(id)).filter((e): e is HTMLElement => !!e);
    if (!els.length) return;
    const onScroll = () => {
      // the last section whose top has passed 30% of the viewport
      const line = window.innerHeight * 0.3;
      let cur = els[0].id;
      for (const el of els) {
        if (el.getBoundingClientRect().top - line <= 0) cur = el.id;
        else break;
      }
      // at the very bottom, the last section wins
      if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) cur = els[els.length - 1].id;
      setActive(cur);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, [ids]);
  return active;
}

export function DocsToc({ items }: { items: TocItem[] }) {
  const active = useActiveSection(items.map((i) => i.id));
  // a group label above the first item of each group; the first label sits flush
  const heads = items.map((it, i) => (it.group && it.group !== items[i - 1]?.group ? it.group : null));
  const firstHead = heads.findIndex((h) => h !== null);
  const at = items.findIndex((i) => i.id === active);
  return (
    <nav aria-label="On this page" className="scroll-quiet sticky top-[88px] max-h-[calc(100dvh-112px)] overflow-y-auto pr-3 pb-8">
      <ul className="relative flex flex-col">
        {items.map((it, i) => {
          const on = it.id === active;
          const read = i < at;
          const head = heads[i];
          return (
            <li key={it.id}>
              {head && <div className={`mb-2 pl-4 text-xs font-medium text-ink-3 ${i > firstHead ? "mt-6" : ""}`}>{head}</div>}
              <a
                href={`#${it.id}`}
                aria-current={on ? "location" : undefined}
                className={`relative block rounded-[8px] py-[7px] text-sm transition-colors ${it.sub ? "pl-7" : "pl-4"} ${on ? "font-medium text-ink" : "text-ink-2 hover:text-ink"}`}
              >
                {/* the same seam as the page rail: read sections lit azure, the current one the seam, the rest amber-dim */}
                <span
                  aria-hidden="true"
                  className={`absolute inset-y-0 left-0 transition-[width,background-color,box-shadow] duration-300 ${
                    on
                      ? "w-[2px] rounded-full bg-ink shadow-[-2px_0_6px_-1px_var(--yes),2px_0_6px_-1px_var(--no)]"
                      : read
                        ? "w-px bg-[color:color-mix(in_srgb,var(--yes)_65%,transparent)]"
                        : "w-px bg-[color:color-mix(in_srgb,var(--no)_30%,var(--line))]"
                  }`}
                />
                {it.label}
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

export function MobileToc({ items }: { items: TocItem[] }) {
  const [open, setOpen] = useState(false);
  const active = useActiveSection(items.map((i) => i.id));
  const cur = items.find((i) => i.id === active);
  return (
    <div className="sticky top-14 z-30 -mx-4 border-b border-line bg-[var(--glass)] px-4 backdrop-blur-xl lg:hidden">
      <button
        type="button"
        aria-expanded={open}
        aria-controls="mobile-toc"
        onClick={() => setOpen((o) => !o)}
        className="flex h-12 w-full items-center justify-between text-left text-sm"
      >
        <span className="min-w-0 truncate">
          <span className="text-ink-2">On this page: </span>
          <span className="text-ink">{cur?.label ?? "Overview"}</span>
        </span>
        <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true" className={`shrink-0 text-ink-2 transition-transform ${open ? "rotate-180" : ""}`}>
          <path d="M3 5.5l4 4 4-4" stroke="currentColor" strokeWidth="1.5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open && (
        <ul id="mobile-toc" className="sheet-enter scroll-quiet max-h-[60dvh] overflow-y-auto pb-3">
          {items.map((it) => (
            <li key={it.id}>
              <a
                href={`#${it.id}`}
                onClick={() => setOpen(false)}
                className={`flex h-11 items-center border-t border-line text-sm ${it.sub ? "pl-4" : ""} ${it.id === active ? "font-medium text-ink" : "text-ink-2"}`}
              >
                {it.label}
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
