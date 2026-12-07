import type { ReactNode } from "react";

/** A top-level docs section: 25px heading, generous rhythm, anchor link. */
export function DocSection({ id, title, children, lede }: { id: string; title: string; children: ReactNode; lede?: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-h`} className="scroll-mt-[120px] border-t border-line pt-12 pb-4 first:border-t-0 first:pt-0 lg:scroll-mt-[80px]">
      <h2 id={`${id}-h`} className="group flex items-baseline gap-2 text-xl font-semibold tracking-[-0.005em] text-ink">
        {title}
        <a href={`#${id}`} aria-label={`Link to ${title}`} className="text-base font-normal text-ink-3 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100">
          #
        </a>
      </h2>
      {lede && <p className="mt-3 max-w-[68ch] text-lg leading-[30px] text-ink-2">{lede}</p>}
      <div className="mt-6">{children}</div>
    </section>
  );
}

export function H3({ id, children }: { id?: string; children: ReactNode }) {
  return (
    <h3 id={id} className="mt-10 mb-3 scroll-mt-[120px] text-lg font-semibold text-ink first:mt-0 lg:scroll-mt-[80px]">
      {children}
    </h3>
  );
}

export function P({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <p className={`my-4 max-w-[68ch] text-base leading-[1.65] text-ink/85 ${className}`}>{children}</p>;
}

export function UL({ children }: { children: ReactNode }) {
  return <ul className="my-4 flex max-w-[68ch] list-none flex-col gap-2.5 text-base leading-[1.6] text-ink/85">{children}</ul>;
}

export function LI({ children }: { children: ReactNode }) {
  return (
    <li className="relative pl-5">
      <span aria-hidden="true" className="absolute top-[0.72em] left-0.5 h-1 w-1 rounded-full bg-ink-3" />
      {children}
    </li>
  );
}

/** A quiet callout for one key fact. Not a warning box. */
export function Note({ children, tone }: { children: ReactNode; tone?: "yes" | "no" }) {
  const bar = tone === "yes" ? "bg-yes" : tone === "no" ? "bg-no" : "bg-line-2";
  return (
    <div className="relative my-6 max-w-[68ch] overflow-hidden rounded-[10px] border border-line bg-surface py-3.5 pr-4 pl-5 text-[15px] leading-[1.6] text-ink/85">
      <span aria-hidden="true" className={`absolute inset-y-0 left-0 w-[3px] ${bar}`} />
      {children}
    </div>
  );
}

export interface Field {
  name: string;
  type?: string;
  desc: ReactNode;
}

/** Field reference. A table on wide screens, stacked rows on phones. */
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
    <div className="my-5 min-w-0 overflow-hidden rounded-[10px] border border-line bg-surface">
      {caption && <div className="border-b border-line px-4 py-2.5 text-sm font-medium text-ink">{caption}</div>}
      <div role="table" aria-label={caption} className="text-sm">
        <div role="row" className="hidden grid-cols-[minmax(150px,1.1fr)_minmax(90px,0.8fr)_2.4fr] gap-4 border-b border-line bg-raised px-4 py-2 text-xs text-ink-2 md:grid">
          <span role="columnheader">{nameLabel}</span>
          <span role="columnheader">{typeLabel}</span>
          <span role="columnheader">Meaning</span>
        </div>
        {fields.map((f) => (
          <div
            role="row"
            key={f.name}
            className="grid gap-1 border-b border-line px-4 py-3 last:border-b-0 md:grid-cols-[minmax(150px,1.1fr)_minmax(90px,0.8fr)_2.4fr] md:gap-4"
          >
            <span role="cell" className={`min-w-0 break-words text-ink ${code ? "font-mono text-[13px]" : "text-sm font-medium"}`}>
              {f.name}
            </span>
            <span role="cell" className={`min-w-0 break-words text-ink-2 ${code === true ? "font-mono text-[12.5px]" : "text-sm"}`}>
              {f.type ?? ""}
            </span>
            <span role="cell" className="min-w-0 leading-[1.55] text-ink/85">
              {f.desc}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Simple two- or three-column reference table with plain-text cells. */
export function SimpleTable({ head, rows, caption }: { head: string[]; rows: ReactNode[][]; caption?: string }) {
  return (
    <div className="scroll-quiet my-5 min-w-0 overflow-x-auto rounded-[10px] border border-line bg-surface">
      <table className="w-full min-w-[520px] border-collapse text-left text-sm">
        {caption && <caption className="border-b border-line px-4 py-2.5 text-left text-sm font-medium text-ink">{caption}</caption>}
        <thead>
          <tr className="bg-raised text-xs text-ink-2">
            {head.map((h) => (
              <th key={h} scope="col" className="border-b border-line px-4 py-2 font-normal">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-b border-line last:border-b-0">
              {r.map((c, j) => (
                <td key={j} className={`px-4 py-3 align-top leading-[1.55] ${j === 0 ? "text-ink" : "text-ink/85"}`}>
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
