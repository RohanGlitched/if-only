"use client";

import { useMemo, useRef, useState } from "react";
import { ForkChart } from "@/components/fork/ForkChart";
import type { ForkChartHandle, ForkStatus, SpotPoint, BranchPoint } from "@/components/fork/types";
import { fbm } from "@/lib/data/sim";
import { Button, Panel } from "@/components/ui/primitives";

interface Case {
  id: string;
  title: string;
  note: string;
  p: number;
  impact: number;
  status: ForkStatus;
  compact?: boolean;
  threshold?: boolean;
  short?: boolean;
}

const CASES: Case[] = [
  { id: "even", title: "Open, even odds", note: "p = 0.50. Both branches carry equal weight.", p: 0.5, impact: 0.05, status: { kind: "open" } },
  { id: "yes", title: "Open, YES favoured", note: "p = 0.82. The YES branch is heavier and brighter.", p: 0.82, impact: 0.06, status: { kind: "open" } },
  { id: "no", title: "Open, NO favoured", note: "p = 0.18. Weight follows probability.", p: 0.18, impact: 0.045, status: { kind: "open" } },
  { id: "neg", title: "Negative impact", note: "The event is bad for the asset: C_yes sits below C_no.", p: 0.6, impact: -0.04, status: { kind: "open" } },
  { id: "tight", title: "Tiny impact", note: "Branches nearly overlap; labels keep their distance.", p: 0.55, impact: 0.004, status: { kind: "open" } },
  { id: "cond", title: "Oracle condition", note: "A dashed line marks the resolution threshold.", p: 0.44, impact: 0.05, status: { kind: "open" }, threshold: true },
  { id: "resY", title: "Resolved YES", note: "The NO world is void; the YES world has landed.", p: 0.7, impact: 0.05, status: { kind: "resolved", winner: 0 } },
  { id: "resN", title: "Resolved NO", note: "The YES world is void.", p: 0.3, impact: 0.05, status: { kind: "resolved", winner: 1 } },
  { id: "compact", title: "Compact embed", note: "Smaller type and fewer labels, for cards.", p: 0.64, impact: 0.05, status: { kind: "open" }, compact: true },
  { id: "short", title: "Final minutes", note: "Little history, resolution close.", p: 0.91, impact: 0.03, status: { kind: "open" }, short: true },
];

const NOW = 1_765_000_000;

function useCaseData(c: Case, seed: number) {
  return useMemo(() => {
    const win = c.short ? 1800 : 6 * 3600;
    const step = win / 240;
    const history: SpotPoint[] = [];
    const branches: BranchPoint[] = [];
    for (let i = 0; i <= 240; i++) {
      const t = NOW - win + i * step;
      const S = 182 * Math.exp(fbm(t, seed, [9000, 2400, 600, 120], [0.02, 0.008, 0.003, 0.001]));
      history.push({ t, p: S });
      const age = i / 240;
      const imp = c.impact * (0.5 + 0.5 * age);
      const pp = Math.min(0.97, Math.max(0.03, c.p + 0.04 * fbm(t, seed + 9, [3000], [1])));
      branches.push({ t, cYes: S * (1 + (1 - pp) * imp), cNo: S * (1 - pp * imp) });
    }
    const last = history[history.length - 1].p;
    return {
      history,
      branches,
      resolveTs: Math.floor(Date.now() / 1000) + (c.short ? 600 : 2 * 86400 + 4 * 3600),
      cYes: last * (1 + (1 - c.p) * c.impact),
      cNo: last * (1 - c.p * c.impact),
      threshold: c.threshold ? Math.round(last * 1.015) : undefined,
    };
  }, [c, seed]);
}

function LabCard({ c, i }: { c: Case; i: number }) {
  const d = useCaseData(c, 40 + i * 13);
  const ref = useRef<ForkChartHandle>(null);
  const [status, setStatus] = useState<ForkStatus>(c.status);
  return (
    <Panel as="section" className="overflow-hidden" aria-labelledby={`lab-${c.id}`}>
      <div className="flex flex-wrap items-start justify-between gap-3 px-5 pt-4">
        <div>
          <h2 id={`lab-${c.id}`} className="text-sm font-semibold text-ink">
            {c.title}
          </h2>
          <p className="mt-0.5 text-sm text-ink-2">{c.note}</p>
        </div>
        <div className="flex gap-2">
          {status.kind === "open" ? (
            <>
              <Button size="sm" variant="secondary" onClick={() => setStatus({ kind: "resolved", winner: 0 })}>
                Resolve YES
              </Button>
              <Button size="sm" variant="secondary" onClick={() => setStatus({ kind: "resolved", winner: 1 })}>
                Resolve NO
              </Button>
            </>
          ) : (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setStatus({ kind: "open" });
                ref.current?.reset();
              }}
            >
              Reset
            </Button>
          )}
        </div>
      </div>
      <div className="aspect-[16/9] w-full px-2 pb-2">
        <ForkChart
          ref={ref}
          history={d.history}
          branches={d.branches}
          now={NOW}
          resolveTs={d.resolveTs}
          cYes={d.cYes}
          cNo={d.cNo}
          pAmm={c.p}
          status={status}
          symbol="SOL"
          threshold={d.threshold}
          thresholdLabel={d.threshold ? `Condition: SOL at or above $${d.threshold}` : undefined}
          compact={c.compact}
        />
      </div>
    </Panel>
  );
}

export function ForkLab() {
  return (
    <div className="mx-auto w-full max-w-[1280px] px-4 py-12 md:px-6">
      <h1 className="display text-2xl md:text-3xl">Fork chart lab</h1>
      <p className="mt-3 max-w-[680px] text-ink-2">
        Every state of the Fork chart with fixed inputs, for review. Hover a chart for readouts, focus it and use the arrow keys, or resolve it to watch the losing world dissolve and the winner land.
      </p>
      <div className="mt-10 grid gap-6 lg:grid-cols-2">
        {CASES.map((c, i) => (
          <LabCard key={c.id} c={c} i={i} />
        ))}
      </div>
    </div>
  );
}
