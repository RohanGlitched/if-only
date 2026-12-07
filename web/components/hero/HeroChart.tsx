"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { ForkChart } from "@/components/fork/ForkChart";
import { useForkSeries } from "@/components/fork/useForkSeries";
import type { SpotPoint } from "@/components/fork/types";
import { odds, usd } from "@/lib/format";
import type { HeroWorlds } from "./heroData";
import { slowmo } from "./slowmo";

const OPEN = { kind: "open" } as const;
/** The static fork shows from here (globals.css .hx-fork); a canvas that mounts later skips its own draw-in. */
const STATIC_AT_MS = 900;

const noop = () => () => {};
function useHydrated(): boolean {
  return useSyncExternalStore(noop, () => true, () => false);
}

/** The hero's fork band: Reality's last six hours, splitting at now into the two worlds. Transparent over the light field. */
export function HeroChart({ worlds, initialHistory }: { worlds: HeroWorlds; initialHistory: SpotPoint[] }) {
  const hydrated = useHydrated();
  const series = useForkSeries(worlds.eventId, worlds.m.assetId, 6 * 3600);
  const history = series.history.length >= 2 ? series.history : initialHistory;
  // late = the static fork was already on screen when the canvas arrived: the canvas then appears drawn, not drawing
  const [late] = useState(() => typeof window !== "undefined" && performance.now() > STATIC_AT_MS * slowmo());
  const [staticGone, setStaticGone] = useState(false);
  useEffect(() => {
    if (!hydrated) return;
    // two frames, so the canvas has painted before the static fork leaves
    let b = 0;
    const a = requestAnimationFrame(() => {
      b = requestAnimationFrame(() => setStaticGone(true));
    });
    return () => {
      cancelAnimationFrame(a);
      cancelAnimationFrame(b);
    };
  }, [hydrated]);
  if (history.length < 2) return null;
  const now = history[history.length - 1].t;
  return (
    <div className="relative h-full w-full">
      {!staticGone && initialHistory.length >= 2 && <StaticFork worlds={worlds} history={initialHistory} />}
      {hydrated && (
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
          revealMs={late ? 1 : 900}
          heroRevealDelayMs={!late && performance.now() < 1500 * slowmo() ? Math.max(0, 300 - performance.now() / slowmo()) : 0}
          ariaLabel={`${worlds.question} ${worlds.m.symbol} is ${usd(worlds.m.spot)} today. If YES, ${usd(worlds.m.cYes)}; if NO, ${usd(worlds.m.cNo)}. Odds of YES ${odds(worlds.p)}.`}
        />
      )}
    </div>
  );
}

/**
 * The fork as server-rendered SVG, in the canvas's geometry (plot inset 18/28/26 px, split at 56% on desktop and 50%
 * on phones, the same smoothing and curves). It stays invisible unless the page is still static after 0.9 s, so a slow
 * device never shows a bare hero while the canvas loads, and a fast one never sees it at all.
 */
function StaticFork({ worlds, history }: { worlds: HeroWorlds; history: SpotPoint[] }) {
  const k = 3;
  const hist =
    history.length > 12
      ? history.map((pt, i) => {
          if (i >= history.length - 1) return pt;
          let s = 0;
          let n = 0;
          for (let j = Math.max(0, i - k); j <= Math.min(history.length - 1, i + k); j++) {
            s += history[j].p;
            n++;
          }
          return { t: pt.t, p: s / n };
        })
      : history;
  const { cYes, cNo } = worlds.m;
  let lo = Math.min(cYes, cNo);
  let hi = Math.max(cYes, cNo);
  for (const pt of hist) {
    lo = Math.min(lo, pt.p);
    hi = Math.max(hi, pt.p);
  }
  const spot = hist[hist.length - 1].p;
  const span = Math.max(hi - lo, spot * 0.004);
  lo -= span * 0.08;
  hi += span * 0.08;
  const fy = (v: number) => 1 - (v - lo) / (hi - lo); // 0 top .. 1 bottom of the plot
  const tMin = hist[0].t;
  const tNow = hist[hist.length - 1].t;
  const pY = worlds.p;
  const yNow = fy(spot);
  const yYes = fy(cYes);
  const yNo = fy(cNo);

  const tags = [
    { w: 0 as const, y: yYes, other: yNo, txt: `If YES  ${usd(cYes, cYes >= 10_000 ? 0 : 2)}` },
    { w: 1 as const, y: yNo, other: yYes, txt: `If NO  ${usd(cNo, cNo >= 10_000 ? 0 : 2)}` },
  ];

  const svg = (split: number, cls: string) => {
    const X = 1000;
    const xNow = X * split;
    const fw = X - xNow;
    const hx = (t: number) => (((t - tMin) / Math.max(1, tNow - tMin)) * xNow).toFixed(1);
    const H = 1000;
    const hPath = hist.map((pt, i) => `${i ? "L" : "M"}${hx(pt.t)} ${(fy(pt.p) * H).toFixed(1)}`).join("");
    const curve = (yEnd: number) => `M${xNow} ${yNow * H}C${xNow + fw * 0.34} ${yNow * H} ${xNow + fw * 0.5} ${yEnd * H} ${X} ${yEnd * H}`;
    return (
      <svg viewBox={`0 0 ${X} ${H}`} preserveAspectRatio="none" className={`absolute inset-0 h-full w-full overflow-visible ${cls}`}>
        <path d={hPath} pathLength={1} data-draw="" fill="none" stroke="var(--ink)" strokeOpacity={0.9} strokeWidth={1.6} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
        <path d={curve(yYes)} pathLength={1} data-draw="" fill="none" stroke="var(--yes)" strokeWidth={1.6 + 2.6 * pY} vectorEffect="non-scaling-stroke" strokeLinecap="round" />
        <path d={curve(yNo)} pathLength={1} data-draw="" fill="none" stroke="var(--no)" strokeWidth={1.6 + 2.6 * (1 - pY)} vectorEffect="non-scaling-stroke" strokeLinecap="round" />
      </svg>
    );
  };

  return (
    <div aria-hidden="true" className="hx-fork pointer-events-none absolute inset-0">
      <div className="absolute top-[18px] right-[28px] bottom-[26px] left-0">
        {svg(0.56, "max-md:hidden")}
        {svg(0.5, "md:hidden")}
        <span
          className="absolute size-[7px] -translate-1/2 rounded-full bg-ink max-md:left-1/2 md:left-[56%]"
          style={{ top: `${(yNow * 100).toFixed(2)}%` }}
        />
        {tags.map((t) => {
          const upper = t.y < t.other || (t.y === t.other && t.w === 0);
          // outer side of its own line, inner side when the plot edge has no room (same rule as the canvas)
          let off = upper ? -13 : 13;
          if ((upper && t.y < 0.12) || (!upper && t.y > 0.88)) off = -off;
          return (
            <span
              key={t.w}
              className={`num absolute right-1 -translate-y-1/2 text-xs font-semibold whitespace-pre ${t.w === 0 ? "text-yes-ink" : "text-no-ink"}`}
              style={{ top: `calc(${(t.y * 100).toFixed(2)}% + ${off}px)` }}
            >
              {t.txt}
            </span>
          );
        })}
      </div>
    </div>
  );
}
