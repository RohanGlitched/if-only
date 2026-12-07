"use client";

import { useEffect, useState } from "react";
import { Term } from "@/components/ui/primitives";
import { odds } from "@/lib/format";

/**
 * "PREDICT pm-AMM: X%": the event's twin market on PREDICT's deployed pm-AMM program (devnet), a third odds reading next
 * to If Only's pool and the model. From /api/indexer/predict?event=ID (keeper/src/predict.ts). Renders nothing when the
 * event has no twin or the twin has no liquidity yet.
 */
export interface PredictTwin {
  eventId: number;
  market: string;
  marketId: number;
  status: string;
  price: number | null;
  winner: "yes" | "no" | null;
  poolValueUsdc: number;
  volumeUsdc: number;
  trades: number;
  explorerUrl: string;
  appUrl: string;
  updatedAt: number;
}

const cache = new Map<number, { at: number; p: Promise<PredictTwin | null> }>();

function load(eventId: number): Promise<PredictTwin | null> {
  const hit = cache.get(eventId);
  if (hit && Date.now() - hit.at < 45_000) return hit.p;
  const p = fetch(`/api/indexer/predict?event=${eventId}`, { cache: "no-store" })
    .then((r) => (r.ok ? (r.json() as Promise<{ twin?: PredictTwin | null }>) : { twin: null }))
    .then((j) => (j.twin && typeof j.twin === "object" && j.twin.market ? j.twin : null))
    .catch(() => null);
  cache.set(eventId, { at: Date.now(), p });
  return p;
}

export function usePredictTwin(eventId: number | null): PredictTwin | null {
  const [t, setT] = useState<PredictTwin | null>(null);
  useEffect(() => {
    if (eventId === null || eventId <= 0) return;
    let stop = false;
    const run = () => load(eventId).then((x) => !stop && setT(x));
    run();
    const id = setInterval(run, 60_000);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, [eventId]);
  return t && t.eventId === eventId ? t : null;
}

const TIP =
  "The same question as a twin market on PREDICT's pm-AMM program on Solana devnet, which runs the same Paradigm pm-AMM curve as our odds pool. It closes with this event and is resolved with the same outcome.";

/** Header fact: "PREDICT pm-AMM" over "YES X%", linking to the twin market. */
export function PredictOdds({ eventId }: { eventId: number }) {
  const t = usePredictTwin(eventId);
  if (!t) return null;
  if (t.price === null)
    return (
      <div className="min-w-0">
        <dt className="text-xs text-ink-2">
          <Term tip={`${TIP} The twin is created and awaiting liquidity from PREDICT's devnet faucet, so it has no price yet.`}>PREDICT twin</Term>
        </dt>
        <dd className="mt-1 text-sm font-medium whitespace-nowrap">
          <a href={t.appUrl} target="_blank" rel="noreferrer" className="link text-ink-2" aria-label="PREDICT pm-AMM twin market, awaiting liquidity. Opens the market on PREDICT.">
            Awaiting liquidity
          </a>
        </dd>
      </div>
    );
  return (
    <div className="min-w-0">
      <dt className="text-xs text-ink-2">
        <Term tip={TIP}>PREDICT pm-AMM</Term>
      </dt>
      <dd className="mt-1 text-sm font-medium whitespace-nowrap">
        <a href={t.explorerUrl} target="_blank" rel="noreferrer" className="link text-ink" aria-label={`PREDICT pm-AMM twin market: YES ${odds(t.price)}. Opens the market account.`}>
          {t.winner ? `${t.winner.toUpperCase()} won` : `YES ${odds(t.price)}`}
        </a>
      </dd>
    </div>
  );
}

/** One plain line for the "Why this price" panel. */
export function PredictOddsLine({ eventId }: { eventId: number }) {
  const t = usePredictTwin(eventId);
  if (!t) return null;
  if (t.price === null)
    return (
      <span className="mt-1.5 block">
        PREDICT twin:{" "}
        <a href={t.appUrl} target="_blank" rel="noreferrer" className="link text-ink">
          created, awaiting liquidity
        </a>{" "}
        <span className="text-ink-3">(no price until PREDICT&apos;s devnet faucet funds it)</span>
      </span>
    );
  return (
    <span className="mt-1.5 block">
      PREDICT pm-AMM: <span className="text-ink">{t.winner ? `${t.winner.toUpperCase()} won` : odds(t.price)}</span>{" "}
      <span className="text-ink-3">(twin market on PREDICT&apos;s deployed program)</span>
    </span>
  );
}
