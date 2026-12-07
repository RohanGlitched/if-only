import type { Metadata } from "next";
import { ButtonLink } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "Page not found" };

export default function NotFound() {
  return (
    <section className="mx-auto flex w-full max-w-[640px] flex-1 flex-col items-center justify-center px-4 py-24 text-center md:py-32">
      <svg width="112" height="80" viewBox="0 0 28 20" fill="none" aria-hidden="true">
        <path d="M2 10H10.5" stroke="var(--ink-2)" strokeWidth="1.2" strokeLinecap="round" />
        <path d="M10.5 10C16 10 16.5 3 25.5 3" stroke="var(--yes)" strokeWidth="1.2" strokeLinecap="round" strokeDasharray="1.6 1.8" />
        <path d="M10.5 10C16 10 16.5 17 25.5 17" stroke="var(--no)" strokeWidth="1.2" strokeLinecap="round" strokeDasharray="1.6 1.8" />
        <circle cx="10.5" cy="10" r="1.3" fill="var(--ink)" />
      </svg>
      <p className="num mt-8 text-sm text-ink-3">404</p>
      <h1 className="display mt-2 text-[25px] text-balance text-ink md:text-[31px]">This page is in a world that didn&apos;t happen.</h1>
      <p className="mt-4 max-w-[48ch] text-base text-ink-2">
        The link may be old, or the address may have a typo. Events keep their pages after they resolve, so try the event list or search with <span className="whitespace-nowrap">⌘K</span>.
      </p>
      <div className="mt-8 flex flex-wrap justify-center gap-3">
        <ButtonLink href="/trade/1">Open the terminal</ButtonLink>
        <ButtonLink href="/events" variant="secondary">
          Browse events
        </ButtonLink>
        <ButtonLink href="/docs" variant="ghost">
          Read the docs
        </ButtonLink>
      </div>
    </section>
  );
}
