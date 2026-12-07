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
          <dt className="text-xs text-ink-2">Margin you hold</dt>
          <dd className="num text-base font-medium text-ink">
            {usd(margin, 2)} <span className="text-ink-3">{yes ? "YES$" : "NO$"}</span>
          </dd>
        </div>
        <div>
          <dt className="text-xs text-ink-2">Position</dt>
          <dd className="display-num mt-1 text-[31px] text-ink">{used ? `${usd(position, 0)} ${side} ${symbol}` : <span className="text-ink-3">None</span>}</dd>
        </div>
        <div>
          <dt className="text-xs text-ink-2">If this world happens</dt>
          <dd className="text-sm text-ink">{used ? "Lands in Reality at its entry price" : "Nothing to land"}</dd>
        </div>
      </dl>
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
  const [upWorld, downWorld] = yesHigher ? [phr.yesLong, phr.noLong] : [phr.noLong, phr.yesLong];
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
    <section id="one-dollar" aria-labelledby="one-dollar-title" className="border-t border-line bg-surface/40">
      <div className="mx-auto max-w-[1280px] px-4 py-20 md:px-6 md:py-28">
        <div className="max-w-[680px]">
          <div className="mb-3 text-sm font-medium text-ink-2">The core idea</div>
          <h2 id="one-dollar-title" className="display text-2xl text-ink md:text-3xl">
            One dollar, two worlds
          </h2>
          <p className="mt-3 text-base text-pretty text-ink-2 md:text-lg md:leading-[30px]">
            Only one world will happen, so one deposit can back a position in each. Say you think {symbol} rallies if {upWorld} and falls if {downWorld}. Move the sliders.
          </p>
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
              hint={liveP != null ? `Live pool odds of “${view?.event.question}”: ${odds(liveP)}` : undefined}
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
                <p className="mt-2 text-xs text-ink-3">{both ? "Two accounts, one per view, each fully margined." : "One dollar is one dollar of margin."}</p>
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
                  {both
                    ? "One deposit backs both. One position lands; the other was never needed."
                    : `Swap your NO$ for YES$ in the pool: about 1 / p = ${(1 / p).toFixed(2)}x at ${odds(p)}, before the swap fee (0.30% at open, rising to 0.90% at resolution) and ${(quote.impact * 100).toFixed(2)}% price impact.`}
                </p>
              </div>
            </div>
            <p className="mt-6 text-xs text-ink-3">An interactive example: every number comes from your inputs and the protocol&apos;s formulas, not from live positions.</p>
          </div>
        </div>
      </div>
    </section>
  );
}
