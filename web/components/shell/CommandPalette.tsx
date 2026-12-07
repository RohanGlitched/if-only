"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { useData } from "@/components/data/DataProvider";
import { useTrader } from "@/lib/tx/useTrader";
import { odds } from "@/lib/format";
import { Kbd, OddsBar } from "@/components/ui/primitives";

interface Item {
  id: string;
  group: "Events" | "Markets" | "Pages" | "Actions";
  label: string;
  hint?: string;
  p?: number | null;
  run: () => void;
}

export function CommandPalette() {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [idx, setIdx] = useState(0);
  const router = useRouter();
  const { views } = useData();
  const { run } = useTrader();
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      const typing = t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable);
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((o) => !o);
      } else if (e.key === "/" && !typing) {
        e.preventDefault();
        setOpen(true);
      }
    };
    const onOpen = () => setOpen(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener("ifonly:palette", onOpen);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("ifonly:palette", onOpen);
    };
  }, []);

  useEffect(() => {
    if (open) {
      setQ("");
      setIdx(0);
      setTimeout(() => inputRef.current?.focus(), 0);
    }
  }, [open]);

  const items = useMemo<Item[]>(() => {
    const go = (href: string) => () => {
      setOpen(false);
      router.push(href);
    };
    const ev: Item[] = views
      .filter((v) => v.event.id !== 0)
      .map((v) => ({
        id: `e${v.event.id}`,
        group: "Events" as const,
        label: v.event.question,
        hint: v.event.status === "open" ? undefined : v.event.status === "resolved" ? "Resolved" : "Landed",
        p: v.event.status === "open" ? v.pAmm : null,
        run: go(`/trade/${v.event.id}`),
      }));
    const reality = views.find((v) => v.event.id === 0);
    const mk: Item[] = (reality?.markets ?? []).map((m, i) => ({
      id: `m${i}`,
      group: "Markets" as const,
      label: `${m.symbol} perpetual`,
      hint: "Reality",
      run: go(`/trade/0?m=${i}`),
    }));
    const pages: Item[] = [
      ["Home", "/"],
      ["All events", "/events"],
      ["Portfolio", "/portfolio"],
      ["World Vault", "/vault"],
      ["Stats and revenue", "/stats"],
      ["Docs", "/docs"],
      ["Android app", "/android"],
      ["Fork chart lab", "/lab/fork"],
    ].map(([l, h]) => ({ id: `p${h}`, group: "Pages" as const, label: l, run: go(h) }));
    const actions: Item[] = [
      {
        id: "a-faucet",
        group: "Actions",
        label: "Get 1,000 practice USDC",
        run: () => {
          setOpen(false);
          run({ kind: "faucet" }, { pending: "Sending 1,000 practice USDC…", done: "Added 1,000 practice USDC" });
        },
      },
      { id: "a-create", group: "Actions", label: "Create an event", run: go("/events#create") },
      {
        id: "a-wallet",
        group: "Actions",
        label: "Connect a wallet",
        run: () => {
          setOpen(false);
          window.dispatchEvent(new Event("ifonly:open-wallet"));
        },
      },
      {
        id: "a-theme",
        group: "Actions",
        label: "Switch light or dark theme",
        run: () => {
          const cur = document.documentElement.getAttribute("data-theme") === "light" ? "dark" : "light";
          document.documentElement.setAttribute("data-theme", cur);
          try {
            localStorage.setItem("ifonly.theme", cur);
          } catch {}
          setOpen(false);
        },
      },
    ];
    return [...ev, ...mk, ...pages, ...actions];
  }, [views, router, run]);

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return items;
    const words = s.split(/\s+/);
    return items.filter((i) => words.every((w) => `${i.label} ${i.group} ${i.hint ?? ""}`.toLowerCase().includes(w)));
  }, [q, items]);

  useEffect(() => setIdx(0), [q]);
  useEffect(() => {
    listRef.current?.querySelector(`[data-idx="${idx}"]`)?.scrollIntoView({ block: "nearest" });
  }, [idx]);

  if (!open) return null;

  let lastGroup = "";
  return (
    <div className="fixed inset-0 z-[90] flex items-start justify-center px-3 pt-[12vh]" role="presentation">
      <button type="button" aria-label="Close search" onClick={() => setOpen(false)} className="absolute inset-0 bg-[rgb(4_6_16/0.62)] backdrop-blur-[3px]" />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Search"
        className="pop-enter relative w-full max-w-[640px] overflow-hidden rounded-[14px] border border-line-2 bg-surface shadow-[var(--popover-shadow)]"
      >
        <div className="flex items-center gap-3 border-b border-line px-4">
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true" className="text-ink-3">
            <circle cx="7" cy="7" r="4.8" stroke="currentColor" strokeWidth="1.5" />
            <path d="M10.5 10.5L14 14" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
          <input
            ref={inputRef}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setIdx((i) => Math.min(filtered.length - 1, i + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setIdx((i) => Math.max(0, i - 1));
              } else if (e.key === "Enter") {
                e.preventDefault();
                filtered[idx]?.run();
              } else if (e.key === "Escape") setOpen(false);
            }}
            placeholder="Jump to an event, a market or an action"
            aria-label="Search"
            aria-controls="palette-list"
            aria-activedescendant={filtered[idx] ? `pal-${filtered[idx].id}` : undefined}
            className="h-14 flex-1 bg-transparent text-base text-ink outline-none placeholder:text-ink-3"
          />
          <Kbd>Esc</Kbd>
        </div>
        <ul id="palette-list" ref={listRef} role="listbox" className="scroll-quiet max-h-[52vh] overflow-y-auto p-2">
          {filtered.length === 0 && <li className="px-3 py-8 text-center text-sm text-ink-2">Nothing matches “{q}”.</li>}
          {filtered.map((it, i) => {
            const head = it.group !== lastGroup;
            lastGroup = it.group;
            return (
              <li key={it.id} role="presentation">
                {head && <div className="px-3 pt-3 pb-1.5 text-xs text-ink-3">{it.group}</div>}
                <div
                  id={`pal-${it.id}`}
                  role="option"
                  aria-selected={i === idx}
                  data-idx={i}
                  onMouseMove={() => setIdx(i)}
                  onClick={it.run}
                  className={`flex min-h-10 cursor-pointer items-center gap-3 rounded-[8px] px-3 py-2 text-sm ${i === idx ? "bg-raised text-ink" : "text-ink-2"}`}
                >
                  <span className="min-w-0 flex-1 truncate">{it.label}</span>
                  {it.p != null && (
                    <span className="num flex items-center gap-2 text-xs">
                      <span className="text-yes-ink">YES {odds(it.p)}</span>
                      <OddsBar p={it.p} thin className="w-14" />
                      <span className="text-no-ink">NO {odds(1 - it.p)}</span>
                    </span>
                  )}
                  {it.hint && <span className="text-xs text-ink-3">{it.hint}</span>}
                </div>
              </li>
            );
          })}
        </ul>
        <div className="flex items-center gap-4 border-t border-line px-4 py-2.5 text-xs text-ink-3">
          <span className="flex items-center gap-1.5"><Kbd>↑</Kbd><Kbd>↓</Kbd> to move</span>
          <span className="flex items-center gap-1.5"><Kbd>Enter</Kbd> to open</span>
          <span className="ml-auto flex items-center gap-1.5"><Kbd>⌘K</Kbd> or <Kbd>/</Kbd> anywhere</span>
        </div>
      </div>
    </div>
  );
}
