import type { ReactNode } from "react";

function Chip({ tone, children, faded }: { tone?: "yes" | "no"; children: ReactNode; faded?: boolean }) {
  const cls =
    tone === "yes"
      ? "border-yes/40 bg-yes-tint text-yes"
      : tone === "no"
        ? "border-no/40 bg-no-tint text-no"
        : "border-line-2 bg-raised text-ink";
  return (
    <span className={`num inline-flex h-9 items-center rounded-full border px-3.5 text-sm font-medium whitespace-nowrap ${cls} ${faded ? "opacity-40" : ""}`}>
      {children}
    </span>
  );
}

function ForkConnector({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 72" className={`h-[72px] w-12 shrink-0 sm:w-16 ${className}`} fill="none" aria-hidden="true">
      <path d="M0 36H18" stroke="var(--ink-3)" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M18 36C34 36 36 14 62 14" stroke="var(--yes)" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M18 36C34 36 36 58 62 58" stroke="var(--no)" strokeWidth="1.5" strokeLinecap="round" />
      <circle cx="18" cy="36" r="2.5" fill="var(--ink)" />
    </svg>
  );
}

function Figure({ children, caption }: { children: ReactNode; caption: ReactNode }) {
  return (
    <figure className="my-6 min-w-0">
      <div className="rounded-[10px] border border-line bg-surface px-4 py-6 sm:px-6">{children}</div>
      <figcaption className="mt-2 max-w-[68ch] text-sm text-ink-2">{caption}</figcaption>
    </figure>
  );
}

/** 1 USDC in, 1 YES$ + 1 NO$ out; merge is the reverse. */
export function SplitDiagram() {
  return (
    <Figure caption="Split turns one USDC into one dollar in each world. Merge takes one of each back to one USDC, at any time, for free.">
      <div className="flex items-center justify-center gap-2 sm:gap-4">
        <Chip>1 USDC</Chip>
        <ForkConnector />
        <div className="flex flex-col gap-3">
          <Chip tone="yes">1 YES$</Chip>
          <Chip tone="no">1 NO$</Chip>
        </div>
      </div>
    </Figure>
  );
}

function WorldCard({ tone, title, rows, faded, badge }: { tone: "yes" | "no"; title: string; rows: [string, string][]; faded?: boolean; badge?: string }) {
  const border = tone === "yes" ? "border-yes/35" : "border-no/35";
  const bg = tone === "yes" ? "bg-yes-tint" : "bg-no-tint";
  const dot = tone === "yes" ? "bg-yes" : "bg-no";
  return (
    <div className={`min-w-0 flex-1 rounded-[10px] border p-4 transition-opacity ${border} ${bg} ${faded ? "opacity-45" : ""}`}>
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2 text-sm font-medium text-ink">
          <span aria-hidden="true" className={`h-2 w-2 rounded-full ${dot}`} />
          {title}
        </span>
        {badge && <span className="rounded-full border border-line px-2 py-0.5 text-xs text-ink-2">{badge}</span>}
      </div>
      <dl className="mt-3 flex flex-col gap-1.5 text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-3">
            <dt className="text-ink-2">{k}</dt>
            <dd className="num text-right text-ink">{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** The same dollar backs one position in each world. */
export function WorldsDiagram() {
  return (
    <Figure caption="An example with inputs, not live data. One split dollar margins a 5x long in the YES world and a 3x short in the NO world at the same time, because only one of the two worlds will exist.">
      <div className="flex flex-col items-stretch gap-3 sm:flex-row">
        <WorldCard tone="yes" title="YES world" rows={[["Margin", "1 YES$"], ["Position", "Long SOL 5x"], ["Exposure", "$5 of SOL"]]} />
        <WorldCard tone="no" title="NO world" rows={[["Margin", "1 NO$"], ["Position", "Short SOL 3x"], ["Exposure", "$3 of SOL"]]} />
      </div>
    </Figure>
  );
}

/** Resolution: the losing world voids, the winning world lands in Reality at entry. */
export function LandingDiagram() {
  return (
    <Figure caption="An example with inputs, not live data. The event resolves YES: NO-world balances and positions are void, and the YES-world long lands in Reality at its original entry price.">
      <div className="grid items-center gap-3 sm:grid-cols-[1fr_auto_1fr]">
        <div className="flex flex-col gap-3">
          <WorldCard tone="yes" title="YES world" badge="Happened" rows={[["Balance", "0.94 YES$"], ["Position", "Long 0.05 SOL at $180.00"]]} />
          <WorldCard tone="no" title="NO world" badge="Void" faded rows={[["Balance", "1.00 NO$"], ["Position", "Short 0.02 SOL"]]} />
        </div>
        <svg viewBox="0 0 48 24" className="mx-auto h-6 w-12 rotate-90 sm:rotate-0" fill="none" aria-hidden="true">
          <path d="M2 12H42M34 5l8 7-8 7" stroke="var(--ink-2)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <div className="min-w-0 rounded-[10px] border border-line-2 bg-raised p-4">
          <div className="flex items-center gap-2 text-sm font-medium text-ink">
            <span aria-hidden="true" className="h-2 w-2 rounded-full bg-ink" />
            Reality
          </div>
          <dl className="mt-3 flex flex-col gap-1.5 text-sm">
            <div className="flex justify-between gap-3">
              <dt className="text-ink-2">Balance</dt>
              <dd className="num text-ink">0.94 USDC</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-ink-2">Position</dt>
              <dd className="num text-right text-ink">Long 0.05 SOL at $180.00</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-ink-2">Marked to</dt>
              <dd className="text-right text-ink">Pyth spot, at once</dd>
            </div>
          </dl>
        </div>
      </div>
    </Figure>
  );
}

/** Two ways to read the odds from one screen. */
export function OddsDiagram() {
  return (
    <Figure caption="The pool and the perps each price the event. When they disagree, the gap is an arbitrage signal.">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-[10px] border border-line bg-raised p-4">
          <div className="text-sm font-medium text-ink">From the pool</div>
          <p className="mt-1 text-sm text-ink-2">The pm-AMM trades YES$ against NO$. Its price is the probability of YES.</p>
        </div>
        <div className="rounded-[10px] border border-line bg-raised p-4">
          <div className="text-sm font-medium text-ink">From the perps</div>
          <p className="mt-1 text-sm text-ink-2">Spot must equal the probability-weighted mix of the two world prices. Solve for the weight.</p>
        </div>
      </div>
    </Figure>
  );
}
