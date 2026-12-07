"use client";

import { forwardRef } from "react";
import { ForkChart } from "./ForkChart";
import { useForkSeries } from "./useForkSeries";
import type { ForkChartHandle, ForkChartProps } from "./types";
import type { EventView } from "@/lib/data/derive";
import { clock, usd, odds } from "@/lib/format";
import { useData } from "@/components/data/DataProvider";

/** The Fork chart wired to an event's live data. */
export const LiveFork = forwardRef<
  ForkChartHandle,
  {
    view: EventView;
    /** which of the event's markets to draw (default: the first) */
    marketIdx?: number;
    windowSec?: number;
    compact?: boolean;
    quiet?: boolean;
    className?: string;
    myPosition?: ForkChartProps["myPosition"];
    worldLabels?: ForkChartProps["worldLabels"];
    impactCaption?: string;
    variant?: ForkChartProps["variant"];
    world?: 0 | 1;
    lens?: boolean;
    onLensSwitch?: (w: 0 | 1) => void;
    /** odds to label the branch ends with (the header's lead odds: the model once the pool has closed) */
    odds?: number | null;
    whatIf?: ForkChartProps["whatIf"];
  }
>(function LiveFork(
  { view, marketIdx = 0, windowSec = 6 * 3600, compact, quiet, className, myPosition, worldLabels, impactCaption, variant, world, lens, onLensSwitch, odds: oddsIn, whatIf },
  ref,
) {
  const { now: clockNow } = useData();
  const ev = view.event;
  const m0 = view.markets[marketIdx] ?? view.m0;
  // the indexer's world-price history is for the first market
  const useBranches = (view.markets[marketIdx] ? marketIdx : 0) === 0;
  const resolved = ev.status !== "open";
  // past the deadline but not resolved yet: the chart freezes at the resolution time
  const resolving = !resolved && ev.kind !== "reality" && clockNow > 0 && clockNow >= ev.resolveTs;
  const since = resolving ? clockNow - ev.resolveTs : 0;
  // a resolved event draws its history up to the resolution time, which is where the fork resolved
  const until = resolved || resolving ? ev.resolveTs : undefined;
  const series = useForkSeries(ev.id, (m0?.assetId ?? 0) as 0 | 1 | 2, windowSec, until);
  const last = series.history[series.history.length - 1];
  const now = last?.t ?? 0;
  const branches = useBranches ? series.branches : [];
  const lastB = branches[branches.length - 1];
  const cYes = resolved && lastB ? lastB.cYes : (m0?.cYes ?? 0);
  const cNo = resolved && lastB ? lastB.cNo : (m0?.cNo ?? 0);
  if (!m0 || series.history.length < 2) {
    return <div className={`skeleton h-full w-full ${className ?? ""}`} aria-label="Loading chart" />;
  }
  const label = `${ev.question} ${m0.symbol} ${usd(m0.spot)} now. If YES ${usd(cYes)}, if NO ${usd(cNo)}. Odds of YES ${odds(view.pAmm)}.`;
  return (
    <ForkChart
      ref={ref}
      className={className}
      history={series.history}
      branches={branches}
      now={now}
      resolveTs={ev.resolveTs}
      cYes={cYes}
      cNo={cNo}
      pAmm={oddsIn ?? view.pAmm ?? 0.5}
      status={resolved ? { kind: "resolved", winner: (ev.outcome ?? 0) as 0 | 1 } : { kind: "open" }}
      symbol={m0.symbol}
      threshold={ev.cond && ev.cond.assetId === m0.assetId ? ev.cond.threshold : undefined}
      thresholdLabel={ev.cond ? `Condition: ${m0.symbol} ${ev.cond.cmp === "gte" ? "at or above" : "below"} ${usd(ev.cond.threshold, ev.cond.threshold >= 1000 ? 0 : 2)}` : undefined}
      nowLabel={resolved ? `Resolved ${clock(ev.resolveTs)}` : resolving ? `Deadline ${clock(ev.resolveTs)}` : undefined}
      statusLabel={resolving ? `Resolving ${Math.floor(since / 60)}:${String(since % 60).padStart(2, "0")}` : undefined}
      splitAt={resolving ? 0.9 : undefined}
      whatIf={whatIf}
      endLabel={resolved ? (ev.status === "landed" ? "Landed" : " ") : resolving ? " " : undefined}
      timeNote={compact || quiet ? undefined : "local time"}
      compact={compact}
      quiet={quiet}
      myPosition={myPosition}
      worldLabels={worldLabels}
      impactCaption={impactCaption}
      variant={variant}
      world={world}
      lens={lens}
      onLensSwitch={onLensSwitch}
      ariaLabel={label}
    />
  );
});
