"use client";

import { useId, useMemo, useState } from "react";
import { initReserves, quoteSwap } from "@/lib/math/pmamm";
import { useData } from "@/components/data/DataProvider";
import { LiveFork } from "@/components/fork/LiveFork";
import { odds, pct, usd, countdown, signedUsd, signedPct } from "@/lib/format";
import { CodeBlock } from "./Code";

const EXAMPLE_L = 50_000;

function Slider({
  label,
  value,
  min,
  max,
  step,
  onChange,
  format,
  accent = "var(--ink)",
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
  format: (v: number) => string;
  accent?: string;
}) {
  const id = useId();
  const fill = ((value - min) / (max - min)) * 100;
  return (
    <div>
      <div className="flex items-baseline justify-between">
        <label htmlFor={id} className="text-sm text-ink-2">
          {label}
        </label>
        <span className="num text-sm font-medium text-ink">{format(value)}</span>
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
    </div>
  );
}

function Out({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="min-w-0 border-t border-line pt-3">
      <div className="text-xs text-ink-2">{label}</div>
      <div className="display-num mt-1.5 text-[20px] text-ink">{value}</div>
      {sub && <div className="num mt-0.5 text-xs text-ink-3">{sub}</div>}
    </div>
  );
}

/** Interactive example: capital efficiency and a pm-AMM quote from inputs only. */
export function EfficiencyCalculator() {
  const [p, setP] = useState(0.62);
  const [deposit, setDeposit] = useState(100);
  const [lev, setLev] = useState(5);
  const depId = useId();

  const r = useMemo(() => {
    const { x, y } = initReserves(p, EXAMPLE_L);
    const q = quoteSwap(x, y, EXAMPLE_L, "noToYes", deposit, 30);
    const yesHeld = deposit + q.out;
    return { q, yesHeld, ideal: deposit / p, eff: yesHeld / deposit };
  }, [p, deposit]);

  return (
    <div className="relative my-8 min-w-0 overflow-hidden rounded-[12px] border border-line bg-[color:color-mix(in_srgb,var(--surface)_55%,transparent)]">
      <span aria-hidden="true" className="pointer-events-none absolute inset-0" style={{ background: `radial-gradient(60% 80% at 0% 0%, var(--yes-glow), transparent 70%)`, opacity: 0.4 + 0.6 * p }} />
      <div className="relative flex flex-wrap items-baseline justify-between gap-2 border-b border-line px-5 py-3.5">
        <div className="text-sm font-medium text-ink">Interactive example</div>
        <div className="text-xs text-ink-2">Inputs only, not live data. Example pool depth L = {EXAMPLE_L.toLocaleString("en-US")}.</div>
      </div>
      <div className="relative grid gap-8 p-5 md:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] md:p-6">
        <div className="flex flex-col gap-5">
          <Slider label="Probability of YES (p)" value={p} min={0.05} max={0.95} step={0.01} onChange={setP} format={(v) => pct(v, 0)} accent="var(--yes)" />
          <div>
            <label htmlFor={depId} className="text-sm text-ink-2">
              Deposit
            </label>
            <div className="mt-1.5 flex h-10 items-center rounded-[8px] border border-line bg-[color:color-mix(in_srgb,var(--bg)_60%,transparent)] px-3 focus-within:border-line-2">
              <span className="text-ink-3">$</span>
              <input
                id={depId}
                type="number"
                inputMode="decimal"
                min={1}
                max={100000}
                value={deposit}
                onChange={(e) => setDeposit(Math.max(0, Math.min(100_000, Number(e.target.value) || 0)))}
                className="num ml-1 w-full bg-transparent text-ink outline-none"
              />
              <span className="text-sm text-ink-3">USDC</span>
            </div>
          </div>
          <Slider label="Leverage in the YES world" value={lev} min={1} max={10} step={1} onChange={setLev} format={(v) => `${v}x`} />
          <p className="text-sm leading-[1.6] text-ink-2">
            Split {usd(deposit, 2)} into {deposit.toLocaleString("en-US")} YES$ and {deposit.toLocaleString("en-US")} NO$, then sell the NO$ to the pool for more YES$.
          </p>
        </div>
        <div className="grid grid-cols-2 content-start gap-x-6 gap-y-4">
          <Out label="YES$ you hold" value={r.yesHeld.toLocaleString("en-US", { maximumFractionDigits: 2 })} sub={`Ideal 1/p: ${r.ideal.toLocaleString("en-US", { maximumFractionDigits: 2 })}`} />
          <Out label="Margin efficiency" value={`${r.eff.toFixed(3)}x`} sub={`1/p = ${(1 / p).toFixed(3)}x`} />
          <Out label="Swap: NO$ in, YES$ out" value={r.q.out.toLocaleString("en-US", { maximumFractionDigits: 2 })} sub={`Fee ${r.q.fee.toFixed(2)} NO$ (30 bps, the fee at pool open; it rises toward a 90 bps cap, and price events stop swaps before reaching it)`} />
          <Out label="Price impact" value={pct(Math.max(0, r.q.impact), 2)} sub={`Odds ${odds(r.q.pBefore)} to ${odds(r.q.pAfter)}`} />
          <Out label={`Exposure at ${lev}x, YES world`} value={usd(r.yesHeld * lev, 2)} sub="Only if YES happens" />
          <Out label="If NO happens" value="YES$ void" sub="Loss capped at the deposit" />
        </div>
      </div>
    </div>
  );
}

