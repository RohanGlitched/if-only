"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { Wordmark } from "./Logo";
import { ThemeToggle } from "./ThemeToggle";
import { WalletButton } from "@/components/wallet/WalletButton";
import { useData } from "@/components/data/DataProvider";
import { Kbd, Term } from "@/components/ui/primitives";

export const NAV = [
  { href: "/events", match: "/trade", label: "Trade" },
  { href: "/events", match: "/events", label: "Events" },
  { href: "/portfolio", match: "/portfolio", label: "Portfolio" },
  { href: "/vault", match: "/vault", label: "Vault" },
  { href: "/stats", match: "/stats", label: "Stats" },
  { href: "/docs", match: "/docs", label: "Docs" },
];

export function DataBadge({ className = "" }: { className?: string }) {
  const { mode, error } = useData();
  if (mode === "mock")
    return (
      <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-line px-2.5 py-1 text-xs text-ink-2 ${className}`}>
        <span className="h-1.5 w-1.5 rounded-full bg-ink-3" aria-hidden="true" />
        <Term tip="These numbers come from a built-in simulator used while designing. They are not live devnet data, and nothing is sent to a chain.">Preview data</Term>
      </span>
    );
  return (
    <span className={`inline-flex items-center gap-2 whitespace-nowrap rounded-full border border-line px-2.5 py-1 text-xs text-ink-2 ${className}`}>
      {error ? <span className="h-1.5 w-1.5 rounded-full bg-down" aria-hidden="true" /> : <span className="live-dot" aria-hidden="true" />}
      {error ? "Reconnecting to devnet" : "Devnet. Practice dollars"}
    </span>
  );
}

export function TopBar() {
  const path = usePathname();
  const [menu, setMenu] = useState(false);
  const { snapshot } = useData();
  const tradeHref = snapshot?.flagship?.length ? `/trade/${snapshot.flagship[0]}` : "/events";
  const hrefOf = (n: (typeof NAV)[number]) => (n.label === "Trade" ? tradeHref : n.href);
  useEffect(() => setMenu(false), [path]);

  return (
    <header className="sticky top-0 z-40 border-b border-line bg-[var(--glass)] backdrop-blur-xl backdrop-saturate-150">
      <div className="mx-auto flex h-14 max-w-[1520px] items-center gap-3 px-4 md:px-6">
        <Link href="/" className="-ml-1 flex items-center rounded-[8px] px-1 py-1" aria-label="If Only home">
          <Wordmark />
        </Link>
        <nav aria-label="Main" className="ml-4 hidden items-center gap-0.5 lg:flex">
          {NAV.map((n) => {
            const on = path?.startsWith(n.match);
            return (
              <Link
                key={n.label}
                href={hrefOf(n)}
                aria-current={on ? "page" : undefined}
                className={`relative rounded-full px-3 py-1.5 text-sm transition-colors ${on ? "text-ink after:absolute after:inset-x-3 after:-bottom-[13px] after:h-px after:bg-ink" : "text-ink-2 hover:text-ink"}`}
              >
                {n.label}
              </Link>
            );
          })}
        </nav>
        <div className="ml-auto flex items-center gap-2">
          <button
            type="button"
            onClick={() => window.dispatchEvent(new Event("ifonly:palette"))}
            className="hidden h-9 items-center gap-2 rounded-full border border-line bg-[color:color-mix(in_srgb,var(--surface)_70%,transparent)] pr-1.5 pl-3 text-sm text-ink-3 hover:border-line-2 hover:text-ink-2 md:flex"
            aria-label="Search events, markets and actions"
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <circle cx="7" cy="7" r="4.8" stroke="currentColor" strokeWidth="1.5" />
              <path d="M10.5 10.5L14 14" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
            <span className="w-[120px] text-left xl:w-[160px]">Search</span>
            <Kbd>⌘K</Kbd>
          </button>
          <span className="hidden xl:block">
            <DataBadge />
          </span>
          <ThemeToggle className="hidden sm:inline-flex" />
          <WalletButton />
          <button
            type="button"
            onClick={() => setMenu((m) => !m)}
            aria-expanded={menu}
            aria-controls="mobile-nav"
            aria-label={menu ? "Close menu" : "Open menu"}
            className="inline-flex h-9 w-9 items-center justify-center rounded-[10px] text-ink-2 hover:bg-raised hover:text-ink lg:hidden"
          >
            <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
              {menu ? (
                <path d="M4.5 4.5l9 9M13.5 4.5l-9 9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              ) : (
                <path d="M3 6h12M3 12h12" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              )}
            </svg>
          </button>
        </div>
      </div>
      {menu && (
        <nav id="mobile-nav" aria-label="Main" className="sheet-enter border-t border-line bg-bg px-4 pt-2 pb-4 lg:hidden">
          <ul className="flex flex-col">
            {NAV.map((n) => (
              <li key={n.label}>
                <Link
                  href={hrefOf(n)}
                  aria-current={path?.startsWith(n.match) ? "page" : undefined}
                  className="flex h-12 items-center border-b border-line text-base text-ink"
                >
                  {n.label}
                </Link>
              </li>
            ))}
          </ul>
          <div className="mt-3 flex items-center justify-between">
            <DataBadge />
            <ThemeToggle />
          </div>
        </nav>
      )}
    </header>
  );
}
