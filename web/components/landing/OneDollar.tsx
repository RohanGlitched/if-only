"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { LandingSection } from "./Section";
import { useFlagship } from "./Hero";
import { Segmented, Term } from "@/components/ui/primitives";
import { initReserves, quoteSwap } from "@/lib/math/pmamm";
import { usd, pct, odds } from "@/lib/format";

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

function Row({ label, yes, no, strong }: { label: ReactNode; yes: ReactNode; no: ReactNode; strong?: boolean }) {
  return (
    <div className="grid grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)] items-baseline gap-3 border-t border-line py-3.5">
      <dt className="text-sm text-ink-2">{label}</dt>
      <dd className={`num text-right ${strong ? "text-base font-semibold text-ink" : "text-sm text-ink"}`}>{yes}</dd>
      <dd className={`num text-right ${strong ? "text-base font-semibold text-ink" : "text-sm text-ink"}`}>{no}</dd>
    </div>
  );
}

export function OneDollar() {
  const flag = useFlagship()?.view ?? null;
  const [deposit, setDeposit] = useState(100);
  const [levYes, setLevYes] = useState(5);
  const [levNo, setLevNo] = useState(3);
  const [p, setP] = useState(0.62);
  const [pTouched, setPTouched] = useState(false);
  const [mode, setMode] = useState<"both" | "yes">("both");

  // Start from the flagship event's live pool odds until the reader moves the slider.
  const liveP = flag?.pAmm ?? null;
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
  const sizeYes = marginYes * levYes;
  const sizeNo = marginNo * levNo;
  const normalCapital = deposit + deposit; // two separate accounts on a normal perp venue

  return (
    <LandingSection
      id="one-dollar"
      title="One dollar, two worlds"
      lede="Only one world will happen, so a dollar can back a position in each. Move the sliders to see what your deposit holds in each world."
    >
      <div className="grid gap-12 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-20">
        <div className="flex flex-col gap-7">
          <Segmented
            label="What you want to hold"
            value={mode}
            onChange={setMode}
            options={[
              { value: "both", label: "A view in each world" },
              { value: "yes", label: "Only the YES world" },
            ]}
          />
          <Slider id="od-deposit" label="Deposit" value={deposit} min={10} max={10_000} step={10} onChange={setDeposit} display={usd(deposit, 0)} />
          <Slider
            id="od-lev-yes"
            label="Leverage in the YES world"
            value={levYes}
            min={1}
            max={10}
            step={1}
            onChange={setLevYes}
            display={`${levYes}x`}
            accent="var(--yes)"
          />
          <Slider
            id="od-lev-no"
            label="Leverage in the NO world"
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
            label={<Term tip="The chance the market gives the event, set by the odds pool. Pre-set from the most traded event; move it to try other odds.">Odds of YES</Term>}
            value={p}
            min={0.05}
            max={0.95}
            step={0.01}
            onChange={(v) => {
              setPTouched(true);
              setP(v);
            }}
            display={odds(p)}
            hint={
              !pTouched && liveP != null
                ? `Starts at the live pool odds of “${flag?.event.question}”`
                : pTouched && liveP != null
                  ? `Live pool odds of the most traded event: ${odds(liveP)}`
                  : undefined
            }
          />
        </div>

        <div className="min-w-0">
          <dl>
            <div className="grid grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)] gap-3 pb-3">
              <span className="text-sm text-ink-3">In each world</span>
              <span className="flex items-center justify-end gap-2 text-sm font-medium text-yes">
                <span className="h-2 w-2 rounded-full bg-yes" aria-hidden="true" />
                YES world
              </span>
              <span className="flex items-center justify-end gap-2 text-sm font-medium text-no">
                <span className="h-2 w-2 rounded-full bg-no" aria-hidden="true" />
                NO world
              </span>
            </div>
            <Row
              label="Margin you hold"
              yes={`${usd(marginYes, 2)} YES$`}
              no={both ? `${usd(marginNo, 2)} NO$` : <span className="text-ink-3">Swapped to YES$</span>}
            />
            <Row
              label="Position you can open"
              yes={usd(sizeYes, 0)}
              no={both ? usd(sizeNo, 0) : <span className="text-ink-3">None</span>}
              strong
            />
            <Row
              label="If this world happens"
              yes="Lands in the real market"
              no={both ? "Lands in the real market" : <span className="text-ink-3">None</span>}
            />
            <Row
              label="If the other world happens"
              yes={both ? "Void" : "Void, with its YES$"}
              no={both ? "Void" : <span className="text-ink-3">None</span>}
            />
          </dl>

          <div className="mt-8 grid gap-6 border-t border-line pt-6 sm:grid-cols-2">
            {both ? (
              <>
                <div>
                  <div className="text-sm text-ink-2">On a normal perp exchange</div>
                  <div className="num mt-1 text-xl font-semibold text-ink">{usd(normalCapital, 0)}</div>
                  <p className="mt-1 text-sm text-ink-3">Two accounts, one for each view, each fully margined.</p>
                </div>
                <div>
                  <div className="text-sm text-ink-2">On If Only</div>
                  <div className="num mt-1 text-xl font-semibold text-ink">{usd(deposit, 0)}</div>
                  <p className="mt-1 text-sm text-ink-3">One deposit backs both. Only one world will happen, so one of the two positions lands and the other was never needed.</p>
                </div>
              </>
            ) : (
              <>
                <div>
                  <div className="text-sm text-ink-2">
                    <Term tip="Swap your NO dollars for YES dollars in the odds pool. Each NO$ buys about (1 − p) / p YES$, so a dollar ends up as about 1 / p YES$ of margin.">
                      Margin per dollar in the YES world
                    </Term>
                  </div>
                  <div className="num mt-1 text-xl font-semibold text-ink">{(marginYes / deposit).toFixed(2)}x</div>
                  <p className="mt-1 text-sm text-ink-3">
                    About 1 / p = {(1 / p).toFixed(2)}x at {odds(p)} odds, before price impact and the 0.30% swap fee.
                  </p>
                </div>
                <div>
                  <div className="text-sm text-ink-2">Swap quote in an example pool</div>
                  <div className="num mt-1 text-xl font-semibold text-ink">{usd(quote.out, 2)} YES$</div>
                  <p className="mt-1 text-sm text-ink-3">
                    For {usd(deposit, 0)} NO$ at liquidity {EXAMPLE_L.toLocaleString("en-US")}. Price impact {pct(quote.impact, 2)}, odds move to {odds(quote.pAfter)}.
                  </p>
                </div>
              </>
            )}
          </div>
          <p className="mt-6 text-xs text-ink-3">
            An interactive example: every number here comes from your inputs and the protocol&apos;s formulas, not from live positions.
          </p>
        </div>
      </div>
    </LandingSection>
  );
}
