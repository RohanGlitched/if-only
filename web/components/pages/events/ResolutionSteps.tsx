import { LANDING_RULE, SWAP_CUTOFF_RULE } from "@/lib/copy";

/** A true sequence, so the steps are numbered. Each carries a tiny diagram of the fork at that moment. */
const STEPS = [
  {
    title: "Trading closes",
    body: `Trading inside the two worlds stops at each event's own close time, shown on its page. ${SWAP_CUTOFF_RULE} Positions stay open and keep their margin.`,
    fig: "close",
  },
  {
    title: "The event resolves",
    body: "Oracle events resolve from the canonical Pyth update at the resolve time, and anyone can submit it; without it, the earliest stored sample is used from 5 minutes after, and the admin may resolve by hand after an hour. Manual events are settled by the allowlisted resolver named when the event was listed. The losing world is void.",
    fig: "resolve",
  },
  {
    title: "Winners land",
    body: `A crank moves every winning-world balance and position into Reality at its original entry price. ${LANDING_RULE} If you only traded the world that did not happen, your dollars in the winning world are untouched and redeem one to one. That is the refund.`,
    fig: "land",
  },
] as const;

function Fig({ kind }: { kind: "close" | "resolve" | "land" }) {
  return (
    <svg viewBox="0 0 120 48" className="h-12 w-[120px]" aria-hidden="true">
      <path d="M4 24H44" stroke="var(--ink)" strokeWidth="1.8" strokeLinecap="round" />
      {kind === "close" && (
        <>
          <path d="M44 24C66 24 70 10 104 10" stroke="var(--yes)" strokeWidth="1.8" strokeLinecap="round" />
          <path d="M44 24C66 24 70 38 104 38" stroke="var(--no)" strokeWidth="1.8" strokeLinecap="round" />
          <path d="M96 4V44" stroke="var(--line-2)" strokeWidth="1" />
        </>
      )}
      {kind === "resolve" && (
        <>
          <path d="M44 24C66 24 70 10 104 10" stroke="var(--yes)" strokeWidth="2.2" strokeLinecap="round" />
          <path d="M44 24C66 24 70 38 104 38" stroke="var(--no)" strokeWidth="1.2" strokeLinecap="round" strokeDasharray="1.5 4" opacity="0.6" />
        </>
      )}
      {kind === "land" && (
        <>
          <path d="M44 24C66 24 70 10 104 10" stroke="var(--ink)" strokeWidth="1.8" strokeLinecap="round" />
          <circle cx="104" cy="10" r="3" fill="var(--ink)" />
        </>
      )}
      <circle cx="44" cy="24" r="2.6" fill="var(--ink)" />
    </svg>
  );
}

export function ResolutionSteps() {
  return (
    <ol className="grid gap-px overflow-hidden rounded-[12px] border border-line bg-line md:grid-cols-3">
      {STEPS.map((s, i) => (
        <li key={s.title} className="bg-surface p-6 md:p-7">
          <div className="flex items-center justify-between">
            <span className="num flex h-7 w-7 items-center justify-center rounded-full border border-line text-xs font-medium text-ink-2">{i + 1}</span>
            <Fig kind={s.fig} />
          </div>
          <h3 className="mt-5 text-base font-semibold text-ink">{s.title}</h3>
          <p className="mt-2 text-sm leading-[22px] text-ink-2">{s.body}</p>
        </li>
      ))}
    </ol>
  );
}
