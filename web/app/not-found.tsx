import type { Metadata } from "next";
import { ButtonLink } from "@/components/ui/primitives";
import { TerminalLink } from "@/components/shell/TerminalLink";

export const metadata: Metadata = { title: "Page not found" };

/** The void texture: a world's light dithered down to dots, the way the terminal shows a world that did not happen. */
const VOID = "radial-gradient(circle at 1px 1px, color-mix(in srgb, var(--ink-3) 50%, transparent) 0.6px, transparent 1px)";

export default function NotFound() {
  return (
    <section className="relative isolate flex flex-1 flex-col overflow-hidden">
      {/* two worlds, both void: neither has this page */}
      <div aria-hidden="true" className="absolute inset-0 -z-10 flex">
        <div className="relative flex-1">
          <div className="absolute inset-0" style={{ background: "radial-gradient(70% 60% at 0% 50%, var(--yes-glow), transparent 70%)", opacity: 0.55 }} />
          <div className="absolute inset-0" style={{ backgroundImage: VOID, backgroundSize: "5px 5px", opacity: 0.35, maskImage: "linear-gradient(90deg, black, transparent 80%)" }} />
        </div>
        <div className="relative flex-1">
          <div className="absolute inset-0" style={{ background: "radial-gradient(70% 60% at 100% 50%, var(--no-glow), transparent 70%)", opacity: 0.55 }} />
          <div className="absolute inset-0" style={{ backgroundImage: VOID, backgroundSize: "5px 5px", opacity: 0.35, maskImage: "linear-gradient(270deg, black, transparent 80%)" }} />
        </div>
      </div>

      <div className="mx-auto flex w-full max-w-[640px] flex-1 flex-col items-center justify-center px-4 pt-10 pb-24 text-center md:pb-32">
        {/* the seam comes down and ends in the two worlds' answer */}
        <span aria-hidden="true" className="h-24 w-px bg-[color:color-mix(in_srgb,var(--ink)_55%,transparent)] shadow-[0_0_14px_1px_color-mix(in_srgb,var(--ink)_25%,transparent)] [mask-image:linear-gradient(transparent,black)] md:h-36" />
        <div className="flex items-center gap-4 rounded-full border border-line bg-[color:color-mix(in_srgb,var(--bg)_70%,transparent)] px-4 py-1.5 text-xs backdrop-blur">
          <span className="text-yes-ink">YES world: not here</span>
          <span aria-hidden="true" className="h-3 w-px bg-line-2" />
          <span className="text-no-ink">NO world: not here</span>
        </div>
        <p className="display-num mt-8 text-[64px] text-ink md:text-[80px]">404</p>
        <h1 className="display mt-4 text-[25px] text-balance text-ink md:text-[31px]">This page exists in neither world.</h1>
        <p className="mt-4 max-w-[48ch] text-base text-ink-2">
          The link may be old, or the address may have a typo. Events keep their pages after they resolve, so try the event list or search with <span className="whitespace-nowrap">⌘K</span>.
        </p>
        <div className="mt-9 flex flex-wrap justify-center gap-3">
          <TerminalLink className="inline-flex h-12 items-center justify-center rounded-full bg-ink px-6 text-[15px] font-semibold whitespace-nowrap text-bg transition-opacity hover:opacity-90">
            Open the terminal
          </TerminalLink>
          <ButtonLink href="/events" variant="secondary" size="lg">
            Browse events
          </ButtonLink>
          <ButtonLink href="/docs" variant="ghost" size="lg">
            Read the docs
          </ButtonLink>
        </div>
      </div>
    </section>
  );
}
