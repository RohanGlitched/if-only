import type { ReactNode } from "react";

/** A math variable: italic, ink. Optional world colour. */
export function V({ children, tone }: { children: ReactNode; tone?: "yes" | "no" }) {
  return <i className={`italic ${tone === "yes" ? "text-yes-ink" : tone === "no" ? "text-no-ink" : "text-ink"}`}>{children}</i>;
}

/** Subscript, set small and low. */
export function Sub({ children }: { children: ReactNode }) {
  return <sub className="ml-[1px] align-[-0.35em] text-[0.68em] leading-none not-italic">{children}</sub>;
}

export function Sup({ children }: { children: ReactNode }) {
  return <sup className="ml-[1px] align-[0.6em] text-[0.68em] leading-none">{children}</sup>;
}

/** Stacked fraction. */
export function Frac({ n, d }: { n: ReactNode; d: ReactNode }) {
  return (
    <span className="mx-[0.2em] inline-flex flex-col items-center align-middle text-[0.92em] leading-[1.25]">
      <span className="border-b border-ink-3 px-[0.3em] pb-[0.12em]">{n}</span>
      <span className="px-[0.3em] pt-[0.12em]">{d}</span>
    </span>
  );
}

/** Square root: a radical drawn to the full height of its contents, joined to the overline. */
export function Sqrt({ children }: { children: ReactNode }) {
  return (
    <span className="mx-[0.1em] inline-flex items-stretch align-middle">
      <span className="relative w-[0.6em] shrink-0" aria-hidden="true">
        <svg viewBox="0 0 10 100" preserveAspectRatio="none" className="absolute inset-0 h-full w-full">
          <path d="M0 62 L2.6 58 L5 98 L9.6 0.6 L10 0.6" fill="none" stroke="var(--ink-3)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
        </svg>
      </span>
      <span className="border-t border-ink-3 pt-[0.12em] pr-[0.15em] pl-[0.1em]">{children}</span>
    </span>
  );
}

/** Operator with even spacing. */
export function Op({ children }: { children: ReactNode }) {
  return <span className="mx-[0.32em] text-ink-2">{children}</span>;
}

/** A display formula: its own quiet panel, scrolls inside itself on small screens. */
export function Formula({ children, caption, label }: { children: ReactNode; caption?: ReactNode; label?: string }) {
  return (
    <figure className="my-6 min-w-0">
      <div
        role="math"
        aria-label={label}
        className="scroll-quiet overflow-x-auto rounded-[12px] border border-line bg-[color:color-mix(in_srgb,var(--raised)_45%,transparent)] px-5 py-5 text-sm leading-[1.9] whitespace-nowrap text-ink sm:px-6 sm:text-[17px]"
      >
        {children}
      </div>
      {caption && <figcaption className="mt-2.5 max-w-[68ch] text-sm leading-[1.6] text-ink-2">{caption}</figcaption>}
    </figure>
  );
}

/** Separator between parts of a display formula. On phones it becomes a line break so formulas fit. */
export function Sep({ children }: { children?: ReactNode }) {
  return (
    <>
      <span className="hidden text-ink-3 sm:mx-5 sm:inline">{children}</span>
      <span className="block h-1.5 sm:hidden" aria-hidden="true" />
    </>
  );
}
