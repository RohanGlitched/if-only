"use client";

import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { Snapshot, DataMode } from "@/lib/data/source";
import { mockSnapshot } from "@/lib/data/mock";
import { deriveEvent, type EventView } from "@/lib/data/derive";

interface DataCtx {
  mode: DataMode;
  snapshot: Snapshot | null;
  error: string | null;
  /** wall clock, unix seconds, ticks every second */
  now: number;
  views: EventView[];
  refresh: () => void;
}

const Ctx = createContext<DataCtx | null>(null);

const POLL_MS = 2500;

export function DataProvider({ mode, children }: { mode: DataMode; children: React.ReactNode }) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(0);
  const [nonce, setNonce] = useState(0);
  const failures = useRef(0);

  useEffect(() => {
    const tick = () => setNow(Math.floor(Date.now() / 1000));
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (mode !== "mock") return;
    setSnapshot(mockSnapshot(Math.floor(Date.now() / 1000)));
    const id = setInterval(() => setSnapshot(mockSnapshot(Math.floor(Date.now() / 1000))), 1000);
    return () => clearInterval(id);
  }, [mode, nonce]);

  useEffect(() => {
    if (mode !== "chain") return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      try {
        const res = await fetch("/api/snapshot", { cache: "no-store" });
        if (!res.ok) throw new Error(`The data service answered ${res.status}`);
        const s = (await res.json()) as Snapshot;
        if (!stop) {
          setSnapshot(s);
          setError(null);
          failures.current = 0;
        }
      } catch (e) {
        failures.current++;
        if (!stop && failures.current >= 2) setError(e instanceof Error ? e.message : "Could not reach the network");
      }
      if (!stop) timer = setTimeout(load, document.hidden ? POLL_MS * 4 : POLL_MS);
    };
    load();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [mode, nonce]);

  const views = useMemo(
    () => (snapshot ? snapshot.events.map((e) => deriveEvent(e, snapshot.oracles, snapshot.now)) : []),
    [snapshot],
  );

  const value = useMemo<DataCtx>(
    () => ({ mode, snapshot, error, now: now || snapshot?.now || 0, views, refresh: () => setNonce((n) => n + 1) }),
    [mode, snapshot, error, now, views],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useData(): DataCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error("useData must be used inside DataProvider");
  return c;
}

export function useEventView(id: number): EventView | null {
  const { views } = useData();
  return views.find((v) => v.event.id === id) ?? null;
}
