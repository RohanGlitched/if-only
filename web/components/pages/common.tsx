"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useData } from "@/components/data/DataProvider";
import { httpIndexer, type Indexer } from "@/lib/data/indexer";
import { mockIndexer } from "@/lib/data/mock";

/** The indexer for the current data mode: the preview simulator, or the live /api/indexer proxy. */
export function useIndexer(): Indexer {
  const { mode } = useData();
  return mode === "mock" ? mockIndexer : httpIndexer;
}

/**
 * Load something from the indexer and refresh it on an interval.
 * `data` stays null until the first answer; `error` says what failed in plain words.
 */
export function useIndexed<T>(load: (ix: Indexer) => Promise<T>, deps: unknown[], refreshMs = 15_000) {
  const ix = useIndexer();
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let stop = false;
    const run = () =>
      load(ix)
        .then((d) => {
          if (!stop) {
            setData(d);
            setError(null);
          }
        })
        .catch(() => {
          if (!stop) setError("History is not available right now. It refreshes on its own.");
        });
    run();
    const id = setInterval(run, refreshMs);
    return () => {
      stop = true;
      clearInterval(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ix, refreshMs, ...deps]);
  return { data, error };
}

export function PageHeader({ title, lede, aside }: { title: ReactNode; lede?: ReactNode; aside?: ReactNode }) {
  return (
    <div className="flex flex-col gap-6 md:flex-row md:items-end md:justify-between">
      <div className="max-w-[680px]">
        <h1 className="display text-[25px] leading-[1.2] text-ink md:text-[31px]">{title}</h1>
        {lede && <p className="mt-3 text-base text-ink-2 md:text-lg md:leading-[30px]">{lede}</p>}
      </div>
      {aside && <div className="shrink-0">{aside}</div>}
    </div>
  );
}

export function PageShell({ children }: { children: ReactNode }) {
  return <div className="mx-auto w-full max-w-[1280px] px-4 pt-10 pb-20 md:px-6 md:pt-14 md:pb-28">{children}</div>;
}

/** A calm section with a heading row; space comes from rhythm, not boxes. */
export function Section({
  id,
  title,
  lede,
  aside,
  children,
  className = "",
  rail,
}: {
  id?: string;
  title: ReactNode;
  lede?: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
  /** a short name for the page's seam rail; needs `id` */
  rail?: string;
}) {
  return (
    <section id={id} data-rail={rail} aria-labelledby={id ? `${id}-h` : undefined} className={`mt-16 scroll-mt-24 md:mt-24 ${className}`}>
      <div className="flex flex-col items-start gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="max-w-[640px]">
          <h2 id={id ? `${id}-h` : undefined} className="display text-xl text-ink md:text-[25px] md:leading-[32px]">
            {title}
          </h2>
          {lede && <p className="mt-2 text-sm text-ink-2 md:text-base">{lede}</p>}
        </div>
        {aside}
      </div>
      <div className="mt-6 md:mt-8">{children}</div>
    </section>
  );
}

/** Figure row: label over value on one surface, divided by 1px hairlines (no boxed cards). */
export function Figures({ items, cols = 4 }: { items: { label: ReactNode; value: ReactNode; sub?: ReactNode }[]; cols?: 3 | 4 | 5 | 6 }) {
  const lg = { 3: "lg:grid-cols-3", 4: "lg:grid-cols-4", 5: "lg:grid-cols-5", 6: "lg:grid-cols-6" }[cols];
  const lcm = cols % 2 === 0 ? cols : cols * 2;
  const pad = (lcm - (items.length % lcm)) % lcm;
  return (
    <dl className={`grid grid-cols-2 gap-px overflow-hidden rounded-[14px] border border-line bg-line ${lg}`}>
      {items.map((it, i) => (
        <div key={i} className="min-w-0 bg-surface px-4 py-4 md:px-6 md:py-5">
          <dt className="truncate text-xs text-ink-2">{it.label}</dt>
          <dd className="mt-1.5 truncate text-lg font-semibold text-ink md:text-xl">{it.value}</dd>
          {it.sub && <dd className="num mt-0.5 truncate text-xs text-ink-3">{it.sub}</dd>}
        </div>
      ))}
      {Array.from({ length: pad }).map((_, i) => (
        <div key={`pad${i}`} aria-hidden="true" className={`bg-surface ${i >= pad - (pad % 2) && cols % 2 === 1 ? "" : ""}`} />
      ))}
    </dl>
  );
}

/** Notice shown wherever preview numbers appear, so they are never mistaken for live devnet data. */
export function PreviewNote() {
  const { mode } = useData();
  if (mode !== "mock") return null;
  return (
    <p className="mt-4 text-xs text-ink-3">
      Preview data from the built-in simulator. Live devnet figures replace it once the program is connected.
    </p>
  );
}

export function TableSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="flex flex-col gap-3 p-5" aria-label="Loading">
      {Array.from({ length: rows }).map((_, i) => (
        <span key={i} className="skeleton block h-5" style={{ width: `${92 - (i % 3) * 12}%` }} />
      ))}
    </div>
  );
}

export function SideTag({ size }: { size: number }) {
  const long = size > 0;
  return <span className={`text-sm font-medium ${long ? "text-up" : "text-down"}`}>{long ? "Long" : "Short"}</span>;
}

export function PnlText({ v, format }: { v: number; format: (n: number) => string }) {
  const cls = v > 0.004 ? "text-up" : v < -0.004 ? "text-down" : "text-ink-2";
  return <span className={`num ${cls}`}>{format(v)}</span>;
}
