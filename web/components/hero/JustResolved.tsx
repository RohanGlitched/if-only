"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useData } from "@/components/data/DataProvider";
import type { Snapshot } from "@/lib/data/source";
import type { EventAccount } from "@/lib/data/types";
import { ago, odds, usd } from "@/lib/format";
import { worldPhrases } from "@/lib/copy";
import { Collapse } from "./Collapse";

function latestResolved(events: EventAccount[]): EventAccount | null {
  const done = events.filter((e) => e.kind !== "reality" && e.status !== "open" && e.outcome !== null);
  if (!done.length) return null;
  return done.sort((a, b) => (b.resolvedTs || b.resolveTs) - (a.resolvedTs || a.resolveTs))[0];
}

/** The odds just before resolution, from the indexer's premium series. */
function useOddsBefore(ev: EventAccount | null): number | null {
  const [p, setP] = useState<{ id: number; p: number } | null>(null);
  const id = ev?.id ?? null;
  const ts = ev ? ev.resolvedTs || ev.resolveTs : 0;
  useEffect(() => {
    if (id === null) return;
    let stop = false;
    fetch(`/api/indexer/premium?event=${id}&from=${ts - 1800}&to=${ts}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { points: [] }))
      .then((j: { points?: { t: number; pAmm: number }[] }) => {
        const pts = (j.points ?? []).filter((x) => x.pAmm > 0 && x.pAmm < 1 && x.t <= ts);
        if (!stop && pts.length) setP({ id, p: pts[pts.length - 1].pAmm });
      })
      .catch(() => {});
    return () => {
      stop = true;
    };
  }, [id, ts]);
  return p && p.id === id ? p.p : null;
}

/**
 * "Just resolved": the latest event to resolve, with the collapse played on a strip of its two worlds.
 * Flash events resolve every twenty minutes or so, so a visitor usually sees a fresh one; a new resolution replays it live.
 */
export function JustResolved({ initial }: { initial: Snapshot | null }) {
  const { snapshot, now } = useData();
  const snap = snapshot ?? initial;
  const ev = snap ? latestResolved(snap.events) : null;
  const pBefore = useOddsBefore(ev);
  if (!ev || ev.outcome === null) return null;
  const at = ev.resolvedTs || ev.resolveTs;
  const w = ev.outcome;
  const ph = worldPhrases(ev, at);
  const nowSec = snapshot ? now : (initial?.now ?? at);
  const happened = w === 0 ? ph.yesBare : ph.noBare;
  const playKey = pBefore != null ? `${ev.id}:${at}` : null;

  return (
    <section aria-label="Just resolved" className="relative z-10 border-y border-line bg-bg">
      <div className="mx-auto flex max-w-[1440px] flex-col gap-3 px-5 py-4 md:flex-row md:items-center md:gap-6 md:px-10">
        <div className="flex shrink-0 items-center gap-2 text-sm text-ink-2">
          <span className="live-dot" aria-hidden="true" />
          <span className="text-ink">Just resolved</span>
          <span className="num">{ago(Math.max(1, nowSec - at))}</span>
        </div>
        <p className="min-w-0 flex-1 text-sm text-pretty text-ink-2 md:line-clamp-2">
          <span className="text-ink">{ev.question}</span>{" "}
          <span className={w === 0 ? "text-yes-ink" : "text-no-ink"}>{w === 0 ? "YES" : "NO"} happened</span>
          {ev.resolvedPrice ? <span className="num">, {happened.split(" ")[0]} settled at {usd(ev.resolvedPrice)}</span> : null}
          {pBefore != null && <span className="num">. The market gave it {odds(w === 0 ? pBefore : 1 - pBefore)}.</span>}
        </p>
        <div className="flex shrink-0 items-center gap-4">
          <div className="relative h-7 w-[220px] max-md:flex-1">
            <Collapse key={playKey ?? "idle"} p={pBefore ?? 0.5} winner={w} playKey={playKey} className="h-full w-full" rounded={999} />
            <span className="pointer-events-none absolute inset-0 flex items-center justify-between px-3 text-xs font-semibold" aria-hidden="true">
              <span className="text-yes-ink">YES</span>
              <span className="text-no-ink">NO</span>
            </span>
          </div>
          <Link href={`/trade/${ev.id}`} className="shrink-0 text-sm text-ink underline decoration-[color:var(--line-2)] underline-offset-4 hover:decoration-[color:var(--ink-2)]">
            See how it landed
          </Link>
        </div>
      </div>
    </section>
  );
}
