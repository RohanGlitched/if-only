"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { useData } from "@/components/data/DataProvider";
import { Num, OddsBar } from "@/components/ui/primitives";
import { odds, shortCountdown, usd } from "@/lib/format";
import { marketsLabel } from "@/lib/eventText";

export function EventRail({ activeId, activeMarket }: { activeId: number; activeMarket: number }) {
  const { views, now } = useData();
  const reality = views.find((v) => v.event.id === 0);
  const open = views.filter((v) => v.event.id !== 0 && v.event.status === "open").sort((a, b) => a.event.resolveTs - b.event.resolveTs);
  const done = views.filter((v) => v.event.id !== 0 && v.event.status !== "open").sort((a, b) => b.event.resolveTs - a.event.resolveTs)
    .filter((v, i) => i < 10 || v.event.id === activeId);
  const loading = views.length === 0;
  const navRef = useRef<HTMLElement>(null);

  // Bring the event you are on into view in the rail (without scrolling the page).
  useEffect(() => {
    const nav = navRef.current;
    const el = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!nav || !el) return;
    const top = el.offsetTop - nav.offsetTop;
    if (top < nav.scrollTop + 8 || top + el.offsetHeight > nav.scrollTop + nav.clientHeight - 8) {
      nav.scrollTo({ top: Math.max(0, top - nav.clientHeight / 3), behavior: "auto" });
    }
  }, [activeId, activeMarket, loading]);

  return (
    <nav ref={navRef} aria-label="Markets and events" className="scroll-quiet flex h-full flex-col overflow-y-auto">
      <div className="px-4 pt-4 pb-2 text-xs text-ink-2">Reality</div>
      <ul className="px-2">
        {loading &&
          [0, 1, 2].map((i) => (
            <li key={i} className="px-2 py-2.5">
              <span className="skeleton block h-4 w-full" />
            </li>
          ))}
        {reality?.markets.map((m, i) => {
          const on = activeId === 0 && activeMarket === i;
          return (
            <li key={m.symbol}>
              <Link
                href={`/trade/0?m=${i}`}
                aria-current={on ? "page" : undefined}
                className={`flex h-10 items-center justify-between rounded-[8px] px-2.5 text-sm transition-colors ${on ? "bg-raised text-ink" : "text-ink-2 hover:bg-raised/60 hover:text-ink"}`}
              >
                <span className="font-medium text-ink">{m.symbol}-PERP</span>
                <Num value={m.spot} format={(v) => usd(v)} className="text-ink" />
              </Link>
            </li>
          );
        })}
      </ul>

      <div className="mt-3 flex items-baseline justify-between px-4 pt-3 pb-2">
        <span className="text-xs text-ink-2">Events</span>
        <Link href="/events#create" className="text-xs text-ink-3 hover:text-ink">
          Create
        </Link>
      </div>
      <ul className="flex flex-col gap-0.5 px-2">
        {loading &&
          [0, 1, 2, 3].map((i) => (
            <li key={i} className="flex flex-col gap-2 px-2.5 py-3">
              <span className="skeleton block h-4 w-full" />
              <span className="skeleton block h-4 w-2/3" />
              <span className="skeleton block h-1 w-full" />
            </li>
          ))}
        {open.map((v) => {
          const on = v.event.id === activeId;
          return (
            <li key={v.event.id}>
              <Link
                href={`/trade/${v.event.id}`}
                aria-current={on ? "page" : undefined}
                className={`relative block rounded-[10px] px-2.5 py-3 transition-colors ${on ? "bg-raised" : "hover:bg-raised/60"}`}
              >
                <span className={`line-clamp-2 text-sm leading-5 ${on ? "text-ink" : "text-ink-2"}`}>{v.event.question}</span>
                <span className="mt-1 block text-xs text-ink-3">{marketsLabel(v)}</span>
                <OddsBar p={v.pAmm} thin className="mt-2.5" />
                <span className="num mt-1.5 flex items-center justify-between text-xs">
                  <span className="flex gap-2.5">
                    <span className="text-yes">YES {odds(v.pAmm)}</span>
                    <span className="text-no-ink">NO {odds(v.pAmm != null ? 1 - v.pAmm : null)}</span>
                  </span>
                  <span className="text-ink-3">{now >= v.event.closeTs ? "Closed" : shortCountdown(v.event.resolveTs - now)}</span>
                </span>
              </Link>
            </li>
          );
        })}
      </ul>

      {done.length > 0 && (
        <>
          <div className="mt-3 px-4 pt-3 pb-2 text-xs text-ink-2">Resolved and landed</div>
          <ul className="flex flex-col gap-0.5 px-2 pb-4">
            {done.map((v) => {
              const on = v.event.id === activeId;
              const w = v.event.outcome;
              return (
                <li key={v.event.id}>
                  <Link
                    href={`/trade/${v.event.id}`}
                    aria-current={on ? "page" : undefined}
                    className={`block rounded-[10px] px-2.5 py-2.5 transition-colors ${on ? "bg-raised" : "hover:bg-raised/60"}`}
                  >
                    <span className="line-clamp-2 text-sm leading-5 text-ink-2">{v.event.question}</span>
                    <span className="mt-1 flex items-center gap-1.5 text-xs text-ink-3">
                      <span className={`h-1.5 w-1.5 rounded-full ${w === 0 ? "bg-yes" : "bg-no"}`} aria-hidden="true" />
                      <span className={w === 0 ? "text-yes" : "text-no-ink"}>{w === 0 ? "YES" : "NO"}</span>
                      <span className="truncate">{v.event.status === "landed" ? "happened, landed" : "happened, landing"}</span>
                      {now - v.event.resolveTs < 1800 && <span className="ml-auto shrink-0 rounded-full border border-line px-1.5 text-[11px] leading-4 whitespace-nowrap text-ink-2">Just now</span>}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </nav>
  );
}
