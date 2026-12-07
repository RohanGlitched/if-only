import type { ReactNode } from "react";

/** World light from its own edge: the only gradient the system allows. */
const light = (tone: "yes" | "no", strength = "70%") =>
  `radial-gradient(90% 130% at ${tone === "yes" ? "0%" : "100%"} 50%, var(--${tone}-glow), transparent ${strength})`;

/** The void world: its light dithered down to dots, the way the terminal shows a world that did not happen. */
const VOID_TEXTURE = "radial-gradient(circle at 1px 1px, color-mix(in srgb, var(--ink-3) 45%, transparent) 0.6px, transparent 1px)";

function Chip({ tone, children, faded }: { tone?: "yes" | "no"; children: ReactNode; faded?: boolean }) {
  const cls =
    tone === "yes"
      ? "border-[color:color-mix(in_srgb,var(--yes)_45%,transparent)] text-yes-ink"
      : tone === "no"
        ? "border-[color:color-mix(in_srgb,var(--no)_45%,transparent)] text-no-ink"
        : "border-line-2 bg-raised text-ink";
  return (
    <span
      className={`num relative inline-flex h-9 items-center overflow-hidden rounded-full border px-4 text-sm font-semibold whitespace-nowrap ${cls} ${faded ? "opacity-40" : ""}`}
      style={tone ? { background: light(tone, "90%") } : undefined}
    >
      {children}
    </span>
  );
}

function ForkConnector({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 72 72" className={`h-[72px] w-14 shrink-0 sm:w-[72px] ${className}`} fill="none" aria-hidden="true">
      <path d="M0 36H20" stroke="var(--ink-2)" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M20 36C38 36 40 14 70 14" stroke="var(--yes)" strokeOpacity="0.25" strokeWidth="6" strokeLinecap="round" />
      <path d="M20 36C38 36 40 58 70 58" stroke="var(--no)" strokeOpacity="0.22" strokeWidth="6" strokeLinecap="round" />
      <path d="M20 36C38 36 40 14 70 14" stroke="var(--yes)" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M20 36C38 36 40 58 70 58" stroke="var(--no)" strokeWidth="1.6" strokeLinecap="round" />
      <circle cx="20" cy="36" r="5" fill="var(--ink)" fillOpacity="0.15" />
      <circle cx="20" cy="36" r="2.5" fill="var(--ink)" />
    </svg>
  );
}

function Figure({ children, caption }: { children: ReactNode; caption: ReactNode }) {
  return (
    <figure className="my-8 min-w-0">
      <div className="overflow-hidden rounded-[12px] border border-line bg-[color:color-mix(in_srgb,var(--surface)_45%,transparent)]">{children}</div>
      <figcaption className="mt-3 max-w-[68ch] text-sm leading-[1.6] text-ink-2">{caption}</figcaption>
    </figure>
  );
}

/** The seam between two worlds: a lit hairline. Vertical on wide screens, horizontal when the worlds stack. */
function Seam({ stack = true }: { stack?: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`relative shrink-0 bg-[color:color-mix(in_srgb,var(--ink)_55%,transparent)] shadow-[0_0_12px_1px_color-mix(in_srgb,var(--ink)_28%,transparent)] ${
        stack ? "h-px w-full sm:h-auto sm:w-px" : "w-px"
      }`}
    />
  );
}

