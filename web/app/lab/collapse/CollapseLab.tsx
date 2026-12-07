"use client";

import { useState } from "react";
import { Collapse } from "@/components/hero/Collapse";

/**
 * The resolution collapse on its own, for checking it in both themes and with either winner without waiting for a
 * live event: a ribbon-sized strip and a terminal-sized strip per winner. "Play" replays all of them.
 */
export function CollapseLab() {
  const [run, setRun] = useState(1);
  const rows: { label: string; p: number; winner: 0 | 1 }[] = [
    { label: "YES wins from 77% YES", p: 0.77, winner: 0 },
    { label: "NO wins from 77% YES", p: 0.77, winner: 1 },
    { label: "NO wins from 23% YES", p: 0.23, winner: 1 },
  ];
  return (
    <div className="mx-auto max-w-[1100px] px-5 py-10">
      <div className="flex items-center justify-between">
        <h1 className="display text-[25px] text-ink">Collapse lab</h1>
        <button type="button" onClick={() => setRun((r) => r + 1)} className="h-9 rounded-full border border-line-2 px-4 text-sm text-ink" data-play>
          Play
        </button>
      </div>
      <div className="mt-8 flex flex-col gap-10">
        {rows.map((r) => (
          <section key={r.label} data-row={r.label}>
            <div className="mb-3 text-sm text-ink-2">{r.label}</div>
            <div className="relative h-7 w-[220px]">
              <Collapse key={`a${run}`} p={r.p} winner={r.winner} playKey={`a${run}`} className="h-full w-full" rounded={999} />
              <span className="pointer-events-none absolute inset-0 flex items-center justify-between px-3 text-xs font-semibold" aria-hidden="true">
                <span className="text-yes-ink">YES</span>
                <span className="text-no-ink">NO</span>
              </span>
            </div>
            <div className="mt-4 h-[140px] w-full overflow-hidden rounded-[12px] border border-line">
              <Collapse key={`b${run}`} p={r.p} winner={r.winner} playKey={`b${run}`} className="h-full w-full" rounded={12} />
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
