"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Wordmark } from "./Logo";
import { DataBadge } from "./TopBar";
import { ThemeToggle } from "./ThemeToggle";
import { useData } from "@/components/data/DataProvider";
import { explorerAddr } from "@/components/ui/Toast";
import { shortAddr, usd } from "@/lib/format";
import { ANDROID_PAGE, REPO_URL } from "@/lib/site";

const COLS: { title: string; links: { href: string; label: string }[] }[] = [
  {
    title: "Trade",
    links: [
      { href: "/events", label: "Terminal" },
      { href: "/trade/0", label: "Reality perps" },
      { href: "/events", label: "All events" },
      { href: "/events#propose", label: "Propose an event" },
      { href: "/portfolio", label: "Portfolio" },
    ],
  },
  {
    title: "Earn and data",
    links: [
      { href: "/vault", label: "World Vault" },
      { href: "/stats", label: "Stats and revenue" },
      { href: "/docs#impact-api", label: "Event Impact API" },
      { href: "/lab/fork", label: "Fork chart lab" },
    ],
  },
  {
    title: "Learn",
    links: [
      { href: "/#how", label: "How it works" },
      { href: "/docs#mechanism", label: "Mechanism" },
      { href: "/docs#math", label: "The math" },
      { href: "/docs#risks", label: "Risks and limits" },
      { href: "/#faq", label: "FAQ" },
    ],
  },
  {
    title: "Build",
    links: [
      { href: "/docs#sdk", label: "Branch Engine SDK" },
      { href: "/docs#api", label: "API reference" },
      { href: "/docs#accounts", label: "Program accounts" },
      { href: "/api/v1/events", label: "Events JSON" },
      { href: REPO_URL, label: "Source code" },
      { href: ANDROID_PAGE, label: "Android app" },
    ],
  },
];

export function Footer() {
  const { snapshot, mode } = useData();
  const path = usePathname();
  // The terminal is an app surface: it has its own status bar instead of the site footer.
  if (path?.startsWith("/trade")) return null;
  const programId = process.env.NEXT_PUBLIC_IFONLY_PROGRAM_ID || (mode === "chain" ? snapshot?.programId : undefined);
  const sha = process.env.NEXT_PUBLIC_BUILD_SHA;
  const repo = REPO_URL;
  const flagship = snapshot?.flagship?.[0];
  return (
    <footer className="relative mt-auto overflow-hidden border-t border-line bg-bg">
      {/* Reality's line, where both worlds meet */}
      <span aria-hidden="true" className="absolute inset-x-0 -top-px h-px bg-[linear-gradient(90deg,transparent,var(--yes)_18%,var(--ink)_50%,var(--no)_82%,transparent)] opacity-80" />
      <span aria-hidden="true" className="pointer-events-none absolute inset-0 bg-[radial-gradient(40%_120%_at_0%_0%,var(--yes-tint),transparent_70%),radial-gradient(40%_120%_at_100%_0%,var(--no-tint),transparent_70%)]" />
      <div className="relative mx-auto max-w-[1280px] px-4 pt-14 pb-10 md:px-6">
        <div className="grid grid-cols-2 gap-x-6 gap-y-10 md:grid-cols-[1.3fr_repeat(4,1fr)]">
          <div className="col-span-2 max-w-[320px] md:col-span-1">
            <Wordmark />
            <p className="mt-4 text-sm text-ink-2">
              Perps that only exist if an event happens. One dollar backs a position in each possible world, and the world that happens lands in the real market.
            </p>
            <div className="mt-5">
              <DataBadge />
            </div>
            <RealityTicker />
          </div>
          {COLS.map((c) => (
            <nav key={c.title} aria-label={c.title}>
              <div className="text-sm font-medium text-ink">{c.title}</div>
              <ul className="mt-3 flex flex-col gap-2.5">
                {c.links.map((l) => {
                  const href = l.label === "Terminal" && flagship ? `/trade/${flagship}` : l.href;
                  const ext = href.startsWith("http");
                  return (
                    <li key={l.label}>
                      {ext ? (
                        <a href={href} target="_blank" rel="noreferrer" className="text-sm text-ink-2 transition-colors hover:text-ink">
                          {l.label}
                        </a>
                      ) : (
                        <Link href={href} className="text-sm text-ink-2 transition-colors hover:text-ink">
                          {l.label}
                        </Link>
                      )}
                    </li>
                  );
                })}
              </ul>
            </nav>
          ))}
        </div>

        <div className="mt-12 grid gap-4 border-t border-line pt-6 text-xs text-ink-3 md:grid-cols-[1fr_auto] md:items-center">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <span>If Only runs on Solana devnet. Practice dollars have no cash value.</span>
            {programId ? (
              <a href={explorerAddr(programId)} target="_blank" rel="noreferrer" className="hover:text-ink-2">
                Program <span className="font-mono">{shortAddr(programId, 6)}</span>
              </a>
            ) : null}
            <span>Prices from Pyth</span>
            {repo && (
              <a href={repo} target="_blank" rel="noreferrer" className="hover:text-ink-2">
                Source code
              </a>
            )}
            {sha && <span className="font-mono">Build {sha.slice(0, 7)}</span>}
          </div>
          <div className="flex items-center gap-3">
            <span>Theme</span>
            <ThemeToggle />
          </div>
        </div>
      </div>
    </footer>
  );
}

/** Reality's three prices, live from the program's Pyth oracles. */
function RealityTicker() {
  const { snapshot } = useData();
  if (!snapshot?.oracles.length) return null;
  return (
    <dl className="num mt-5 flex flex-wrap gap-x-5 gap-y-1 text-xs">
      {snapshot.oracles.map((o) => (
        <div key={o.assetId} className="flex gap-1.5">
          <dt className="text-ink-3">{o.symbol}</dt>
          <dd className="text-ink">{usd(o.price)}</dd>
        </div>
      ))}
    </dl>
  );
}
