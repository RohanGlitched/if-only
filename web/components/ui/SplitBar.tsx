import type { ReactNode } from "react";

/**
 * One event as a thin bar of two worlds, split by a meniscus seam at p. Each side is lit from its own edge and
 * carries that world's figures. A resolved event shows the winner across the bar and the loser as a void sliver.
 * A list of these reads like a field of forks.
 */
export function SplitBar({
  p,
  yes,
  no,
  outcome = null,
  height = 44,
  className = "",
  label,
}: {
  /** odds of YES, or null while unknown */
  p: number | null;
  /** a world's figures; a function receives `narrow` when that side is too thin for more than its odds */
  yes: ReactNode | ((narrow: boolean) => ReactNode);
  no: ReactNode | ((narrow: boolean) => ReactNode);
  /** set once resolved */
  outcome?: 0 | 1 | null;
  height?: number;
  className?: string;
  label?: string;
}) {
  const v = p == null ? 0.5 : Math.min(1, Math.max(0, p));
  // keep both worlds' labels legible: the seam sits at p, inside 14–86% of the bar
  const seam = Math.min(0.86, Math.max(0.14, v));
  const resolved = outcome !== null;
  const yesNarrow = resolved ? outcome !== 0 : seam < 0.3;
  const noNarrow = resolved ? outcome !== 1 : seam > 0.7;
  const show = (x: ReactNode | ((n: boolean) => ReactNode), n: boolean) => (typeof x === "function" ? x(n) : x);
  const yesBasis = resolved ? (outcome === 0 ? "calc(100% - 56px)" : "56px") : `${(seam * 100).toFixed(2)}%`;
  return (
    <div
      role={label ? "img" : undefined}
      aria-label={label}
      className={`relative flex w-full overflow-hidden rounded-[10px] bg-[color:color-mix(in_srgb,var(--raised)_45%,transparent)] shadow-[inset_0_0_0_1px_var(--line)] ${className}`}
      style={{ height }}
    >
      <div
        data-world="0"
        className={`relative flex min-w-0 shrink-0 items-center px-3 transition-[flex-basis] duration-700 ease-[var(--ease-out-quart)] ${resolved && outcome !== 0 ? "void-world" : ""}`}
        style={{ flexBasis: yesBasis }}
      >
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{ background: resolved && outcome !== 0 ? undefined : `radial-gradient(120% 180% at 0% 50%, color-mix(in srgb, var(--yes) ${resolved ? 26 : Math.round(18 + 18 * v)}%, transparent), transparent 75%)` }}
        />
        <span className="relative flex min-w-0 flex-1 items-center justify-between gap-2 overflow-hidden whitespace-nowrap">{show(yes, yesNarrow)}</span>
      </div>
      <span aria-hidden="true" className={resolved ? "w-px shrink-0 bg-line-2" : "meniscus z-[1]"} />
      <div
        data-world="1"
        className={`relative flex min-w-0 flex-1 items-center justify-end px-3 text-right ${resolved && outcome !== 1 ? "void-world" : ""}`}
      >
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{ background: resolved && outcome !== 1 ? undefined : `radial-gradient(120% 180% at 100% 50%, color-mix(in srgb, var(--no) ${resolved ? 24 : Math.round(16 + 18 * (1 - v))}%, transparent), transparent 75%)` }}
        />
        <span className="relative flex min-w-0 flex-1 items-center justify-between gap-2 overflow-hidden whitespace-nowrap">{show(no, noNarrow)}</span>
      </div>
    </div>
  );
}
