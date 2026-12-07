"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useFlagship } from "./Hero";
import { Segmented, Term } from "@/components/ui/primitives";
import { initReserves, quoteSwap } from "@/lib/math/pmamm";
import { usd, odds } from "@/lib/format";
import { worldPhrases } from "@/lib/copy";

/** Example pool depth for the swap quote. An input of this explainer, not a live pool. */
const EXAMPLE_L = 50_000;

function Slider({
  id,
  label,
  value,
  min,
  max,
  step,
  onChange,
  display,
  accent = "var(--ink)",
  hint,
}: {
  id: string;
  label: ReactNode;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
  display: string;
  accent?: string;
  hint?: ReactNode;
}) {
  const fill = ((value - min) / (max - min)) * 100;
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="text-sm text-ink-2">
          {label}
        </label>
        <span className="num text-sm font-semibold text-ink">{display}</span>
      </div>
      <input
        id={id}
        type="range"
        className="range mt-1"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        style={{ ["--accent" as string]: accent, ["--fill" as string]: `${fill}%` }}
      />
      {hint && <p className="mt-0.5 text-xs text-ink-3">{hint}</p>}
    </div>
  );
}

function World({
  tone,
  name,
  share,
  margin,
  position,
  side,
  symbol,
  used,
}: {
  tone: "yes" | "no";
  name: string;
  share: number;
  margin: number;
  position: number;
  side: "long" | "short";
  symbol: string;
  used: boolean;
}) {
  const yes = tone === "yes";
  return (
    <div
      className="relative flex min-w-0 flex-col justify-between overflow-hidden p-5 transition-[flex-grow] duration-500 ease-out motion-reduce:transition-none sm:[flex:var(--g)_1_0%] md:p-6"
      style={{ ["--g" as string]: share }}
    >
      {/* each world lit from its own edge, brighter as it gets likelier */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 transition-opacity duration-500"
        style={{
          background: `radial-gradient(110% 120% at ${yes ? "0%" : "100%"} 30%, color-mix(in srgb, var(--${yes ? "yes" : "no"}) ${Math.round(12 + 22 * share)}%, transparent), transparent 72%)`,
        }}
      />
      <div className="min-w-0">
        <div className={`relative flex items-center gap-2 text-sm font-semibold ${yes ? "text-yes-ink" : "text-no-ink"}`}>
          <span className={`h-2 w-2 shrink-0 rounded-full ${yes ? "bg-yes" : "bg-no"}`} aria-hidden="true" />
          <span className="truncate">If {name}</span>
        </div>
        <div className="num relative mt-0.5 text-xs text-ink-3">{odds(share)} chance</div>
      </div>
      <dl className="relative mt-6 flex flex-col gap-3 sm:mt-8">
        <div>
          <dt className="text-xs text-ink-2">Margin</dt>
          <dd className="num text-base font-medium text-ink">
            {usd(margin, 2)} <span className="text-ink-3">{yes ? "YES$" : "NO$"}</span>
          </dd>
        </div>
        <div>
          <dt className="text-xs text-ink-2">Position</dt>
          <dd className="display-num mt-1 text-[31px] text-ink">{used ? `${usd(position, 0)} ${side} ${symbol}` : <span className="text-ink-3">None</span>}</dd>
        </div>
        <div>
          <dt className="text-xs text-ink-2">If it happens</dt>
          <dd className="text-sm text-ink">{used ? "Lands at entry price" : "Nothing to land"}</dd>
        </div>
      </dl>
    </div>
  );
}

/**
 * The idea in one object: a dollar that parts into its YES half and its NO half on hover or focus. Hover parts it (instant with reduced motion).
 */
function SplitCoin() {
  return (
    <div role="img" aria-label="One dollar splits into one YES dollar and one NO dollar" className="group/coin relative hidden h-[72px] w-[96px] shrink-0 items-center justify-center sm:flex">
      <svg viewBox="0 0 96 72" className="h-full w-full overflow-visible" aria-hidden="true">
        <defs>
          <clipPath id="coin-l">
            <rect x="0" y="0" width="48" height="72" />
          </clipPath>
          <clipPath id="coin-r">
            <rect x="48" y="0" width="48" height="72" />
          </clipPath>
        </defs>
        <g className="transition-transform duration-300 ease-[var(--ease-spring)] group-hover/coin:-translate-x-[9px]">
          <g clipPath="url(#coin-l)">
            <circle cx="48" cy="36" r="27" fill="var(--yes-tint-2)" stroke="var(--yes)" strokeWidth="1.5" />
            <text x="48" y="43" textAnchor="middle" fontSize="20" fontWeight="650" fill="var(--yes)" style={{ fontVariantNumeric: "tabular-nums" }}>$1</text>
          </g>
        </g>
        <g className="transition-transform duration-300 ease-[var(--ease-spring)] group-hover/coin:translate-x-[9px]">
          <g clipPath="url(#coin-r)">
            <circle cx="48" cy="36" r="27" fill="var(--no-tint-2)" stroke="var(--no)" strokeWidth="1.5" />
            <text x="48" y="43" textAnchor="middle" fontSize="20" fontWeight="650" fill="var(--no)" style={{ fontVariantNumeric: "tabular-nums" }}>$1</text>
          </g>
        </g>
        <text x="12" y="70" textAnchor="middle" fontSize="10" fontWeight="600" fill="var(--yes)" className="opacity-0 transition-opacity duration-200 group-hover/coin:opacity-100">YES$</text>
        <text x="84" y="70" textAnchor="middle" fontSize="10" fontWeight="600" fill="var(--no)" className="opacity-0 transition-opacity duration-200 group-hover/coin:opacity-100">NO$</text>
      </svg>
    </div>
  );
}

export function OneDollar() {
  const flag = useFlagship();
  const view = flag?.view ?? null;
  const symbol = view ? (view.markets[flag!.marketIdx]?.symbol ?? "SOL") : "SOL";
  const w = view ? worldPhrases(view.event) : null;
  const phr = w ? { yesLong: w.yesBare, noLong: w.noBare } : { yesLong: "the Fed hikes", noLong: "the Fed holds" };
  const hm = view ? view.markets[flag!.marketIdx] : null;
  // long in the world where the asset is priced higher, as in the hero
  const yesHigher = hm ? hm.cYes >= hm.cNo : false;
  const [deposit, setDeposit] = useState(100);
  const [levYes, setLevYes] = useState(5);
  const [levNo, setLevNo] = useState(3);
  const [p, setP] = useState(0.5);
  const [pTouched, setPTouched] = useState(false);
  const [mode, setMode] = useState<"both" | "yes">("both");

  // Start from the hero event's live pool odds until the reader moves the slider.
  const liveP = view?.pAmm ?? null;
  useEffect(() => {
    if (!pTouched && liveP != null) setP(Math.round(Math.min(0.95, Math.max(0.05, liveP)) * 100) / 100);
  }, [liveP, pTouched]);

  const quote = useMemo(() => {
    const { x, y } = initReserves(p, EXAMPLE_L);
    return quoteSwap(x, y, EXAMPLE_L, "noToYes", deposit, 30);
  }, [p, deposit]);

  const both = mode === "both";
  const marginYes = both ? deposit : deposit + quote.out;
  const marginNo = both ? deposit : 0;
  const share = Math.min(0.72, Math.max(0.28, p));
  const normal = both ? deposit * 2 : marginYes; // a normal venue needs each view margined on its own
  const ours = deposit;

  return (
    <section id="one-dollar" data-rail="One dollar" aria-labelledby="one-dollar-title" className="border-t border-line bg-surface/40">
      <div className="mx-auto max-w-[1280px] px-4 py-20 md:px-6 md:py-28">
        <div className="flex max-w-[760px] items-center gap-6">
          <SplitCoin />
          <div className="min-w-0">
            <h2 id="one-dollar-title" className="display text-2xl text-balance text-ink md:text-3xl">
              One dollar, two worlds
            </h2>
            <p className="mt-2 text-base text-pretty text-ink-2 md:text-lg">Only one world happens, so one deposit backs a trade in each.</p>
          </div>
        </div>
        <div className="mt-12 grid gap-10 lg:mt-16 lg:grid-cols-[minmax(0,4fr)_minmax(0,8fr)] lg:gap-14">
          <div className="flex flex-col gap-7">
            <Segmented
              label="What you want to hold"
              value={mode}
              onChange={setMode}
              options={[
                { value: "both", label: "A view in each world" },
                { value: "yes", label: "Only one world" },
              ]}
            />
            <Slider id="od-deposit" label="Deposit" value={deposit} min={10} max={10_000} step={10} onChange={setDeposit} display={usd(deposit, 0)} />
            <Slider id="od-lev-yes" label={`Leverage if ${phr.yesLong}`} value={levYes} min={1} max={10} step={1} onChange={setLevYes} display={`${levYes}x`} accent="var(--yes)" />
            <Slider
              id="od-lev-no"
              label={`Leverage if ${phr.noLong}`}
              value={levNo}
              min={1}
              max={10}
              step={1}
              onChange={setLevNo}
              display={both ? `${levNo}x` : "Not used"}
              accent="var(--no)"
            />
            <Slider
              id="od-p"
              label={<Term tip="The chance the market gives the event, set by its odds pool. Pre-set from the event in the hero; move it to try other odds.">Odds of YES</Term>}
              value={p}
              min={0.05}
              max={0.95}
              step={0.01}
              onChange={(v) => {
                setPTouched(true);
                setP(v);
              }}
              display={odds(p)}
              hint={liveP != null ? <Term tip={view?.event.question ?? ""}>Live pool: {odds(liveP)}</Term> : undefined}
            />
          </div>

          <div className="min-w-0">
            <div className="flex min-h-[300px] overflow-hidden rounded-[12px] border border-line bg-[color:color-mix(in_srgb,var(--surface)_45%,transparent)] max-sm:flex-col" aria-live="polite">
              <World tone="yes" name={phr.yesLong} share={share} margin={marginYes} position={marginYes * levYes} side={yesHigher ? "long" : "short"} symbol={symbol} used />
              <span aria-hidden="true" className="meniscus z-[1] max-sm:hidden" />
              <span aria-hidden="true" className="meniscus-h z-[1] sm:hidden" />
              <World tone="no" name={phr.noLong} share={1 - share} margin={marginNo} position={marginNo * levNo} side={yesHigher ? "short" : "long"} symbol={symbol} used={both} />
            </div>

            <div className="mt-8 grid gap-5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
              <div>
                <div className="flex items-baseline justify-between text-sm">
                  <span className="text-ink-2">{both ? "On a normal perp venue" : "Margin per dollar, normal venue"}</span>
                  <span className="num font-semibold text-ink">{both ? usd(normal, 0) : "1.00x"}</span>
                </div>
                <div className="mt-2 h-2 rounded-full bg-raised">
                  <div className="h-full rounded-full bg-ink-3 transition-[width] duration-500 motion-reduce:transition-none" style={{ width: both ? "100%" : `${(1 / (marginYes / deposit)) * 100}%` }} />
                </div>
                <p className="mt-2 text-xs text-ink-3">{both ? "Two accounts, each fully margined." : "$1 is $1 of margin."}</p>
              </div>
              <div>
                <div className="flex items-baseline justify-between text-sm">
                  <span className="text-ink-2">{both ? "On If Only" : "Margin per dollar, If Only"}</span>
                  <span className="num font-semibold text-ink">{both ? usd(ours, 0) : `${(marginYes / deposit).toFixed(2)}x`}</span>
                </div>
                <div className="mt-2 h-2 rounded-full bg-raised">
                  <div className="h-full rounded-full bg-ink transition-[width] duration-500 motion-reduce:transition-none" style={{ width: both ? "50%" : "100%" }} />
                </div>
                <p className="mt-2 text-xs text-ink-3">
                  {both ? (
                    "One deposit backs both. Only one lands."
                  ) : (
                    <Term tip={`Swap NO$ for YES$ in the pool: about 1 / p at ${odds(p)}, before the swap fee (0.30% at open, rising toward a 0.90% cap) and ${(quote.impact * 100).toFixed(2)}% price impact.`}>
                      Swap NO$ for YES$: about {(1 / p).toFixed(2)}x
                    </Term>
                  )}
                </p>
              </div>
            </div>
            <p className="mt-6 text-xs text-ink-3">Example from your inputs and the protocol&apos;s formulas.</p>
          </div>
        </div>
      </div>
    </section>
  );
}
