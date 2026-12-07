"use client";

import { useData } from "@/components/data/DataProvider";
import { usd } from "@/lib/format";

/** The parameters the program is running with right now, read from the Config account. */
export function LiveParams() {
  const { snapshot, mode } = useData();
  const c = snapshot?.config;
  const rows: [string, string][] = c
    ? [
        ["Branch taker fee", `${c.takerFeeBps} bps`],
        ["Swap fee", c.swapFeeMaxBps && c.swapFeeMaxBps > c.swapFeeBps ? `${c.swapFeeBps} → ${c.swapFeeMaxBps} bps` : `${c.swapFeeBps} bps`],
        ["Landing fee", `${c.landFeeBps} bps`],
        ["Fee split", `${c.feeSplit.vault} / ${c.feeSplit.protocol} / ${c.feeSplit.creator}`],
        ["Initial margin", `${c.imBps / 100}% (${Math.round(10_000 / c.imBps)}x)`],
        ["Maintenance margin", `${c.mmBps / 100}%`],
        ["Liquidation penalty", `${c.liqPenaltyBps / 100}%`],
        ["Premium cap", `${c.maxPremiumBps / 100}%`],
        ["Event bond", usd(c.bondUsdc, 0)],
        ...(c.swapCutoffMin ? ([["Swaps stop at least", `${Math.round(c.swapCutoffMin / 60)} min before`]] as [string, string][]) : []),
      ]
    : [];
  return (
    <div className="my-7 min-w-0">
      <div className="flex flex-wrap items-baseline justify-between gap-2 pb-2.5">
        <span className="text-sm font-medium text-ink">Parameters in force</span>
        <span className="flex items-center gap-2 text-xs text-ink-2">{mode !== "mock" && <span className="live-dot" aria-hidden="true" />}{mode === "mock" ? "Preview data" : "Read from the Config account on devnet"}</span>
      </div>
      <dl className="grid border-t border-line sm:grid-cols-3">
        {(rows.length ? rows : Array.from({ length: 9 }, () => ["", ""] as [string, string])).map(([k, v], i) => (
          <div key={i} className="border-b border-line py-3.5 sm:border-r sm:px-4 sm:[&:nth-child(3n)]:border-r-0 sm:[&:nth-child(3n+1)]:pl-0">
            <dt className="text-xs text-ink-2">{k || <span className="skeleton block h-3 w-20" />}</dt>
            <dd className="num mt-1 text-base font-semibold text-ink">{v || <span className="skeleton block h-4 w-14" />}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