/** The live flagship fork, embedded. */
export function LiveExample() {
  const { views, mode } = useData();
  const flag = views
    .filter((v) => v.event.status === "open" && v.event.id !== 0 && v.tradable)
    .sort((a, b) => b.volume - a.volume)[0];
  return (
    <figure className="my-8 min-w-0">
      <div className="overflow-hidden rounded-[12px] border border-line bg-[color:color-mix(in_srgb,var(--surface)_45%,transparent)]">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-3.5">
          {flag ? <div className="min-w-0 text-sm text-ink">{flag.event.question}</div> : <span className="skeleton h-5 w-2/3" />}
          {flag && (
            <div className="num flex shrink-0 gap-3 text-sm">
              <span className="font-semibold text-yes-ink">YES {odds(flag.pAmm)}</span>
              <span className="font-semibold text-no-ink">NO {odds(flag.pAmm != null ? 1 - flag.pAmm : null)}</span>
            </div>
          )}
        </div>
        <div className="aspect-[16/11] w-full px-1 pt-2 pb-2 sm:aspect-[16/9]">{flag ? <LiveFork view={flag} variant="card" /> : <div className="skeleton m-4 h-[calc(100%-2rem)]" />}</div>
      </div>
      <figcaption className="mt-3 max-w-[68ch] text-sm leading-[1.6] text-ink-2">
        {mode === "mock" ? "Preview data from the built-in simulator." : "Live from the devnet program."} The line arrives from the left, forks at now, and each branch ends at that world&apos;s price. Hover for readouts.
        {flag?.m0 && Math.abs(flag.m0.impactPct) >= 0.0005 && (
          <>
            {" "}
            Right now the event moves {flag.m0.symbol} by {signedUsd(flag.m0.impact)} ({signedPct(flag.m0.impactPct, 2)}) and resolves in {countdown(flag.secondsToResolve)}.
          </>
        )}
      </figcaption>
    </figure>
  );
}

/** Runs a GET against our own public API and shows the real response. */
export function TryRequest({ path }: { path: string }) {
  const [state, setState] = useState<{ status: number | null; body: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      const res = await fetch(path, { cache: "no-store" });
      const text = await res.text();
      let body = text;
      try {
        body = JSON.stringify(JSON.parse(text), null, 2);
      } catch {}
      if (body.length > 4000) body = body.slice(0, 4000) + "\n…";
      setState({ status: res.status, body });
    } catch {
      setState({ status: null, body: "The request did not reach the server. Check your connection and try again." });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="my-4">
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={run}
          disabled={busy}
          className="inline-flex h-8 items-center gap-2 rounded-full bg-ink px-3.5 text-sm font-semibold text-bg transition-opacity hover:opacity-90 disabled:opacity-50"
        >
          {busy ? "Requesting…" : "Send this request"}
        </button>
        <code className="font-mono text-xs break-all text-ink-2">GET {path}</code>
        {state && (
          <span className={`text-xs ${state.status && state.status < 400 ? "text-up" : "text-down"}`}>
            {state.status ? `Status ${state.status}` : "No response"}
          </span>
        )}
      </div>
      {state && <CodeBlock className="mt-3" code={state.body} lang={state.status ? "json" : "text"} title="Live response" />}
    </div>
  );
}
