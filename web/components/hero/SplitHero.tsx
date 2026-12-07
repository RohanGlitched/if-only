"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore, ViewTransition } from "react";
import Link from "next/link";
import { useData } from "@/components/data/DataProvider";
import { deriveEvent } from "@/lib/data/derive";
import type { Snapshot } from "@/lib/data/source";
import { odds, signedPct, usd } from "@/lib/format";
import type { SpotPoint } from "@/components/fork/types";
import { Meniscus } from "./Meniscus";
import { slowmo } from "./slowmo";
import { useWorldSignals } from "./useWorldSignals";
import { heroCandidates, heroWorlds, seamOf, tabLabel, type HeroWorlds } from "./heroData";
import { HeroChart } from "./HeroChart";
import { useModel } from "@/components/trade/common";
import { asModel, conditionExpectations } from "@/lib/modelView";
import { heroHeadline, HERO_FALLBACK } from "@/lib/copy";
import { tradableMarketIdx } from "@/lib/data/trading";

export interface HeroInitial {
  snapshot: Snapshot | null;
  history: SpotPoint[];
  pickId: number | null;
}

const MQ_DESK = "(min-width: 768px)";
/** Phones stack the worlds, so each needs room for its whole block: the split there stays within 46–54% (CSS matches). */
const phoneSeam = (x: number) => Math.min(0.54, Math.max(0.46, x));
const MQ_RM = "(prefers-reduced-motion: reduce)";
function useMedia(q: string, server: boolean): boolean {
  return useSyncExternalStore(
    (cb) => {
      const m = window.matchMedia(q);
      m.addEventListener("change", cb);
      return () => m.removeEventListener("change", cb);
    },
    () => window.matchMedia(q).matches,
    () => server,
  );
}

/** The first view's entrance ends here (ms from navigation start): until then the hero shows the server's snapshot. */
const SETTLE_MS = 2200;
/** The price digits fade in from this point (globals.css .hx-num); a count-up only runs if it can start before. */
const COUNT_BEFORE_MS = 420;

/** False until the entrance is over, so live data never re-lays the hero out mid-entrance. */
function useSettled(): boolean {
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    const id = window.setTimeout(() => setSettled(true), Math.max(0, SETTLE_MS * slowmo() - performance.now()));
    return () => window.clearTimeout(id);
  }, []);
  return settled;
}

/**
 * The digits of one world's price. The server renders the final value, so a page that never hydrates (or hydrates
 * late) shows it settled. If the page hydrates before the digits fade in, they count up once from spot. After that,
 * a tab switch counts from spot again (450 ms) and a live price change tweens the digits from where they are (600 ms).
 */
