"use client";

/**
 * The v2 page kit for the data pages (/portfolio, /vault, /stats): hairlines instead of boxes, display numerals,
 * and the one gradient the system allows: each world's light from its own edge.
 */
import type { ReactNode } from "react";

/** Page frame with the two worlds' light pooled at the top edges, so every data page sits in the same night. */
export function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="relative isolate w-full overflow-x-clip">
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[560px]">
        <div className="absolute inset-0" style={{ background: "radial-gradient(48% 70% at 0% 0%, var(--yes-glow), transparent 72%)" }} />
        <div className="absolute inset-0" style={{ background: "radial-gradient(48% 70% at 100% 0%, var(--no-glow), transparent 72%)" }} />
      </div>
      <div className="mx-auto w-full max-w-[1320px] px-4 pt-10 pb-24 md:px-8 md:pt-16 md:pb-32">{children}</div>
    </div>
  );
}

/** Title, lede and an optional aside, aligned on the baseline. */
export function Header({ title, lede, aside }: { title: ReactNode; lede?: ReactNode; aside?: ReactNode }) {
  return (
    <header className="flex flex-col gap-6 md:flex-row md:items-end md:justify-between">
      <div className="max-w-[720px]">
        <h1 className="display text-[31px] text-ink md:text-[49px]">{title}</h1>
        {lede && <p className="mt-4 max-w-[64ch] text-base text-pretty text-ink-2 md:text-lg md:leading-[30px]">{lede}</p>}
      </div>
      {aside && <div className="shrink-0">{aside}</div>}
    </header>
  );
}

export interface Fig {
  label: ReactNode;
  value: ReactNode;
  sub?: ReactNode;
}

/**
 * The headline figures: one lead number in large display numerals, then the rest in a row divided by hairlines.
 * No cards: the rule above and below is the structure.
 */
