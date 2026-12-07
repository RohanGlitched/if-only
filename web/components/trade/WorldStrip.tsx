"use client";

import { useEffect, useRef, useState, ViewTransition } from "react";
import type { EventView } from "@/lib/data/derive";
import type { World } from "@/lib/data/types";
import { Num, Term } from "@/components/ui/primitives";
import { compactUsd, odds, signedPct, usd } from "@/lib/format";
import { worldConditions } from "@/lib/eventText";
import { useData } from "@/components/data/DataProvider";
import { Collapse } from "@/components/hero/Collapse";
import { MODEL_QUOTE_LINE } from "@/lib/copy";
import { phaseOf, useModel, useLeadOdds } from "./common";
import { WhyPrice } from "./EventHeader";

/** Collapses already played this session, so a page revisit lands straight on the result. */
const played = new Set<number>();

/**
 * The two worlds side by side, split at the seam. The seam sits at the odds (YES gets p of the width), each world is
 * lit from its own edge, and the selected world is brighter. When the event resolves, the losing world loses bit depth,
 * drains into the seam and the winner takes the strip: the same collapse as the landing ribbon.
 */
export function WorldStrip({
  view,
  marketIdx,
  world,
  onWorld,
  balances,
}: {
  view: EventView;
  marketIdx: number;
  world: World;
  onWorld: (w: World) => void;
  balances: [number, number] | null;
}) {
  const { now } = useData();
  const ev = view.event;
  const phase = phaseOf(ev, now);
  const resolved = phase === "resolved";
  const lead = useLeadOdds(view);
  const p = lead?.lead ?? view.pAmm ?? 0.5;
  // the seam sits at the odds; only the small world's text gets compact below 30% of the width
  const share = Math.min(0.97, Math.max(0.03, p));
  const m = view.markets[marketIdx] ?? view.m0;
  const model = useModel(resolved ? null : ev.id);
  const winner = (ev.outcome ?? 0) as World;

  // Remember the last odds drawn while the event was open (this page and this session), so the collapse starts from
  // the split the viewer last saw, never from the pool after resolution.
  const lastOpenP = useRef<number | null>(null);
  useEffect(() => {
    if (resolved || !(p > 0 && p < 1)) return;
    lastOpenP.current = p;
    try {
      sessionStorage.setItem(`ifonly:p:${ev.id}`, String(p));
    } catch {}
  }, [resolved, p, ev.id]);

  // the collapse: plays once per event per session, when the strip first shows a resolved event
  const rootRef = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(!resolved);
  const [collapsing, setCollapsing] = useState(false);
  const [pBefore, setPBefore] = useState<number | null>(null);
  const [vertical, setVertical] = useState(false);
  useEffect(() => {
    if (!resolved || played.has(ev.id)) return;
    played.add(ev.id);
    let stop = false;
    const go = (pb: number) => {
      if (stop) return;
      setVertical(window.matchMedia("(max-width: 767px)").matches);
      setPBefore(pb);
      setCollapsing(true);
      // bring the strip fully into view, so the collapse is seen
      if (wasOpen.current) {
        const behavior: ScrollBehavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
        rootRef.current?.scrollIntoView({ block: "nearest", behavior });
        // the resolved facts above can still grow as they arrive: keep the strip clear of the phone's pinned bar
        for (const ms of [900, 2000]) setTimeout(() => !stop && rootRef.current?.scrollIntoView({ block: "nearest", behavior }), ms);
      }
    };
    let saved: number | null = lastOpenP.current;
    if (saved === null) {
      try {
        const v = Number(sessionStorage.getItem(`ifonly:p:${ev.id}`));
        if (v > 0 && v < 1) saved = v;
      } catch {}
    }
    if (saved !== null) go(saved);
    else
      fetch(`/api/indexer/premium?event=${ev.id}&from=${ev.resolveTs - 1800}&to=${ev.resolveTs}`, { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : { points: [] }))
        .then((j: { points?: { pAmm: number }[] }) => {
          const pts = (j.points ?? []).filter((x) => x.pAmm > 0 && x.pAmm < 1);
          go(pts.length ? pts[pts.length - 1].pAmm : 0.5);
        })
        .catch(() => go(0.5));
    return () => {
      stop = true;
    };
  }, [resolved, ev.id, ev.resolveTs]);
  useEffect(() => {
    if (!resolved) wasOpen.current = true;
  }, [resolved]);

  if (!m) return null;
  const cond = worldConditions(ev);
  // the big prices are each world's traded price: where the market expects the asset at the resolution time
  const expectAt =
    ev.resolveTs - now > 20 * 3600
      ? new Date(ev.resolveTs * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric" })
      : new Date(ev.resolveTs * 1000).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: false });

  const panel = (w: World) => {
    const wv = m.worlds[w];
    const sel = world === w;
    const voided = resolved && winner !== w;
    const won = resolved && winner === w;
    const name = w === 0 ? "YES" : "NO";
    const prob = w === 0 ? p : 1 - p;
    const wShare = w === 0 ? share : 1 - share;
    // compact: the minor world below 30% of the strip shows its name, odds and price only
    const compact = !resolved && wShare < 0.3;
    // resolved: the winner takes the rest of the row (flex 1 1 0) next to the fixed void panel, so nothing is cropped
    const style: React.CSSProperties = resolved ? (won ? { flex: "1 1 0%" } : {}) : { flexBasis: `${wShare * 100}%` };
    const condText = cond ? (w === 0 ? cond.yes : cond.no).replace(/ at \d\d:\d\d UTC on .*$/, "") : null;
    const label = voided
      ? `${name} world. Void: this world did not happen.`
      : `${name} world. ${m.symbol} ${usd(wv.mark)} in this world.${resolved ? " This world happened." : ` Odds ${odds(prob)}.`}`;
    return (
      <div
        key={w}
        data-world={w}
        style={style}
        className={`group relative min-w-0 overflow-hidden transition-[flex-basis,opacity] duration-700 ease-[cubic-bezier(0.2,0.8,0.2,1)] max-md:!basis-full ${
          voided ? "shrink-0 max-md:hidden md:!basis-[132px]" : ""
        } ${compact ? "md:min-w-[84px]" : ""}`}
      >
        {/* each world's light, from its own edge */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 transition-opacity duration-300"
          style={{
            background: `radial-gradient(90% 160% at ${w === 0 ? "0%" : "100%"} 50%, color-mix(in srgb, var(--world) 24%, transparent), transparent 72%)`,
            opacity: voided ? 0 : sel || resolved ? 1 : 0.35,
          }}
        />
        <span
          aria-hidden="true"
          className={`absolute inset-x-0 top-0 h-[2px] bg-world transition-opacity duration-300 ${sel && !voided ? "opacity-100" : "opacity-0 group-hover:opacity-40"}`}
        />
        <button
          type="button"
          onClick={() => !voided && onWorld(w)}
          aria-pressed={sel}
          aria-disabled={voided}
          aria-label={label}
          className={`absolute inset-0 z-0 ${voided ? "cursor-default" : ""}`}
        />
        <div className={`pointer-events-none relative px-5 py-4 ${w === 1 && !voided ? "md:text-right" : ""} ${voided ? "opacity-60" : ""}`}>
          {voided ? (
            <div className="flex h-full flex-col gap-1">
              <span className="text-sm font-semibold text-ink-2">If {name}</span>
              <span className="text-xs text-ink-3">Void. This world did not happen.</span>
            </div>
          ) : compact ? (
            <div className="flex flex-col gap-1 max-md:hidden">
              <span className="truncate text-sm font-semibold text-world-ink">{name}</span>
              <span className="num text-sm text-ink">{odds(prob)}</span>
              <span className="num mt-2 truncate text-base text-ink">{usd(wv.mark)}</span>
              <span className="num truncate text-xs text-ink-3">{signedPct(wv.premium, 1)}</span>
            </div>
          ) : null}
          {!voided && (
            <div className={compact ? "md:hidden" : ""}>
              <div className={`flex items-baseline gap-3 ${w === 1 ? "md:flex-row-reverse" : ""}`}>
                <span className="text-sm font-semibold text-world-ink">{name} world</span>
                <span className="num text-sm text-ink">{won ? "Happened" : odds(prob)}</span>
                {condText && <span className="min-w-0 truncate text-xs text-ink-3 max-lg:hidden">{condText}</span>}
              </div>
              <div className={`mt-2 flex items-center gap-2 ${w === 1 ? "md:flex-row-reverse" : ""}`}>
                <ViewTransition name={`world-price-${w}`} share="morph" default="none">
                  <span className="display-num block text-[31px] text-ink md:text-[39px]">
                    <Num value={wv.mark} format={(v) => usd(v)} />
                  </span>
                </ViewTransition>
                {!resolved && model && (
                  <span className="pointer-events-auto relative z-10 text-sm">
                    <WhyPrice model={model} world={w} mIdx={marketIdx} />
                  </span>
                )}
              </div>
              <div className={`num mt-1 text-xs text-ink-2 ${w === 1 ? "md:text-right" : ""}`}>{resolved ? `${m.symbol} in this world` : `Expected ${m.symbol} at ${expectAt} if ${name}`}</div>
              <dl className={`num mt-3 flex gap-6 text-xs ${w === 1 ? "md:justify-end" : ""}`}>
                <div className="min-w-0">
                  <dt className="text-ink-3">vs spot</dt>
                  <dd className="mt-0.5 text-ink">{signedPct(wv.premium, 2)}</dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-ink-3">{resolved ? "Landed OI" : "Open interest"}</dt>
                  <dd className="mt-0.5 text-ink">{compactUsd((wv.oiLong + wv.oiShort) * wv.mark)}</dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-ink-3">Your {name}$</dt>
                  <dd className="mt-0.5 text-ink">{balances ? usd(balances[w], 2) : "—"}</dd>
                </div>
              </dl>
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div ref={rootRef} className="scroll-mb-[96px] lg:scroll-mb-6">
      <div className="mb-2 flex items-center justify-between text-xs text-ink-2">
        <Term tip="Each event splits the market into two worlds. Prices, positions and margin in one world never touch the other. Only the world that happens survives.">
          The two worlds
        </Term>
        <span className="max-md:hidden">
          {resolved ? `${winner === 0 ? "YES" : "NO"} happened. The other world is void` : phase === "closed" ? "Trading has closed" : "Pick a world to trade in it. Y and N switch"}
        </span>
      </div>
      <div className="relative flex overflow-hidden rounded-[12px] border border-line bg-surface/60 max-md:flex-col">
        {panel(0)}
        {/* the seam */}
        {!resolved && (
          <>
            <span aria-hidden="true" className="meniscus z-[1] max-md:hidden" />
            <span aria-hidden="true" className="meniscus-h z-[1] md:hidden" />
          </>
        )}
        {resolved && <span aria-hidden="true" className="w-px shrink-0 bg-line max-md:hidden" />}
        {panel(1)}
        {collapsing && pBefore !== null && (
          <div className="pointer-events-none absolute inset-0 z-20 animate-[hxFade_0.2s_ease-out_reverse_1.05s_forwards] motion-reduce:hidden">
            <Collapse
              p={pBefore}
              winner={winner}
              playKey={`strip:${ev.id}`}
              delayMs={150}
              rounded={0}
              vertical={vertical}
              className="h-full w-full"
              onDone={() => setTimeout(() => setCollapsing(false), 250)}
            />
          </div>
        )}
      </div>
      {!resolved && ev.kind !== "reality" && (
        <p className="mt-2.5 text-xs text-ink-3">
          {MODEL_QUOTE_LINE}
          {model ? " Tap the i next to a price to see its inputs." : ""}
        </p>
      )}
    </div>
  );
}
