"use client";

/**
 * Bot labels. The team runs a few automated wallets on devnet (market makers, an arbitrageur, personas).
 * The indexer lists them at /api/indexer/bots; everywhere an address is shown, a bot gets its name and a
 * small "bot" tag, and lists that mix people and bots offer a "Hide bots" switch (remembered per browser).
 */
import { useEffect, useState } from "react";
import { httpIndexer, type BotRow } from "@/lib/data/indexer";
import { shortAddr } from "@/lib/format";
import { explorerAddr } from "@/components/ui/Toast";

const TTL_MS = 10 * 60_000;
let cache: { at: number; map: Map<string, BotRow> } | null = null;
let inflight: Promise<Map<string, BotRow>> | null = null;

function loadBots(): Promise<Map<string, BotRow>> {
  if (cache && Date.now() - cache.at < TTL_MS) return Promise.resolve(cache.map);
  if (!inflight) {
    inflight = httpIndexer
      .bots()
      .then((rows) => {
        const map = new Map(rows.filter((r) => r && r.address).map((r) => [r.address, r]));
        cache = { at: Date.now(), map };
        return map;
      })
      .catch(() => cache?.map ?? new Map<string, BotRow>())
      .finally(() => {
        inflight = null;
      });
  }
  return inflight;
}

/** Bot wallets by address. Empty until the first answer (and in preview mode, where there are no bots). */
export function useBots(): Map<string, BotRow> {
  const [map, setMap] = useState<Map<string, BotRow>>(() => cache?.map ?? new Map());
  useEffect(() => {
    let stop = false;
    loadBots().then((m) => !stop && setMap(m));
    return () => {
      stop = true;
    };
  }, []);
  return map;
}

const HIDE_KEY = "ifonly:hide-bots";
const HIDE_EVENT = "ifonly:hide-bots";

/** Shared "Hide bots" preference. Off by default, so the market looks as it is. */
export function useHideBots(): [boolean, (v: boolean) => void] {
  const [hide, setHide] = useState(false);
  useEffect(() => {
    const read = () => {
      try {
        setHide(localStorage.getItem(HIDE_KEY) === "1");
      } catch {}
    };
    read();
    window.addEventListener(HIDE_EVENT, read);
    window.addEventListener("storage", read);
    return () => {
      window.removeEventListener(HIDE_EVENT, read);
      window.removeEventListener("storage", read);
    };
  }, []);
  const set = (v: boolean) => {
    setHide(v);
    try {
      localStorage.setItem(HIDE_KEY, v ? "1" : "0");
    } catch {}
    window.dispatchEvent(new Event(HIDE_EVENT));
  };
  return [hide, set];
}

export function BotTag({ className = "" }: { className?: string }) {
  return (
    <span
      title="An automated wallet run by If Only"
      className={`inline-flex h-4 shrink-0 items-center rounded-full border border-line px-1.5 font-sans text-[10px] font-medium leading-none text-ink-2 ${className}`}
    >
      bot
    </span>
  );
}

/** A wallet: the bot's name and tag, or the short address. Links to the explorer when `link` is set. */
export function Who({ address, bots, link = false, n = 4, className = "" }: { address: string; bots: Map<string, BotRow>; link?: boolean; n?: number; className?: string }) {
  const bot = bots.get(address);
  const label = bot ? (
    <span className="truncate text-ink">{bot.name}</span>
  ) : (
    <span className="truncate font-mono text-xs text-ink-2">{shortAddr(address, n)}</span>
  );
  const inner = (
    <>
      {label}
      {bot && <BotTag />}
    </>
  );
  const cls = `inline-flex min-w-0 max-w-full items-center gap-1.5 ${className}`;
  return link ? (
    <a href={explorerAddr(address)} target="_blank" rel="noreferrer" title={bot ? `${bot.name}: ${bot.blurb}` : address} className={`${cls} underline-offset-2 hover:underline`}>
      {inner}
    </a>
  ) : (
    <span title={bot ? `${bot.name}: ${bot.blurb}` : address} className={cls}>
      {inner}
    </span>
  );
}

/** Small switch for lists that mix people and bots. */
export function HideBotsToggle({ hide, onChange, className = "" }: { hide: boolean; onChange: (v: boolean) => void; className?: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={hide}
      onClick={() => onChange(!hide)}
      className={`inline-flex h-7 shrink-0 items-center gap-2 rounded-full border border-line bg-surface pl-1 pr-3 text-xs font-medium text-ink-2 transition-colors hover:text-ink ${className}`}
    >
      <span aria-hidden="true" className={`relative h-5 w-8 rounded-full transition-colors ${hide ? "bg-ink" : "bg-raised shadow-[inset_0_0_0_1px_var(--line-2)]"}`}>
        <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-surface shadow-sm transition-[left] ${hide ? "left-[14px]" : "left-0.5"}`} />
      </span>
      Hide bots
    </button>
  );
}
