"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { ForkChart } from "@/components/fork/ForkChart";
import { LiveFork } from "@/components/fork/LiveFork";
import { useForkSeries } from "@/components/fork/useForkSeries";
import type { ForkChartHandle } from "@/components/fork/types";
import type { EventView } from "@/lib/data/derive";
import { odds } from "@/lib/format";
import { impactCaption, worldPhrases } from "@/lib/copy";

/** Story timeline, ms from start. */
const T = {
  reveal: 1500, // history draws in
  forkEnd: 2900, // the fork opens to the live world prices
  oddsEnd: 4500, // odds glide toward the likelier world
  resolve: 4700, // the losing world dissolves, the winner lands
  handoff: 6900, // cross-fade to live data
  done: 7500,
};

/** Stable object: ForkChart resets to open whenever its status prop changes identity. */
const OPEN = { kind: "open" } as const;

const ease = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);

const MQ = "(prefers-reduced-motion: reduce)";
function subscribeMotion(cb: () => void) {
  const mq = window.matchMedia(MQ);
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
}
function useReducedMotion(): boolean {
  return useSyncExternalStore(subscribeMotion, () => window.matchMedia(MQ).matches, () => false);
}

/**
 * The hero card: on first view it plays one event from fork to landing in about seven seconds
 * (clearly labelled as an example run), then hands over to the live devnet chart. "Replay" runs it again.
 * Under reduced motion it starts live and Replay steps through the states without tweening.
 */
