import type { ReactNode } from "react";
import { SectionHeading } from "@/components/ui/primitives";

/**
 * One landing section. Three openings, so the page does not read as nine identical blocks:
 * - "standard": heading and lede on the left, an optional link on the right, content below;
 * - "center": a centred heading for the explainers, content below;
 * - "split": the heading sits in a narrow left column (sticky on desktop) beside the content, with no lede row.
 * `eyebrow` adds a small label over the heading. `rail` names the section on the page's seam rail.
 */
export function LandingSection({
  id,
  title,
  lede,
  children,
  aside,
  eyebrow,
  variant = "standard",
  tone = "plain",
  rail,
}: {
  /** short name on the seam rail */
  rail?: string;
  id: string;
  title: ReactNode;
  lede?: ReactNode;
  children: ReactNode;
  /** optional element on the heading row's right (a link) */
  aside?: ReactNode;
  eyebrow?: ReactNode;
  variant?: "standard" | "center" | "split";
  /** "surface": a full-bleed tinted band */
  tone?: "plain" | "surface";
}) {
  const band = tone === "surface" ? "bg-surface/40" : "";
  const eb = eyebrow ? <div className="mb-3 text-sm font-medium text-ink-2">{eyebrow}</div> : null;
  if (variant === "split") {
    return (
      <section id={id} data-rail={rail} aria-labelledby={`${id}-title`} className={`border-t border-line ${band}`}>
        <div className="mx-auto grid max-w-[1280px] gap-10 px-4 py-20 md:px-6 md:py-24 lg:grid-cols-[minmax(0,4fr)_minmax(0,8fr)] lg:gap-16">
          <div className="min-w-0 lg:sticky lg:top-24 lg:self-start">
            {eb}
            <h2 id={`${id}-title`} className="display text-[25px] text-balance text-ink md:text-[31px]">
              {title}
            </h2>
            {lede && <p className="mt-3 text-base text-ink-2">{lede}</p>}
            {aside && <div className="mt-6">{aside}</div>}
          </div>
          <div className="min-w-0">{children}</div>
        </div>
      </section>
    );
  }
  if (variant === "center") {
    return (
      <section id={id} data-rail={rail} aria-labelledby={`${id}-title`} className={`border-t border-line ${band}`}>
        <div className="mx-auto max-w-[1280px] px-4 py-20 md:px-6 md:py-28">
          <div className="mx-auto max-w-[720px] text-center">
            {eb}
            <h2 id={`${id}-title`} className="display text-[25px] text-balance text-ink md:text-[39px]">
              {title}
            </h2>
            {lede && <p className="mt-3 text-base text-pretty text-ink-2 md:text-lg md:leading-[30px]">{lede}</p>}
            {aside && <div className="mt-6 flex justify-center">{aside}</div>}
          </div>
          <div className="mt-12 md:mt-16">{children}</div>
        </div>
      </section>
    );
  }
  return (
    <section id={id} data-rail={rail} aria-labelledby={`${id}-title`} className={`border-t border-line ${band}`}>
      <div className="mx-auto max-w-[1280px] px-4 py-20 md:px-6 md:py-28">
        {eb}
        <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <SectionHeading id={`${id}-title`} title={title} lede={lede} />
          {aside && <div className="shrink-0">{aside}</div>}
        </div>
        <div className="mt-12 md:mt-16">{children}</div>
      </div>
    </section>
  );
}