function WorldHalf({
  tone,
  title,
  rows,
  badge,
  voided,
}: {
  tone: "yes" | "no";
  title: string;
  rows: [string, string][];
  badge?: string;
  voided?: boolean;
}) {
  return (
    <div className="relative min-w-0 flex-1 p-5 sm:p-6">
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={voided ? { backgroundImage: VOID_TEXTURE, backgroundSize: "4px 4px", opacity: 0.55 } : { background: light(tone) }}
      />
      <div className={`relative ${voided ? "opacity-55" : ""}`}>
        <div className="flex items-center justify-between gap-3">
          <span className={`text-sm font-semibold ${voided ? "text-ink-2" : tone === "yes" ? "text-yes-ink" : "text-no-ink"}`}>{title}</span>
          {badge && <span className="rounded-full border border-line-2 px-2.5 py-0.5 text-xs text-ink-2">{badge}</span>}
        </div>
        <dl className="mt-4 flex flex-col gap-2 text-sm">
          {rows.map(([k, v]) => (
            <div key={k} className="flex justify-between gap-4">
              <dt className="text-ink-2">{k}</dt>
              <dd className={`num text-right text-ink ${voided ? "line-through decoration-[color:var(--ink-3)]" : ""}`}>{v}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}

/** 1 USDC in, 1 YES$ + 1 NO$ out; merge is the reverse. */
export function SplitDiagram() {
  return (
    <Figure caption="Split turns one USDC into one dollar in each world. Merge takes one of each back to one USDC, at any time, for free.">
      <div className="flex items-center justify-center gap-2 px-4 py-8 sm:gap-4">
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

/** The same dollar backs one position in each world. */
export function WorldsDiagram() {
  return (
    <Figure caption="An example with inputs, not live data. One split dollar margins a 5x long in the YES world and a 3x short in the NO world at the same time, because only one of the two worlds will exist.">
      <div className="flex flex-col sm:flex-row">
        <WorldHalf tone="yes" title="YES world" rows={[["Margin", "1 YES$"], ["Position", "Long SOL 5x"], ["Exposure", "$5 of SOL"]]} />
        <Seam />
        <WorldHalf tone="no" title="NO world" rows={[["Margin", "1 NO$"], ["Position", "Short SOL 3x"], ["Exposure", "$3 of SOL"]]} />
      </div>
    </Figure>
  );
}

/** Resolution: the losing world voids, the winning world lands in Reality at entry. */
export function LandingDiagram() {
  return (
    <Figure caption="An example with inputs, not live data. The event resolves YES: NO-world balances and positions are void, and the YES-world long lands in Reality at its original entry price.">
      <div className="flex flex-col sm:flex-row">
        <WorldHalf tone="yes" title="YES world" badge="Happened" rows={[["Balance", "0.94 YES$"], ["Position", "Long 0.05 SOL at $180.00"]]} />
        <Seam />
        <WorldHalf tone="no" title="NO world" badge="Void" voided rows={[["Balance", "1.00 NO$"], ["Position", "Short 0.02 SOL"]]} />
      </div>
      {/* the winning world drops into Reality */}
      <div className="relative flex h-10 items-center border-y border-line sm:pl-[25%]" aria-hidden="true">
        <svg viewBox="0 0 24 40" className="mx-auto h-10 w-6 sm:mx-0 sm:-translate-x-1/2" fill="none">
          <path d="M12 2V32" stroke="var(--yes)" strokeWidth="1.5" strokeLinecap="round" />
          <path d="M6 26l6 7 6-7" stroke="var(--ink-2)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </div>
      <div className="min-w-0 p-5 sm:p-6">
        <div className="flex items-center gap-2 text-sm font-semibold text-ink">
          <span aria-hidden="true" className="h-2 w-2 rounded-full bg-ink shadow-[0_0_8px_var(--ink)]" />
          Reality
        </div>
        <dl className="mt-4 grid gap-x-8 gap-y-2 text-sm sm:grid-cols-3">
          <div className="flex justify-between gap-3 sm:block">
            <dt className="text-ink-2">Balance</dt>
            <dd className="num text-ink sm:mt-1">0.94 USDC</dd>
          </div>
          <div className="flex justify-between gap-3 sm:block">
            <dt className="text-ink-2">Position</dt>
            <dd className="num text-right text-ink sm:mt-1 sm:text-left">Long 0.05 SOL at $180.00</dd>
          </div>
          <div className="flex justify-between gap-3 sm:block">
            <dt className="text-ink-2">Marked to</dt>
            <dd className="text-right text-ink sm:mt-1 sm:text-left">Pyth spot, at once</dd>
          </div>
        </dl>
      </div>
    </Figure>
  );
}

/** Two ways to read the odds from one screen. */
export function OddsDiagram() {
  return (
    <Figure caption="The pool and the perps each price the event. When they disagree, the gap is an arbitrage signal.">
      <div className="flex flex-col sm:flex-row">
        <div className="min-w-0 flex-1 p-5 sm:p-6">
          <div className="text-sm font-semibold text-ink">From the pool</div>
          <p className="mt-1.5 text-sm leading-[1.6] text-ink-2">The pm-AMM trades YES$ against NO$. Its price is the probability of YES.</p>
        </div>
        <Seam />
        <div className="min-w-0 flex-1 p-5 sm:p-6">
          <div className="text-sm font-semibold text-ink">From the perps</div>
          <p className="mt-1.5 text-sm leading-[1.6] text-ink-2">Spot must equal the probability-weighted mix of the two world prices. Solve for the weight.</p>
        </div>
      </div>
    </Figure>
  );
}