function usePriceDigits(to: number, spot: number, key: string): number {
  const [v, setV] = useState<number | null>(null);
  const shownRef = useRef(to);
  const prev = useRef<{ key: string; to: number } | null>(null);
  useEffect(() => {
    const reduced = window.matchMedia(MQ_RM).matches;
    const last = prev.current;
    prev.current = { key, to };
    let from: number;
    let dur: number;
    if (!last) {
      if (performance.now() > COUNT_BEFORE_MS * slowmo()) return;
      from = spot;
      dur = 760;
    } else if (last.key !== key) {
      from = spot;
      dur = 450;
    } else {
      from = shownRef.current;
      dur = 600;
    }
    if (reduced || !(Math.abs(to - from) > 0)) {
      shownRef.current = to;
      return;
    }
    const start = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const k = Math.max(0, Math.min(1, (now - start) / (dur * (last ? 1 : slowmo()))));
      const e = 1 - Math.pow(1 - k, 3);
      const x = from + (to - from) * e;
      shownRef.current = k >= 1 ? to : x;
      setV(k >= 1 ? null : x);
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      setV(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, to]);
  return v ?? to;
}

export function SplitHero({ initial }: { initial: HeroInitial }) {
  const { views: liveViews, snapshot: liveSnap, now: liveNow } = useData();
  const initialViews = useMemo(
    () => (initial.snapshot ? initial.snapshot.events.map((e) => deriveEvent(e, initial.snapshot!.oracles, initial.snapshot!.now)) : []),
    [initial.snapshot],
  );
  // the first view is the server's snapshot until the entrance is over; live data then only tweens the digits
  const settled = useSettled();
  const useLive = liveViews.length > 0 && (settled || !initialViews.length);
  const views = useLive ? liveViews : initialViews;
  const now = useLive && liveSnap ? liveNow : (initial.snapshot?.now ?? liveNow);
  const flagship = (useLive ? liveSnap : initial.snapshot)?.flagship ?? [];

  // candidates are picked once per page view, so the tabs never reorder under the pointer
  const candIds = useRef<number[] | null>(null);
  if (!candIds.current && views.length) {
    const c = heroCandidates(views, now, flagship).slice(0, 4).map((v) => v.event.id);
    if (initial.pickId != null && !c.includes(initial.pickId)) c.unshift(initial.pickId);
    candIds.current = c.slice(0, 4);
  }
  const cands = (candIds.current ?? []).map((id) => views.find((v) => v.event.id === id)).filter((v): v is NonNullable<typeof v> => !!v && v.event.status === "open");
  const [selected, setSelected] = useState<number | null>(initial.pickId ?? candIds.current?.[0] ?? null);
  const view = cands.find((v) => v.event.id === selected) ?? cands[0] ?? null;
  const worlds = view ? heroWorlds(view, now) : null;

  const desktop = useMedia(MQ_DESK, true);
  const [hover, setHover] = useState<-1 | 0 | 1>(0);
  const [fallback, setFallback] = useState(false);
  const hostRef = useRef<HTMLDivElement>(null);
  const signals = useWorldSignals(view?.event.id ?? null);
  const model = useModel(view?.event.id ?? null);
  const expect = conditionExpectations(asModel(model));

  const p = worlds?.p ?? 0.5;
  const rest = seamOf(p);
  const seamTarget = hover === -1 ? Math.max(rest, 0.62) : hover === 1 ? Math.min(rest, 0.38) : rest;

  // CSS fallback: the same spring is not available, so the seam glides with a CSS transition instead
  useEffect(() => {
    if (fallback && hostRef.current) hostRef.current.style.setProperty("--seam", seamTarget.toFixed(4));
  }, [fallback, seamTarget]);

  if (!worlds) return <HeroEmpty />;
  const lead = view ? heroHeadline(view.event, view.markets[worlds.marketIdx] ?? null, now).lead : null;
  const example = lead && lead !== HERO_FALLBACK.lead ? `For example: ${lead.replace(/^Bet (\w+) rises only if /, "long $1 only if ")}` : null;
  const href = (w: 0 | 1) => `/trade/${worlds.eventId}?w=${w}&m=${view ? tradableMarketIdx(view, liveSnap ?? initial.snapshot, worlds.marketIdx) : worlds.marketIdx}`;

  return (
    <section aria-labelledby="hero-title" className="relative isolate">
      <div
        ref={hostRef}
        data-fallback={fallback ? "1" : undefined}
        style={{ ["--seam" as string]: rest.toFixed(4), ["--p" as string]: p.toFixed(4) }}
        className="hero-host relative flex flex-col overflow-hidden md:h-[clamp(640px,calc(100svh-56px-76px),880px)]"
      >
        {/* Desktop: the light field covers the whole hero; mobile: only the stacked worlds */}
        <div className="absolute inset-0 max-md:hidden">
          <FallbackLight vertical />
          {desktop && !fallback && (
            <Meniscus
              p={p}
              seam={seamTarget}
              hover={hover}
              vertical
              drift={signals.drift}
              vol={signals.vol}
              impacts={signals.impacts}
              hostRef={hostRef}
              onFallback={() => setFallback(true)}
              rim={[0.34, 0.7]}
            />
          )}
        </div>

        {/* Reality: the one line above both worlds. Above the world panels (z-20), so the event tabs take real clicks. */}
        <header className="pointer-events-none relative z-20 px-5 pt-7 text-center md:px-10 md:pt-9">
          <h1 id="hero-title" className="display mx-auto text-[31px] text-ink md:text-[39px]">
            Trade the world you believe in.
          </h1>
          <p className="mx-auto mt-2 max-w-[52ch] text-base text-pretty text-ink-2 md:text-lg">
            Leveraged trades (perps) that only count if an event happens. If it doesn&apos;t, your dollar comes back.{" "}
            <a href="#how" className="pointer-events-auto whitespace-nowrap text-ink underline decoration-[color:var(--line-2)] underline-offset-4 transition-colors hover:decoration-[color:var(--ink-2)]">
              How it works
            </a>
          </p>
          {example && (
            <p className="num mx-auto mt-2 max-w-[90ch] text-sm text-balance text-ink-2">
              <span className="text-ink max-md:hidden">{example} </span>Both worlds trade now. Close any time.
            </p>
          )}
          {cands.length > 1 && (
            <div role="tablist" aria-label="Featured event" className="pointer-events-auto mx-auto mt-4 flex w-fit max-w-full justify-center gap-1 overflow-x-auto [scrollbar-width:none] max-md:-mx-5 max-md:w-auto max-md:justify-start max-md:px-5">
              {cands.map((v) => {
                const on = v.event.id === worlds.eventId;
                return (
                  <button
                    key={v.event.id}
                    role="tab"
                    type="button"
                    aria-selected={on}
                    onClick={() => setSelected(v.event.id)}
                    className={`num h-8 shrink-0 cursor-pointer rounded-full px-3.5 text-xs whitespace-nowrap transition-colors md:text-sm ${on ? "bg-[color:color-mix(in_srgb,var(--ink)_10%,transparent)] text-ink shadow-[inset_0_0_0_1px_var(--line-2)]" : "text-ink-2 hover:text-ink"}`}
                  >
                    {tabLabel(v)}
                  </button>
                );
              })}
            </div>
          )}
        </header>

        {/* The two worlds */}
        <div className="relative max-md:mt-5 max-md:h-[min(57svh,500px)] md:absolute md:inset-0" onPointerLeave={() => setHover(0)}>
          <div className="absolute inset-0 md:hidden [mask-image:linear-gradient(transparent,black_5%,black_95%,transparent)]">
            <FallbackLight vertical={false} />
            {!desktop && !fallback && (
              <Meniscus
                p={p}
                seam={phoneSeam(seamTarget)}
                hover={hover}
                vertical={false}
                drift={signals.drift}
                vol={signals.vol}
                impacts={signals.impacts}
                hostRef={hostRef}
                onFallback={() => setFallback(true)}
              />
            )}
          </div>
          <World side={0} w={worlds} hover={hover} setHover={setHover} href={href(0)} spot={worlds.m.spot} expect={expect} />
          <World side={1} w={worlds} hover={hover} setHover={setHover} href={href(1)} spot={worlds.m.spot} expect={expect} />
        </div>

        {/* The fork: Reality's history, splitting at now into the two worlds (a compact band on phones) */}
        <div className="pointer-events-none relative z-10 mt-auto md:absolute md:inset-x-0 md:bottom-0 md:h-[27%]">
          <div className="h-[104px] md:h-full">
            <HeroChart key={`${worlds.eventId}:${worlds.marketIdx}`} worlds={worlds} initialHistory={worlds.eventId === initial.pickId ? initial.history : []} />
          </div>
        </div>
      </div>
    </section>
  );
}

function World({
  side,
  w,
  hover,
  setHover,
  href,
  spot,
  expect,
}: {
  expect: ReturnType<typeof conditionExpectations>;
  side: 0 | 1;
  w: HeroWorlds;
  hover: -1 | 0 | 1;
  setHover: (h: -1 | 0 | 1) => void;
  href: string;
  spot: number;
}) {
  const yes = side === 0;
  const prob = yes ? w.p : 1 - w.p;
  const price = yes ? w.m.cYes : w.m.cNo;
  const shown = usePriceDigits(price, spot, `${w.eventId}:${w.marketIdx}:${side}`);
  const me = yes ? -1 : 1;
  const active = hover === me;
  const dimmed = hover !== 0 && !active;
  const vsSpot = spot > 0 ? price / spot - 1 : 0;
  const other = w.other;
  const otherPrice = other ? (yes ? other.cYes : other.cNo) : null;
  const wdth = Math.round(75 + 50 * prob);
  const name = yes ? "YES" : "NO";

  return (
    <div
      onPointerEnter={(e) => e.pointerType === "mouse" && setHover(me)}
      onClick={(e) => {
        // a tap on touch first opens the world; the CTA inside it navigates
        if ((e.target as HTMLElement).closest("a")) return;
        setHover(active ? 0 : me);
      }}
      className={`absolute z-10 flex flex-col [container-type:inline-size] max-md:inset-x-0 ${
        yes
          ? "max-md:top-0 max-md:h-[calc(clamp(0.46,var(--seam),0.54)*100%)] md:inset-y-0 md:left-0 md:w-[calc(var(--seam)*100%)] md:items-start md:pr-8 md:pl-[max(40px,4vw)]"
          : "max-md:bottom-0 max-md:h-[calc((1-clamp(0.46,var(--seam),0.54))*100%)] md:inset-y-0 md:right-0 md:w-[calc((1-var(--seam))*100%)] md:items-end md:pr-[max(40px,4vw)] md:pl-8 md:text-right"
      } justify-center px-5 md:justify-start md:pt-[clamp(218px,29%,262px)] md:pb-[27%] [.hero-host[data-fallback]_&]:transition-[width,height] [.hero-host[data-fallback]_&]:duration-500`}
    >
      <div className={`flex min-w-0 flex-col transition-opacity duration-300 ${yes ? "md:items-start" : "md:items-end"} ${dimmed ? "opacity-55" : "opacity-100"}`}>
        <div className={`flex items-baseline gap-3 ${yes ? "" : "md:flex-row-reverse"}`}>
          <span
            className={`inline-block text-sm font-semibold transition-[font-variation-settings] duration-500 ease-out md:text-base ${yes ? "text-yes-ink" : "text-no-ink"}`}
            style={{ fontVariationSettings: `"wdth" ${wdth}` }}
          >
            {name} world
          </span>
          <span className="num text-sm text-ink md:text-base">{odds(prob)} chance</span>
        </div>
        <p className="mt-1.5 max-w-[34ch] text-sm text-pretty text-ink-2 md:text-base">
          {yes ? w.yesLine : w.noLine}
        </p>
        <ViewTransition name={`world-price-${side}`} share="morph" default="none">
          <div className="mt-2 md:mt-5">
            <div className="text-xs text-ink-2 md:text-sm">{w.m.symbol} in this world</div>
            <div
              className="hx-num display-num mt-1 text-ink text-[clamp(34px,10vw,52px)] md:text-[clamp(52px,16.5cqw,120px)]"
              aria-label={`${w.m.symbol} ${usd(price)} if ${name}`}
            >
              {usd(shown, price >= 10_000 ? 0 : 2)}
            </div>
          </div>
        </ViewTransition>
        <div className={`num mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-xs text-ink-2 md:mt-3 md:text-sm ${yes ? "" : "md:justify-end"}`}>
          <span>
            <span className="text-ink">{signedPct(vsSpot, 1)}</span> vs {usd(spot)} today
          </span>
          {/* one secondary line per event, chosen from what the server already knows, so it never swaps after paint:
              the event's other market when there is one, otherwise the condition asset's model average once it loads */}
          {other && otherPrice != null ? (
            <span className="max-sm:hidden">
              {other.symbol} <span className="text-ink">{usd(otherPrice, otherPrice >= 10_000 ? 0 : 2)}</span> here
            </span>
          ) : expect && expect.asset !== w.m.symbol ? (
            <span className="hx-late max-sm:hidden">
              {expect.asset} averages about <span className="text-ink">{usd(yes ? expect.yes : expect.no, (yes ? expect.yes : expect.no) >= 10_000 ? 0 : 2)}</span> here
            </span>
          ) : null}
        </div>
        <div className={`mt-3 h-11 md:mt-5 ${yes ? "" : "md:self-end"}`}>
          <Link
            href={href}
            onFocus={() => setHover(me)}
            onBlur={() => setHover(0)}
            tabIndex={0}
            data-world={side}
            className={`inline-flex h-11 items-center rounded-full px-5 text-sm font-semibold transition-[background-color,color,box-shadow,transform] duration-300 ease-[var(--ease-spring)] ${
              active
                ? "scale-[1.03] bg-world text-[color:var(--on-world)] shadow-[0_8px_30px_-8px_var(--world)]"
                : "bg-[color:color-mix(in_srgb,var(--bg)_40%,transparent)] text-world-ink shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--world)_55%,transparent)] backdrop-blur-sm hover:shadow-[inset_0_0_0_1px_var(--world)]"
            }`}
          >
            Trade the {name} world
          </Link>
        </div>
      </div>
    </div>
  );
}

/** The CSS light: two radial lights from each world's edge plus a 2 px seam. Under the canvas, and the no-WebGL fallback. */
function FallbackLight({ vertical }: { vertical: boolean }) {
  return (
    <div aria-hidden="true" className="absolute inset-0 overflow-hidden">
      <div
        className="hx-light absolute inset-0"
        style={{
          // close to the WebGL light at rest: a bright pool on each world's outer edge, sized by its odds, plus a soft wash
          background: vertical
            ? `radial-gradient(calc((0.2 + 0.6 * var(--p)) * 100%) 85% at 0% 45%, color-mix(in srgb, var(--yes) var(--hx-g), transparent), transparent 70%), radial-gradient(calc((0.8 - 0.6 * var(--p)) * 100%) 85% at 100% 45%, color-mix(in srgb, var(--no) var(--hx-g), transparent), transparent 70%), radial-gradient(calc((0.25 + 0.75 * var(--p)) * 70%) 60% at 0% 42%, var(--yes-glow), transparent 75%), radial-gradient(calc((1 - 0.75 * var(--p)) * 70%) 60% at 100% 42%, var(--no-glow), transparent 75%)`
            : `radial-gradient(110% calc((0.2 + 0.6 * var(--p)) * 110%) at 50% 0%, color-mix(in srgb, var(--yes) var(--hx-g), transparent), transparent 70%), radial-gradient(110% calc((0.8 - 0.6 * var(--p)) * 110%) at 50% 100%, color-mix(in srgb, var(--no) var(--hx-g), transparent), transparent 70%), radial-gradient(90% calc((0.25 + 0.75 * var(--p)) * 80%) at 50% 0%, var(--yes-glow), transparent 75%), radial-gradient(90% calc((1 - 0.75 * var(--p)) * 80%) at 50% 100%, var(--no-glow), transparent 75%)`,
        }}
      />
      {vertical ? (
        <span
          className="hx-seam absolute top-[34%] bottom-[30%] w-[2px] -translate-x-1/2 bg-[color:color-mix(in_srgb,var(--ink)_70%,transparent)] shadow-[0_0_18px_2px_color-mix(in_srgb,var(--ink)_30%,transparent)] transition-[left] duration-500"
          style={{ left: "calc(var(--seam) * 100%)" }}
        />
      ) : (
        <span
          className="hx-seam-h absolute inset-x-0 h-[2px] -translate-y-1/2 bg-[color:color-mix(in_srgb,var(--ink)_70%,transparent)] shadow-[0_0_18px_2px_color-mix(in_srgb,var(--ink)_30%,transparent)] transition-[top] duration-500"
          style={{ top: "calc(clamp(0.46, var(--seam), 0.54) * 100%)" }}
        />
      )}
    </div>
  );
}

function HeroEmpty() {
  return (
    <section className="relative flex min-h-[60svh] flex-col items-center justify-center px-5 text-center">
      <h1 className="display text-[31px] text-ink md:text-[39px]">Trade the world you believe in.</h1>
      <p className="mt-2 text-lg text-ink-2">Perps that only exist if it happens.</p>
      <Link href="/events" className="mt-8 inline-flex h-11 items-center rounded-full bg-ink px-5 text-sm font-semibold text-bg">
        See the open events
      </Link>
    </section>
  );
}