export function HeroFork({ view, marketIdx, href }: { view: EventView; marketIdx: number; href: string }) {
  const ev = view.event;
  const m = view.markets[marketIdx] ?? view.m0;
  const reduced = useReducedMotion();
  const series = useForkSeries(ev.id, (m?.assetId ?? 0) as 0 | 1 | 2, 6 * 3600);
  const ready = series.history.length >= 2 && !!m;

  const [run, setRun] = useState(0);
  const [phase, setPhase] = useState<"idle" | "story" | "live">("idle");
  const [t, setT] = useState(0);
  const storyRef = useRef<ForkChartHandle>(null);
  const resolvedRef = useRef(false);
  const startedRef = useRef(false);

  // Autoplay once per page view, as soon as history is in (skipped under reduced motion).
  useEffect(() => {
    if (!ready || startedRef.current) return;
    startedRef.current = true;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) setPhase("live");
    else setPhase("story");
  }, [ready]);

  useEffect(() => {
    if (phase !== "story") return;
    resolvedRef.current = false;
    const start = performance.now();
    let raf = 0;
    const tick = () => {
      const el = performance.now() - start;
      setT(el);
      if (el >= T.resolve && !resolvedRef.current) {
        resolvedRef.current = true;
        storyRef.current?.resolve(winnerRef.current);
      }
      if (el >= T.done) {
        setPhase("live");
        return;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [phase, run]);

  const spot = series.history[series.history.length - 1]?.p ?? m?.spot ?? 0;
  const liveImpact = m ? Math.abs(m.cYes - m.cNo) / Math.max(1e-9, m.spot) : 0;
  // the story uses the live world prices; if the worlds are flat it shows an example 2.5% gap
  const tYes = m && liveImpact >= 0.005 ? spot * (m.cYes / m.spot) : spot * 0.975;
  const tNo = m && liveImpact >= 0.005 ? spot * (m.cNo / m.spot) : spot * 1.0;
  const pLive = view.pAmm ?? 0.5;
  const winner: 0 | 1 = pLive >= 0.5 ? 0 : 1;
  const winnerRef = useRef<0 | 1>(winner);
  useEffect(() => {
    winnerRef.current = winner;
  }, [winner]);
  // glide to the live odds (kept inside 10–90% so both worlds stay visible), or to 76/24 when the pool is near even
  const pEnd = Math.abs(pLive - 0.5) > 0.1 ? Math.min(0.9, Math.max(0.1, pLive)) : winner === 0 ? 0.76 : 0.24;

  const step = (x: number) => (reduced ? (x >= 1 ? 1 : 0) : ease(x));
  const kFork = step((t - T.reveal) / (T.forkEnd - T.reveal));
  const kOdds = step((t - T.forkEnd) / (T.oddsEnd - T.forkEnd));
  const sYes = spot + (tYes - spot) * kFork;
  const sNo = spot + (tNo - spot) * kFork;
  const sP = 0.5 + (pEnd - 0.5) * kOdds;

  const story = phase === "story";
  const handing = story && t >= T.handoff;
  // the header always shows the live odds; the example run's odds live inside the plot only
  const shownP = pLive;
  const phr = worldPhrases(ev);
  const caption = m ? impactCaption(ev, m.symbol) : undefined;

  const label = !ready
    ? null
    : story
      ? t < T.forkEnd
        ? `Example run: the event splits ${m?.symbol ?? "the price"} into two worlds`
        : t < T.resolve
          ? "Example run: odds move as traders take a view"
          : `Example run: ${winner === 0 ? phr.yes : phr.no}, that world lands`
      : "Live on Solana";

  return (
    <div className="rounded-[12px] border border-line bg-surface">
      <div className="flex items-start justify-between gap-4 px-5 pt-4 pb-1 md:px-6 md:pt-5">
        <div className="min-w-0">
          <Link href={href} className="text-sm text-ink hover:underline hover:decoration-[color:var(--line-2)] hover:underline-offset-4">
            {ev.question}
          </Link>
          <div className="mt-0.5 text-xs text-ink-2">{m?.symbol} in each world</div>
        </div>
        <div className="num flex shrink-0 items-center gap-3 text-sm max-[480px]:flex-col max-[480px]:items-end max-[480px]:gap-0">
          <span className="text-yes">YES {odds(shownP)}</span>
          <span className="text-no">NO {odds(1 - shownP)}</span>
        </div>
      </div>

      <div className="relative aspect-[16/11] w-full px-1 pb-1 sm:aspect-[16/10] md:px-2">
        {!ready ? (
          <div className="skeleton m-4 h-[calc(100%-2rem)]" />
        ) : (
          <>
            <div
              className={`absolute inset-0 px-1 pb-1 transition-opacity duration-500 motion-reduce:transition-none md:px-2 ${story && !handing ? "pointer-events-none opacity-0" : "opacity-100"}`}
              aria-hidden={story && !handing}
            >
              <LiveFork view={view} marketIdx={marketIdx} quiet worldLabels={{ yes: phr.yes, no: phr.no }} impactCaption={caption} />
            </div>
            {story && (
              <div
                className={`absolute inset-0 px-1 pb-1 transition-opacity duration-500 motion-reduce:transition-none md:px-2 ${handing ? "opacity-0" : "opacity-100"}`}
              >
                <ForkChart
                  key={run}
                  ref={storyRef}
                  history={series.history}
                  branches={[]}
                  now={series.history[series.history.length - 1].t}
                  resolveTs={ev.resolveTs}
                  cYes={sYes}
                  cNo={sNo}
                  pAmm={sP}
                  status={OPEN}
                  symbol={m!.symbol}
                  quiet
                  revealMs={T.reveal}
                  worldLabels={{ yes: phr.yes, no: phr.no }}
                  impactCaption={caption}
                  resolvedLabel={(w) => (w === 0 ? "Example: if YES happens" : "Example: if NO happens")}
                  ariaLabel={`Example run of ${ev.question}: ${m!.symbol} splits into a YES world and a NO world, the odds move, and the ${winner === 0 ? "YES" : "NO"} world lands.`}
                />
              </div>
            )}
          </>
        )}
      </div>

      <div className="flex items-center justify-between gap-3 border-t border-line px-5 py-2.5 md:px-6">
        <span className="flex min-w-0 items-center gap-2 text-xs text-ink-2" aria-live="polite">
          {label && (
            <>
              <span
                aria-hidden="true"
                className={`h-1.5 w-1.5 shrink-0 rounded-full ${story ? "bg-ink-3" : "bg-up"}`}
              />
              <span className="truncate">{label}</span>
            </>
          )}
        </span>
        {ready && (
          <button
            type="button"
            onClick={() => {
              setRun((r) => r + 1);
              setT(0);
              setPhase("story");
            }}
            disabled={story && !handing}
            className="shrink-0 rounded-[8px] px-2 py-1 text-xs text-ink-2 transition-colors hover:text-ink disabled:opacity-40"
          >
            Replay
          </button>
        )}
      </div>
    </div>
  );
}
