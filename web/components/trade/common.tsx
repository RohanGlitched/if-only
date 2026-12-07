"use client";

/** Small pieces shared by the terminal: times, trading phase, perp-implied odds, the fair-value model and resolution facts. */
import { useEffect, useState } from "react";
import type { EventView } from "@/lib/data/derive";
import type { EventAccount } from "@/lib/data/types";
import { Term } from "@/components/ui/primitives";
import { useData } from "@/components/data/DataProvider";
import { httpIndexer } from "@/lib/data/indexer";

const ZONE = (() => {
  try {
    return new Intl.DateTimeFormat(undefined, { timeZoneName: "short" }).formatToParts(new Date()).find((p) => p.type === "timeZoneName")?.value ?? "";
  } catch {
    return "";
  }
})();

/** The viewer's zone, e.g. "GMT+5:30", or "local time" when the browser does not say. */
export function localZone(): string {
  return ZONE || "local time";
}

export function localTime(ts: number, withDate = true): string {
  const d = new Date(ts * 1000);
  const time = d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: false });
  if (!withDate) return `${time}${ZONE ? ` ${ZONE}` : ""}`;
  const date = d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  return `${date}, ${time}${ZONE ? ` ${ZONE}` : ""}`;
}

export function utcTimeFull(ts: number): string {
  const d = new Date(ts * 1000);
  return `${d.toISOString().slice(11, 19)} UTC, ${d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })}`;
}

/** A time in the viewer's local zone, with the exact UTC time on hover or tap. */
export function When({ ts, withDate = true, className = "" }: { ts: number; withDate?: boolean; className?: string }) {
  return (
    <Term tip={utcTimeFull(ts)} className={className}>
      <time dateTime={new Date(ts * 1000).toISOString()} className="num">
        {localTime(ts, withDate)}
      </time>
    </Term>
  );
}

/** "05:30 GMT+5:30 on Dec 14": a local time for prose, with the date. */
export function localAt(ts: number): string {
  const d = new Date(ts * 1000);
  const time = d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: false });
  const date = d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  return `${time}${ZONE ? ` ${ZONE}` : ""} on ${date}`;
}

const UTC_AT = /\s(at|by) (\d{1,2}):(\d{2}) UTC(?: on [^?.]+)?/;

/**
 * An event question with its UTC resolution time shown in the viewer's zone (exact UTC on hover), so a screen
 * never mixes UTC and local times. The rest of the wording is the event's own. Only rewrites a time that matches
 * the event's resolution time.
 */
export function QuestionText({ question, resolveTs }: { question: string; resolveTs: number }) {
  const m = question.match(UTC_AT);
  if (!m || m.index === undefined) return <>{question}</>;
  const d = new Date(resolveTs * 1000);
  if (d.getUTCHours() !== Number(m[2]) || d.getUTCMinutes() !== Number(m[3])) return <>{question}</>;
  return (
    <>
      {question.slice(0, m.index)} {m[1]}{" "}
      <Term tip={utcTimeFull(resolveTs)} className="decoration-transparent">
        <time dateTime={d.toISOString()}>{localAt(resolveTs)}</time>
      </Term>
      {question.slice(m.index + m[0].length)}
    </>
  );
}

/** The same question as plain text, for places that cannot hold a tooltip. */
export function questionText(question: string, resolveTs: number): string {
  const m = question.match(UTC_AT);
  if (!m || m.index === undefined) return question;
  const d = new Date(resolveTs * 1000);
  if (d.getUTCHours() !== Number(m[2]) || d.getUTCMinutes() !== Number(m[3])) return question;
  return `${question.slice(0, m.index)} ${m[1]} ${localAt(resolveTs)}${question.slice(m.index + m[0].length)}`;
}

export {
  phaseOf,
  swapCutoff,
  perpOdds,
  trustedPerpOdds,
  oddsReading,
  impactReading,
  PERP_MIN_SKEW_USD,
  PERP_MIN_SPREAD,
  PERP_MAX_GAP,
} from "@/lib/data/trading";
export type { Phase, OddsReading, ImpactReading, ModelDoc } from "@/lib/data/trading";
import { oddsReading, type ModelDoc, type OddsReading } from "@/lib/data/trading";

const modelCache = new Map<number, { at: number; doc: ModelDoc | null }>();

export function useModel(eventId: number | null): ModelDoc | null {
  const { mode } = useData();
  const [doc, setDoc] = useState<ModelDoc | null>(() => (eventId !== null ? modelCache.get(eventId)?.doc ?? null : null));
  useEffect(() => {
    if (eventId === null || eventId === 0 || mode === "mock") return;
    let stop = false;
    const load = () => {
      const hit = modelCache.get(eventId);
      if (hit && Date.now() - hit.at < 25_000) {
        setDoc(hit.doc);
        return;
      }
      fetch(`/api/indexer/model?event=${eventId}`, { cache: "no-store" })
        .then((r) => (r.ok ? (r.json() as Promise<{ model?: ModelDoc | null }>) : { model: null }))
        .then((j) => {
          const d = j.model && typeof j.model === "object" && j.model.outputs ? j.model : null;
          modelCache.set(eventId, { at: Date.now(), doc: d });
          if (!stop) setDoc(d);
        })
        .catch(() => !stop && setDoc(null));
    };
    load();
    const id = setInterval(load, 30_000);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, [eventId, mode]);
  return eventId !== null && doc?.eventId === eventId ? doc : null;
}

export interface Resolution {
  price: number | null;
  t: number;
  sig: string;
}

/** The resolution transaction of a resolved event, from the indexer's activity. */
export function useResolution(ev: EventAccount): Resolution | null {
  const { mode } = useData();
  const [res, setRes] = useState<Resolution | null>(null);
  const resolved = ev.status !== "open" && ev.kind !== "reality";
  const oracle = ev.kind === "oracle";
  useEffect(() => {
    if (!resolved || mode === "mock") return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const started = Date.now();
    // A live viewer sees the flip before the indexer has the resolve row: poll until the transaction (and, for oracle
    // events, its price) is there, every 3 s for the first minute, then every 10 s, for up to 10 minutes.
    const load = () => {
      httpIndexer
        .activity({ eventId: ev.id, limit: 200 })
        .then((rows) => {
          if (stop) return;
          const r = rows.find((x) => x.kind === "resolve");
          if (r) setRes({ price: r.price, t: r.t, sig: r.sig });
          const done = !!r?.sig && (!oracle || (r.price ?? 0) > 0);
          if (!done) schedule();
        })
        .catch(() => !stop && schedule());
    };
    const schedule = () => {
      const age = Date.now() - started;
      if (age > 600_000) return;
      timer = setTimeout(load, age < 60_000 ? 3000 : 10_000);
    };
    load();
    return () => {
      stop = true;
      if (timer) clearTimeout(timer);
    };
  }, [ev.id, resolved, mode, oracle]);
  return resolved ? res : null;
}

/** The odds to show on buttons and chips: the pool while it trades, the model once swaps have stopped. */
export function useLeadOdds(view: EventView | null): OddsReading | null {
  const { now, snapshot } = useData();
  const model = useModel(view && view.event.kind !== "reality" && view.event.status === "open" ? view.event.id : null);
  return view ? oddsReading(view, model, now, snapshot?.config.swapCutoffMin) : null;
}