export function HeroFigures({ lead, rest }: { lead: Fig; rest: Fig[] }) {
  return (
    <div className="mt-10 border-y border-line md:mt-14">
      <div className="grid md:grid-cols-[minmax(0,1.25fr)_minmax(0,2fr)]">
        <div className="min-w-0 py-6 md:py-8 md:pr-10">
          <div className="text-sm text-ink-2">{lead.label}</div>
          <div className="display-num mt-3 truncate text-[49px] text-ink md:text-[80px]">{lead.value}</div>
          {lead.sub && <div className="num mt-3 text-sm text-ink-3">{lead.sub}</div>}
        </div>
        <dl
          className={`grid grid-cols-2 border-t border-line md:border-t-0 md:border-l ${rest.length >= 3 ? "md:grid-cols-3" : "md:grid-cols-2"} [&>*:nth-child(even)]:border-l [&>*:nth-child(n+3)]:border-t ${
            rest.length >= 3 ? "md:[&>*]:border-l md:[&>*:nth-child(3n+1)]:border-l-0 md:[&>*:nth-child(n+3)]:border-t-0 md:[&>*:nth-child(n+4)]:border-t" : ""
          } [&>*:last-child:nth-child(odd)]:col-span-2 md:[&>*:last-child:nth-child(odd)]:col-span-1`}
        >
          {rest.map((f, i) => (
            <div key={i} className="min-w-0 border-line px-4 py-5 first:pl-0 md:flex md:flex-col md:justify-end md:px-8 md:py-8 md:first:pl-8 max-md:[&:nth-child(odd)]:pl-0">
              <dt className="truncate text-xs text-ink-2 md:text-sm">{f.label}</dt>
              <dd className="display-num mt-2 truncate text-[25px] text-ink md:text-[31px]">{f.value}</dd>
              {f.sub && <dd className="num mt-1.5 line-clamp-2 text-xs text-ink-3">{f.sub}</dd>}
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}

/** A row of figures between hairlines, separated by vertical hairlines. */
export function Ledger({ items, cols = 4 }: { items: Fig[]; cols?: 2 | 3 | 4 }) {
  const lg = { 2: "md:grid-cols-2", 3: "md:grid-cols-3", 4: "md:grid-cols-4" }[cols];
  return (
    <dl
      className={`grid grid-cols-2 border-y border-line ${lg} [&>*:nth-child(even)]:border-l [&>*:nth-child(n+3)]:border-t ${
        cols === 4
          ? "md:[&>*]:border-l md:[&>*:nth-child(4n+1)]:border-l-0 md:[&>*:nth-child(n+3)]:border-t-0 md:[&>*:nth-child(n+5)]:border-t"
          : cols === 3
            ? "md:[&>*]:border-l md:[&>*:nth-child(3n+1)]:border-l-0 md:[&>*:nth-child(n+3)]:border-t-0 md:[&>*:nth-child(n+4)]:border-t"
            : ""
      }`}
    >
      {items.map((f, i) => (
        <div key={i} className={`min-w-0 border-line py-4 pr-4 pl-4 md:py-5 md:pr-6 md:pl-6 max-md:[&:nth-child(odd)]:pl-0 ${cols === 4 ? "md:[&:nth-child(4n+1)]:pl-0" : cols === 3 ? "md:[&:nth-child(3n+1)]:pl-0" : "md:[&:nth-child(odd)]:pl-0"}`}>
          <dt className="truncate text-xs text-ink-2">{f.label}</dt>
          <dd className="display-num mt-1.5 truncate text-[20px] text-ink md:text-[25px]">{f.value}</dd>
          {f.sub && <dd className="num mt-1 truncate text-xs text-ink-3">{f.sub}</dd>}
        </div>
      ))}
    </dl>
  );
}

/** A section opened by a fading hairline rule; space comes from rhythm, not boxes. */
export function Sect({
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
    <section id={id} data-rail={rail} aria-labelledby={id ? `${id}-h` : undefined} className={`mt-20 scroll-mt-24 md:mt-28 ${className}`}>
      <div className="flex flex-col items-start gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="max-w-[680px]">
          <h2 id={id ? `${id}-h` : undefined} className="display text-[25px] text-ink md:text-[31px]">
            {title}
          </h2>
          {lede && <p className="mt-3 text-sm text-pretty text-ink-2 md:text-base md:leading-[26px]">{lede}</p>}
        </div>
        {aside}
      </div>
      <div className="mt-7 md:mt-9">{children}</div>
    </section>
  );
}

/** The one container the data pages use: for tables and forms that need a surface to sit on. */
export function Surface({ children, className = "", as = "div" }: { children: ReactNode; className?: string; as?: "div" | "ul" | "ol" | "form" }) {
  const C = as;
  return <C className={`overflow-hidden rounded-[12px] border border-line bg-[color:color-mix(in_srgb,var(--surface)_70%,transparent)] ${className}`}>{children}</C>;
}

/**
 * A split bar: YES on the left, NO on the right, the seam at the proportion. An optional neutral Reality segment
 * sits first. Values of zero collapse their segment; an all-zero bar rests at the middle, drawn as hairline.
 */
export function SplitBar({
  yes,
  no,
  reality = 0,
  height = 8,
  className = "",
  label,
  dimYes,
  dimNo,
}: {
  yes: number;
  no: number;
  reality?: number;
  height?: number;
  className?: string;
  label?: string;
  dimYes?: boolean;
  dimNo?: boolean;
}) {
  const y = Math.max(0, yes);
  const n = Math.max(0, no);
  const r = Math.max(0, reality);
  const t = y + n + r;
  const empty = !(t > 0);
  const pr = empty ? 0 : r / t;
  const py = empty ? 0.5 : y / t;
  const pn = empty ? 0.5 : n / t;
  return (
    <span role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true} className={`relative flex w-full items-center ${className}`} style={{ height }}>
      {pr > 0 && <span className="h-full rounded-l-full bg-ink-3 transition-[width] duration-700 ease-out" style={{ width: `${pr * 100}%`, marginRight: 2 }} />}
      <span
        className={`h-full transition-[width,opacity] duration-700 ease-out ${pr > 0 ? "" : "rounded-l-full"} ${empty ? "bg-line-2" : "bg-yes"} ${dimYes ? "opacity-30" : ""}`}
        style={{ width: `${py * 100}%` }}
      />
      <span
        aria-hidden="true"
        className="relative z-[1] w-[2px] shrink-0 rounded-full bg-ink shadow-[0_0_8px_color-mix(in_srgb,var(--ink)_55%,transparent)]"
        style={{ height: height + 8 }}
      />
      <span className={`h-full rounded-r-full transition-[width,opacity] duration-700 ease-out ${empty ? "bg-line-2" : "bg-no"} ${dimNo ? "opacity-30" : ""}`} style={{ width: `${pn * 100}%` }} />
    </span>
  );
}

/** World name with its dot, in the world's ink. */
export function WorldName({ w, children }: { w: 0 | 1; children?: ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-2 ${w === 0 ? "text-yes-ink" : "text-no-ink"}`}>
      <span aria-hidden="true" className={`h-2 w-2 rounded-full ${w === 0 ? "bg-yes shadow-[0_0_8px_var(--yes)]" : "bg-no shadow-[0_0_8px_var(--no)]"}`} />
      {children ?? (w === 0 ? "YES world" : "NO world")}
    </span>
  );
}

/** Light from a world's own edge, for a panel that belongs to that world. */
export function worldLight(w: 0 | 1, strength = 1): React.CSSProperties {
  return {
    background: `radial-gradient(120% 120% at ${w === 0 ? "0% 0%" : "100% 0%"}, ${w === 0 ? "var(--yes-glow)" : "var(--no-glow)"}, transparent 70%)`,
    opacity: strength,
  };
}

/** Rows of a definition list, term on the left and its plain-words body on the right, between hairlines. */
export function TermRows({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="border-t border-line">
      {items.map(([t, b]) => (
        <div key={t} className="grid gap-2 border-b border-line py-5 md:grid-cols-[minmax(0,4fr)_minmax(0,8fr)] md:gap-10 md:py-6">
          <dt className="text-base font-semibold text-ink">{t}</dt>
          <dd className="max-w-[72ch] text-sm leading-[22px] text-ink-2 md:text-[15px] md:leading-[24px]">{b}</dd>
        </div>
      ))}
    </dl>
  );
}
