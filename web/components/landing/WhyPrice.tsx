"use client";

import { useEffect, useId, useRef, useState } from "react";

/**
 * "Why this price": the house market makers' model for one event, from /api/indexer/model?event=ID.
 * Shows the published inputs and outputs. When the model is not served, it renders nothing at all.
 */
type Val = number | string | boolean | null;
interface Model {
  model?: string;
  name?: string;
  note?: string;
  updated_at?: number;
  t?: number;
  inputs?: Record<string, Val>;
  outputs?: Record<string, Val>;
}

const cache = new Map<number, Promise<Model | null>>();

function load(eventId: number): Promise<Model | null> {
  let p = cache.get(eventId);
  if (!p) {
    p = fetch(`/api/indexer/model?event=${eventId}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: unknown) => {
        if (!j || typeof j !== "object") return null;
        const m = ((j as { model?: unknown }).model && typeof (j as { model?: unknown }).model === "object" ? (j as { model: Model }).model : j) as Model;
        const ok = (o: unknown) => o && typeof o === "object" && Object.keys(o as object).length > 0;
        return ok(m.inputs) || ok(m.outputs) ? m : null;
      })
      .catch(() => null);
    cache.set(eventId, p);
    setTimeout(() => cache.delete(eventId), 60_000);
  }
  return p;
}

export function useModel(eventId: number): Model | null {
  const [m, setM] = useState<Model | null>(null);
  useEffect(() => {
    let stop = false;
    load(eventId).then((x) => !stop && setM(x));
    return () => {
      stop = true;
    };
  }, [eventId]);
  return m;
}

const human = (k: string) => {
  const s = k.replace(/_/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
};
const fmt = (v: Val) => {
  if (v === null) return "—";
  if (typeof v === "number") return Math.abs(v) >= 1000 ? v.toLocaleString("en-US", { maximumFractionDigits: 0 }) : String(Number(v.toPrecision(4)));
  if (typeof v === "boolean") return v ? "Yes" : "No";
  return v;
};

function Rows({ title, o }: { title: string; o?: Record<string, Val> }) {
  if (!o || !Object.keys(o).length) return null;
  return (
    <div className="mt-3 first:mt-0">
      <div className="text-xs font-medium text-ink">{title}</div>
      <dl className="mt-1.5 flex flex-col gap-1">
        {Object.entries(o).map(([k, v]) => (
          <div key={k} className="flex items-baseline justify-between gap-6 text-xs">
            <dt className="text-ink-2">{human(k)}</dt>
            <dd className="num text-ink">{fmt(v)}</dd>
          </div>
        ))}
      </dl>
    </div>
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
          onClick={(e) => e.preventDefault()}
          className="absolute right-0 bottom-full z-50 mb-2 block w-[300px] max-w-[86vw] rounded-[10px] border border-line bg-surface p-4 text-left shadow-[var(--popover-shadow)]"
        >
          <span className="block text-sm font-medium text-ink">{m.name ?? m.model ?? "House market maker model"}</span>
          <span className="mt-1 block text-xs leading-[18px] text-ink-2">
            {m.note ?? "House market makers quote this event from a published model. These are its inputs and what it outputs right now."}
          </span>
          <span className="mt-3 block border-t border-line pt-3">
            <Rows title="Inputs" o={m.inputs} />
            <Rows title="Outputs" o={m.outputs} />
          </span>
        </span>
      )}
    </span>
  );
}
