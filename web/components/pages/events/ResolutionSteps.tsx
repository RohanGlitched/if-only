import { ADMIN_FALLBACK, LANDING_RULE, RESOLUTION_PATH_NOTE, RESOLUTION_RULE, SWAP_CUTOFF_RULE } from "@/lib/copy";

/** A true sequence, so the steps are numbered. Each carries a tiny diagram of the fork at that moment; the rules sit below, folded. */
const STEPS = [
  { title: "Trading closes", body: "Both worlds stop at the event's close time. Positions stay open.", fig: "close" },
  { title: "The event resolves", body: "From Pyth, or the event's named resolver. The other world is void.", fig: "resolve" },
  { title: "Winners land", body: "Into Reality at entry price. Dollars left in the winning world redeem one to one.", fig: "land" },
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
    <>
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
      <details className="group mt-4 max-w-[860px]">
        <summary className="cursor-pointer text-sm text-ink-2 hover:text-ink">The exact rules</summary>
        <ul className="mt-3 flex flex-col gap-2 border-t border-line pt-3 text-sm leading-[22px] text-ink-2">
          <li>{SWAP_CUTOFF_RULE}</li>
          <li>
            {RESOLUTION_RULE} {ADMIN_FALLBACK} Manual events are settled by the allowlisted resolver named when the event was listed.
          </li>
          <li>{RESOLUTION_PATH_NOTE}</li>
          <li>{LANDING_RULE}</li>
        </ul>
      </details>
    </>
  );
}
