"use client";

import { ForkChart } from "@/components/fork/ForkChart";
import { useForkSeries } from "@/components/fork/useForkSeries";
import type { SpotPoint } from "@/components/fork/types";
import { odds, usd } from "@/lib/format";
import type { HeroWorlds } from "./heroData";
import { slowmo } from "./slowmo";

const OPEN = { kind: "open" } as const;

/** The hero's fork band: Reality's last six hours, splitting at now into the two worlds. Transparent over the light field. */
export function HeroChart({ worlds, initialHistory }: { worlds: HeroWorlds; initialHistory: SpotPoint[] }) {
  const series = useForkSeries(worlds.eventId, worlds.m.assetId, 6 * 3600);
  const history = series.history.length >= 2 ? series.history : initialHistory;
  if (history.length < 2) return null;
  const now = history[history.length - 1].t;
  return (
    <ForkChart
      variant="hero"
      history={history}
      now={now}
      resolveTs={worlds.resolveTs}
      cYes={worlds.m.cYes}
      cNo={worlds.m.cNo}
      pAmm={worlds.p}
      status={OPEN}
      symbol={worlds.m.symbol}
      worldLabels={{ yes: "YES", no: "NO" }}
      endLabel={`Resolves ${new Date(worlds.resolveTs * 1000).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "UTC" })} UTC`}
      revealMs={900}
      heroRevealDelayMs={performance.now() < 1500 * slowmo() ? Math.max(0, 300 - performance.now() / slowmo()) : 0}
      ariaLabel={`${worlds.question} ${worlds.m.symbol} is ${usd(worlds.m.spot)} today. If YES, ${usd(worlds.m.cYes)}; if NO, ${usd(worlds.m.cNo)}. Odds of YES ${odds(worlds.p)}.`}
    />
  );
}
