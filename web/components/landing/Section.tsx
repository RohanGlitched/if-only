import type { ReactNode } from "react";
import { SectionHeading } from "@/components/ui/primitives";

/** One landing section: hairline on top, steady vertical rhythm, left-aligned heading. */
export function LandingSection({
  id,
  title,
  lede,
  children,
  aside,
}: {
  id: string;
  title: ReactNode;
  lede?: ReactNode;
  children: ReactNode;
  /** optional element on the heading row's right (a link) */
  aside?: ReactNode;
}) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="border-t border-line">
      <div className="mx-auto max-w-[1280px] px-4 py-20 md:px-6 md:py-28">
        <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <SectionHeading id={`${id}-title`} title={title} lede={lede} />
          {aside && <div className="shrink-0">{aside}</div>}
        </div>
        <div className="mt-12 md:mt-16">{children}</div>
      </div>
    </section>
  );
}
