import type { ReactNode } from "react";

/** A top-level docs section: display heading, generous rhythm, anchor link, a hairline above. */
export function DocSection({ id, title, children, lede }: { id: string; title: string; children: ReactNode; lede?: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-h`} className="scroll-mt-[120px] pt-14 pb-6 first:pt-0 lg:scroll-mt-[88px] [&+&]:border-t [&+&]:border-line">
      <h2 id={`${id}-h`} className="group display flex items-baseline gap-3 text-[25px] text-ink md:text-[31px]">
        {title}
        <a
          href={`#${id}`}
          aria-label={`Link to ${title}`}
          className="text-[0.6em] font-normal text-ink-3 opacity-0 transition-opacity group-hover:opacity-100 hover:text-ink-2 focus-visible:opacity-100"
          style={{ fontVariationSettings: '"wdth" 100' }}
        >
          #
        </a>
      </h2>
      {lede && <p className="mt-4 max-w-[64ch] text-lg leading-[30px] text-pretty text-ink-2">{lede}</p>}
      <div className="mt-7">{children}</div>
    </section>
  );
}

export function H3({ id, children }: { id?: string; children: ReactNode }) {
  return (
    <h3 id={id} className="mt-12 mb-3 scroll-mt-[120px] text-[17px] leading-[26px] font-semibold tracking-[-0.005em] text-ink first:mt-0 lg:scroll-mt-[88px]">
      {children}
    </h3>
  );
}

export function P({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <p className={`my-4 max-w-[68ch] text-[16px] leading-[1.7] text-pretty text-ink/85 ${className}`}>{children}</p>;
}

export function UL({ children }: { children: ReactNode }) {
  return <ul className="my-5 flex max-w-[68ch] list-none flex-col gap-3 text-[16px] leading-[1.65] text-ink/85">{children}</ul>;
}

export function LI({ children }: { children: ReactNode }) {
  return (
    <li className="relative pl-6">
      {/* a tiny fork: Reality's stem, splitting into the two worlds */}
      <svg aria-hidden="true" viewBox="0 0 12 10" className="absolute top-[0.5em] left-0 h-[10px] w-[12px]" fill="none">
        <path d="M0.5 5H4" stroke="var(--ink-3)" strokeWidth="1.2" strokeLinecap="round" />
        <path d="M4 5C6.5 5 7 1.5 11.5 1.5" stroke="var(--yes)" strokeWidth="1.2" strokeLinecap="round" />
        <path d="M4 5C6.5 5 7 8.5 11.5 8.5" stroke="var(--no)" strokeWidth="1.2" strokeLinecap="round" />
      </svg>
      {children}
    </li>
  );
}

/** A quiet callout for one key fact, lit from its world's edge when it belongs to one. Not a warning box. */
export function Note({ children, tone }: { children: ReactNode; tone?: "yes" | "no" }) {
  const bar = tone === "yes" ? "bg-yes" : tone === "no" ? "bg-no" : "bg-line-2";
  const glow = tone === "yes" ? "var(--yes-glow)" : tone === "no" ? "var(--no-glow)" : "transparent";
  return (
    <div className="relative my-7 max-w-[68ch] overflow-hidden rounded-[12px] border border-line py-4 pr-5 pl-6 text-[15px] leading-[1.65] text-ink/85">
      <span aria-hidden="true" className="pointer-events-none absolute inset-0" style={{ background: `radial-gradient(80% 140% at 0% 50%, ${glow}, transparent 70%)` }} />
      <span aria-hidden="true" className={`absolute inset-y-3 left-0 w-[2px] rounded-full ${bar}`} />
      <div className="relative">{children}</div>
    </div>
  );
}

export interface Field {
  name: string;
  type?: string;
  desc: ReactNode;
}

/** Field reference. Hairline rows on wide screens, stacked rows on phones. */
export function FieldTable({
  fields,
  caption,
  typeLabel = "Type",
  nameLabel = "Field",
  code = true,
}: {
  fields: Field[];
  caption?: string;
  typeLabel?: string;
  nameLabel?: string;
  /** names and types are code identifiers (mono); false for plain-language tables */
  code?: boolean | "name";
}) {
  return (
    <div className="my-6 min-w-0">
      {caption && <div className="mb-2 text-sm font-medium text-ink">{caption}</div>}
      <div role="table" aria-label={caption} className="border-y border-line text-sm">
        <div role="row" className="hidden grid-cols-[minmax(150px,1.1fr)_minmax(90px,0.8fr)_2.4fr] gap-5 border-b border-line py-2.5 text-xs text-ink-3 md:grid">
          <span role="columnheader">{nameLabel}</span>
          <span role="columnheader">{typeLabel}</span>
          <span role="columnheader">Meaning</span>
        </div>
        {fields.map((f) => (
          <div
            role="row"
            key={f.name}
            className="grid gap-1 border-b border-line py-3.5 last:border-b-0 md:grid-cols-[minmax(150px,1.1fr)_minmax(90px,0.8fr)_2.4fr] md:gap-5"
          >
            <span role="cell" className={`min-w-0 break-words text-ink ${code ? "font-mono text-[12.5px] leading-[22px]" : "text-sm font-medium"}`}>
              {f.name}
            </span>
            <span role="cell" className={`min-w-0 break-words text-ink-2 ${code === true ? "font-mono text-[12.5px] leading-[22px]" : "text-sm"}`}>
              {f.type ?? ""}
            </span>
            <span role="cell" className="min-w-0 leading-[1.6] text-ink/85">
              {f.desc}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Simple reference table with plain-text cells: hairlines, no box. */
export function SimpleTable({ head, rows, caption }: { head: string[]; rows: ReactNode[][]; caption?: string }) {
  return (
    <div className="scroll-quiet my-6 min-w-0 overflow-x-auto">
      <table className="w-full min-w-[520px] border-collapse text-left text-sm">
        {caption && <caption className="mb-2 text-left text-sm font-medium text-ink">{caption}</caption>}
        <thead>
          <tr className="border-y border-line text-xs text-ink-3">
            {head.map((h) => (
              <th key={h} scope="col" className="py-2.5 pr-5 font-normal last:pr-0">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-b border-line">
              {r.map((c, j) => (
                <td key={j} className={`py-3.5 pr-5 align-top leading-[1.6] last:pr-0 ${j === 0 ? "text-ink" : "text-ink/85"}`}>
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
