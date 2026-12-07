"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { macroVerdict } from "@/lib/modelView";

/**
 * "Why this price": the house market makers' fair-value model for one event, from /api/indexer/model?event=ID
 * (shape in web/INDEXER-CONTRACT.md). Shows the published inputs and outputs, with their sources.
 * When the model is not served for an event, it renders nothing at all.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
type Model = Record<string, any>;

const cache = new Map<number, { at: number; p: Promise<Model | null> }>();

function load(eventId: number): Promise<Model | null> {
  const hit = cache.get(eventId);
  if (hit && Date.now() - hit.at < 60_000) return hit.p;
  const p = fetch(`/api/indexer/model?event=${eventId}`, { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : null))
    .then((j: any) => {
      const m = j && typeof j === "object" && "model" in j ? j.model : j;
      return m && typeof m === "object" && (m.inputs || m.outputs) ? (m as Model) : null;
    })
    .catch(() => null);
  cache.set(eventId, { at: Date.now(), p });
  return p;
}

export function useModel(eventId: number): Model | null {
  const [m, setM] = useState<Model | null>(null);
  useEffect(() => {
    if (eventId < 0) return;
    let stop = false;
    const run = () => load(eventId).then((x) => !stop && setM(x));
    run();
    const id = setInterval(run, 60_000);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, [eventId]);
  return m;
}

const pc = (v: unknown, dp = 0) => (typeof v === "number" && Number.isFinite(v) ? `${(v * 100).toFixed(dp)}%` : null);
const money = (v: unknown) =>
  typeof v === "number" && Number.isFinite(v) ? `$${v.toLocaleString("en-US", { maximumFractionDigits: v >= 1000 ? 0 : 2, minimumFractionDigits: v >= 1000 ? 0 : 2 })}` : null;
const signedMoney = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? `${v >= 0 ? "+" : "−"}${money(Math.abs(v))}` : null);
/** "1h" → "1-hour", "1m" → "1-minute"; the model doc says which bars its vol window uses. */
const barWords = (iv: unknown) => (iv === "1h" ? "1-hour" : iv === "1m" ? "1-minute" : iv === "5m" ? "5-minute" : typeof iv === "string" ? iv : "1-hour");
const mins = (s: unknown) => (typeof s === "number" && s > 0 ? (s >= 5400 ? `${Math.round(s / 3600)} h` : `${Math.round(s / 60)} min`) : null);

function Row({ k, v }: { k: string; v: ReactNode }) {
  if (v === null || v === undefined || v === "") return null;
  return (
    <div className="flex items-baseline justify-between gap-6 text-xs">
      <dt className="shrink-0 text-ink-2">{k}</dt>
      <dd className="num min-w-0 truncate text-right text-ink">{v}</dd>
    </div>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mt-3 first:mt-0">
      <div className="text-xs font-medium text-ink">{title}</div>
      <dl className="mt-1.5 flex flex-col gap-1">{children}</dl>
    </div>
  );
}

/** Plain rows from the documented model shape; unknown shapes fall back to scalar fields only. */
function Body({ m }: { m: Model }) {
  const i = m.inputs ?? {};
  const o = m.outputs ?? {};
  const live = m.live ?? {};
  const head = o.headline ?? {};
  const cond = i.condition;
  const vol = i.vol;
  const ref = i.reference;
  const hist = i.historical;
  const venues: any[] = Array.isArray(ref?.venues) ? ref.venues : [];
  const condAsset = cond?.asset as string | undefined;
  const verdict = macroVerdict(m, head.asset);
  return (
    <>
      <Group title="Inputs">
        {cond && <Row k="Condition" v={`${cond.asset} ${cond.cmp === ">=" || cond.cmp === "gte" ? "≥" : "<"} ${money(cond.threshold) ?? ""}`} />}
        {condAsset && i.spot && <Row k={`${condAsset} now (Pyth)`} v={money(i.spot[condAsset])} />}
        <Row k="Time left" v={mins(i.timeLeftS)} />
        {vol?.annualised && condAsset && <Row k={`${condAsset} realised vol`} v={pc(vol.annualised[condAsset], 0)} />}
        {vol?.window && <Row k="Vol window" v={vol.window} />}
        {ref && <Row k="Reference odds" v={pc(ref.pYes, 0)} />}
        {venues.slice(0, 3).map((x, n) => (
          <Row
            key={n}
            k={String(x.venue ?? "Venue")}
            v={
              x.page ? (
                <a href={x.page} target="_blank" rel="noreferrer" className="link">
                  {pc(x.pYes, 0) ?? "open"}
                </a>
              ) : (
                pc(x.pYes, 0)
              )
            }
          />
        ))}
        {hist?.window && <Row k="History window" v={String(hist.window)} />}
        {!cond && !ref && Object.entries(i).filter(([, v]) => typeof v !== "object").slice(0, 6).map(([k, v]) => <Row key={k} k={k} v={String(v)} />)}
      </Group>
      <Group title="Outputs">
        <Row k="Fair odds of YES" v={pc(o.pFair, 1)} />
        {head.asset && <Row k={`Impact on ${head.asset}`} v={`${signedMoney(head.impactUsd) ?? ""}${typeof head.impactPct === "number" ? ` (${head.impactPct >= 0 ? "+" : "−"}${Math.abs(head.impactPct).toFixed(2)}%)` : ""}`} />}
        <Row k="Pool odds now" v={pc(live.pAmm, 1)} />
        {typeof live.gapPts === "number" && <Row k="Pool minus fair" v={`${live.gapPts >= 0 ? "+" : "−"}${Math.abs(live.gapPts).toFixed(1)} pts`} />}
      </Group>
      {verdict && (
        <Group title="Event study">
          <p className="text-xs leading-[18px] text-ink-2">
            <span className="text-ink">{verdict.short}.</span> {verdict.long}
          </p>
        </Group>
      )}
      {vol?.source && (
        <p className="mt-3 text-xs leading-[18px] text-ink-3">
          Vol from{" "}
          <a href={vol.source.replace(/\{[^}]*\}/, "SOLUSDT")} target="_blank" rel="noreferrer" className="link">
            Binance {barWords(vol.interval)} bars
          </a>
          {vol.blended ? `, ${String(vol.blended).replace(/ \(see components\)$/, "")}` : ""}.
        </p>
      )}
    </>
  );
}

/** A small text button that opens the model panel. Nothing renders until the model is known to exist. */
export function WhyPrice({ eventId, className = "" }: { eventId: number; className?: string }) {
  const m = useModel(eventId);
  const [open, setOpen] = useState(false);
  const id = useId();
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", off);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", off);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  if (!m) return null;
  return (
    <span ref={ref} className={`relative inline-flex ${className}`}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setOpen((o) => !o);
        }}
        className="text-xs text-ink-2 underline decoration-dotted decoration-[color:var(--line-2)] underline-offset-[3px] hover:text-ink"
      >
        Why this price
      </button>
      {open && (
        <span
          id={id}
          role="dialog"
          aria-label="How the house market makers price this event"
          className="absolute right-0 bottom-full z-50 mb-2 block w-[320px] max-w-[86vw] rounded-[10px] border border-line bg-surface p-4 text-left shadow-[var(--popover-shadow)]"
        >
          <span className="block text-sm font-medium text-ink">How this is priced</span>
          <span className="mt-1 block text-xs leading-[18px] text-ink-2">
            House market makers quote toward this published model{typeof m.model === "string" ? `: ${m.model}` : ""}.
          </span>
          <span className="mt-3 block border-t border-line pt-3">
            <Body m={m} />
          </span>
        </span>
      )}
    </span>
  );
}
