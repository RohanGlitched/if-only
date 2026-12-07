"use client";

import { forwardRef } from "react";
import { ForkChart } from "./ForkChart";
import { useForkSeries } from "./useForkSeries";
import type { ForkChartHandle, ForkChartProps } from "./types";
import type { EventView } from "@/lib/data/derive";
import { usd, odds } from "@/lib/format";

/** The Fork chart wired to an event's live data. */
export const LiveFork = forwardRef<
  ForkChartHandle,
  { view: EventView; windowSec?: number; compact?: boolean; quiet?: boolean; className?: string; myPosition?: ForkChartProps["myPosition"] }
>(function LiveFork(
  { view, windowSec = 6 * 3600, compact, quiet, className, myPosition },
  ref,
) {
  const ev = view.event;
  const m0 = view.m0;
  const resolved = ev.status !== "open";
  // a resolved event keeps the fork where trading stopped
  const until = resolved ? ev.closeTs - 1800 : undefined;
  const series = useForkSeries(ev.id, (m0?.assetId ?? 0) as 0 | 1 | 2, windowSec, until);
  const last = series.history[series.history.length - 1];
  const now = last?.t ?? 0;
  const lastB = series.branches[series.branches.length - 1];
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
      branches={series.branches}
      now={now}
      resolveTs={ev.resolveTs}
      cYes={cYes}
      cNo={cNo}
      pAmm={view.pAmm ?? 0.5}
      status={resolved ? { kind: "resolved", winner: (ev.outcome ?? 0) as 0 | 1 } : { kind: "open" }}
      symbol={m0.symbol}
      threshold={ev.cond && ev.cond.assetId === m0.assetId ? ev.cond.threshold : undefined}
      thresholdLabel={ev.cond ? `Condition: ${m0.symbol} ${ev.cond.cmp === "gte" ? "at or above" : "below"} ${usd(ev.cond.threshold, 0)}` : undefined}
      compact={compact}
      quiet={quiet}
      myPosition={myPosition}
      ariaLabel={label}
    />
  );
});
