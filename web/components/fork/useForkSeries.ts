"use client";

import { useEffect, useMemo, useState } from "react";
import { useData } from "@/components/data/DataProvider";
import { mockPremiumSeries, mockSpot } from "@/lib/data/mock";
import { httpIndexer, type PremiumPoint } from "@/lib/data/indexer";
import { ASSETS, type AssetId } from "@/lib/data/types";
import type { BranchPoint, SpotPoint } from "./types";

export interface ForkSeries {
  history: SpotPoint[];
  branches: BranchPoint[];
  loading: boolean;
}

/** History for the Fork chart: spot (Binance klines, proxied) plus branch marks (indexer), or the preview simulator. */
export function useForkSeries(eventId: number, assetId: AssetId, windowSec = 6 * 3600, until?: number): ForkSeries {
  const { mode, snapshot } = useData();
  const [chain, setChain] = useState<{ history: SpotPoint[]; branches: BranchPoint[] } | null>(null);
  const minute = snapshot ? Math.floor(snapshot.now / 60) : 0;

  const mock = useMemo(() => {
    if (mode !== "mock" || !snapshot) return null;
    const now = until ?? snapshot.now;
    const step = Math.max(30, Math.round(windowSec / 360));
    const from = now - windowSec;
    const pts: PremiumPoint[] = eventId === 0 ? [] : mockPremiumSeries(eventId, from, now, step);
    const history: SpotPoint[] = [];
    for (let t = Math.floor(from / step) * step; t < now; t += step) history.push({ t, p: mockSpot(assetId, t) });
    history.push({ t: now, p: mockSpot(assetId, now) });
    return { history, branches: pts.map((p) => ({ t: p.t, cYes: p.cYes, cNo: p.cNo })) };
    // recompute each snapshot tick so the line breathes
  }, [mode, snapshot, eventId, assetId, windowSec, until]);

  useEffect(() => {
    if (mode !== "chain") return;
    let stop = false;
    const now = until ?? Math.floor(Date.now() / 1000);
    const interval = windowSec <= 6 * 3600 ? "1m" : windowSec <= 48 * 3600 ? "5m" : "1h";
    const step = interval === "1m" ? 60 : interval === "5m" ? 300 : 3600;
    const limit = Math.min(1000, Math.ceil(windowSec / step));
    Promise.all([
      fetch(`/api/klines?symbol=${ASSETS[assetId].binance}&interval=${interval}&limit=${limit}${until ? `&end=${until}` : ""}`)
        .then((r) => (r.ok ? r.json() : { points: [] }))
        .catch(() => ({ points: [] })) as Promise<{ points: SpotPoint[] }>,
      eventId === 0 ? Promise.resolve([] as PremiumPoint[]) : httpIndexer.premiumSeries(eventId, now - windowSec, now).catch(() => [] as PremiumPoint[]),
    ]).then(([k, prem]) => {
      if (stop) return;
      setChain({ history: k.points ?? [], branches: prem.map((p) => ({ t: p.t, cYes: p.cYes, cNo: p.cNo })) });
    });
    return () => {
      stop = true;
    };
  }, [mode, eventId, assetId, windowSec, minute, until]);

  if (mode === "mock") return { history: mock?.history ?? [], branches: mock?.branches ?? [], loading: !mock };

  // live: append the oracle price so the line reaches "now"
  const o = snapshot?.oracles.find((x) => x.assetId === assetId);
  const hist = chain?.history ?? [];
  const history = o && hist.length && !until ? [...hist.filter((p) => p.t < o.publishTs), { t: snapshot!.now, p: o.price }] : hist;
  return { history, branches: chain?.branches ?? [], loading: !chain };
}
