"use client";

import { useEffect, useState } from "react";
import { EmptyState } from "@/components/ui/primitives";
import { explorerTx } from "@/components/ui/Toast";
import { signedUsd, usd } from "@/lib/format";
import { EVENT_TYPE_LABEL, type VaultBreakdown } from "@/lib/vaultBreakdown";
import { HOUSE_NET_NOTE, VAULT_FLASH_COST } from "@/lib/vaultCopy";
import { TableSkeleton } from "../common";
import { Sect as Section } from "../stats/kit";

/** /api/vault/breakdown, re-read while some rows are still being looked up. */
export function useBreakdown(): { data: VaultBreakdown | null; error: string | null } {
  const [data, setData] = useState<VaultBreakdown | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      try {
        const r = await fetch("/api/vault/breakdown", { cache: "no-store" });
        if (!r.ok) throw new Error(`The vault breakdown answered ${r.status}.`);
        const j = (await r.json()) as VaultBreakdown;
        if (stop) return;
        setData(j);
        setError(null);
        timer = setTimeout(load, j.complete ? 120_000 : 8_000);
      } catch (e) {
        if (stop) return;
        setError(e instanceof Error ? e.message : "The vault breakdown is not available right now.");
        timer = setTimeout(load, 30_000);
      }
    };
    load();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, []);
  return { data, error };
}

const money = (v: number | null, dp = 0) => (v === null ? "…" : signedUsd(v, dp));
const cls = (v: number | null) => (v === null ? "text-ink-3" : v < 0 ? "text-down" : "text-ink");

/** Each landed event's result for the vault, split into fees, the odds pool, liquidations and the branch perps. */
export function LandedBreakdown({ data, error }: { data: VaultBreakdown | null; error: string | null }) {
  const t = data?.totals;
  return (
    <Section
      id="landed"
      rail="Landed"
      title="Landed events, line by line"
      lede="What each one returned to the vault: fees, the odds pool, liquidations and branch perps."
    >
      {!data ? (
        error ? <EmptyState title="The breakdown is not available right now" body={error} /> : <TableSkeleton rows={6} />
      ) : !data.rows.length ? (
        <EmptyState title="No landed events yet" body="Each event appears here once the vault's stake in it has landed." />
      ) : (
        <div className="scroll-quiet overflow-x-auto rounded-[12px] border border-line bg-[color:color-mix(in_srgb,var(--surface)_70%,transparent)]">
          <table className="num w-full min-w-[920px] text-sm">
            <thead>
              <tr className="border-b border-line text-left text-xs text-ink-2 [&>th]:pt-3.5">
                <th className="px-5 py-3 font-normal">Event</th>
                <th className="px-3 py-3 text-right font-normal">Allocated</th>
                <th className="px-3 py-3 text-right font-normal">Vault fees</th>
                <th className="px-3 py-3 text-right font-normal">Odds pool</th>
                <th className="px-3 py-3 text-right font-normal">Liquidations</th>
                <th className="px-3 py-3 text-right font-normal">Branch perps</th>
                <th className="px-3 py-3 text-right font-normal">Vault result</th>
                {data.sweepsSource && <th className="px-3 py-3 text-right font-normal">House net</th>}
                <th className="px-5 py-3 text-right font-normal">Landing</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={r.eventId} className="border-b border-line transition-colors last:border-b-0 hover:bg-[color:color-mix(in_srgb,var(--raised)_50%,transparent)]">
                  <td className="max-w-[320px] px-5 py-3">
                    <a href={`/trade/${r.eventId}`} className="block truncate text-ink hover:underline" title={r.question}>
                      {r.question}
                    </a>
                    <span className="flex items-center gap-1.5 text-xs text-ink-3">
                      <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${r.outcome.toUpperCase() === "YES" ? "bg-yes" : "bg-no"}`} />
                      {EVENT_TYPE_LABEL[r.type]}, resolved {r.outcome.toUpperCase()}
                    </span>
                  </td>
                  <td className="px-3 py-3 text-right text-ink-2">{r.allocated === null ? "…" : usd(r.allocated, 0)}</td>
                  <td className="px-3 py-3 text-right text-ink">{usd(r.vaultFees, 2)}</td>
                  <td className={`px-3 py-3 text-right ${cls(r.poolResult)}`}>{money(r.poolResult)}</td>
                  <td className="px-3 py-3 text-right text-ink">{usd(r.liquidationPenalties, 2)}</td>
                  <td className={`px-3 py-3 text-right ${cls(r.branchResult)}`}>{money(r.branchResult)}</td>
                  <td className={`px-3 py-3 text-right font-semibold ${cls(r.vaultResult)}`}>{money(r.vaultResult)}</td>
                  {data.sweepsSource && <td className={`px-3 py-3 text-right ${cls(r.houseNet)}`}>{r.houseNet === null ? "—" : signedUsd(r.houseNet, 0)}</td>}
                  <td className="px-5 py-3 text-right">
                    {r.landVaultSig ? (
                      <a href={explorerTx(r.landVaultSig)} target="_blank" rel="noreferrer" className="link font-mono text-xs">
                        {r.landVaultSig.slice(0, 6)}…
                      </a>
                    ) : (
                      <span className="text-xs text-ink-3">…</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
            {t && (
              <tfoot>
                <tr className="border-t border-line-2 bg-[color:color-mix(in_srgb,var(--raised)_45%,transparent)] text-ink">
                  <td className="px-5 py-3 font-medium">All {t.events} landed events</td>
                  <td className="px-3 py-3 text-right text-ink-2">{usd(t.allocated, 0)}</td>
                  <td className="px-3 py-3 text-right">{usd(t.vaultFees, 2)}</td>
                  <td className={`px-3 py-3 text-right ${cls(t.poolResult)}`}>{signedUsd(t.poolResult, 0)}</td>
                  <td className="px-3 py-3 text-right">{usd(t.liquidationPenalties, 2)}</td>
                  <td className={`px-3 py-3 text-right ${cls(t.branchResult)}`}>{signedUsd(t.branchResult, 0)}</td>
                  <td className={`px-3 py-3 text-right font-semibold ${cls(t.vaultResult)}`}>{signedUsd(t.vaultResult, 0)}</td>
                  {data.sweepsSource && <td className={`px-3 py-3 text-right ${cls(t.houseNet)}`}>{t.houseNet === null ? "—" : signedUsd(t.houseNet, 0)}</td>}
                  <td />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      )}

      {data && data.byType.length > 0 && (
        <dl className="mt-8 grid border-y border-line sm:grid-cols-2 lg:grid-cols-4 [&>*]:border-line max-sm:[&>*+*]:border-t sm:[&>*:nth-child(even)]:border-l sm:max-lg:[&>*:nth-child(n+3)]:border-t lg:[&>*+*]:border-l">
          {data.byType.map((b) => (
            <div key={b.type} className="min-w-0 py-4 sm:px-5 lg:first:pl-0">
              <dt className="text-xs text-ink-2">{EVENT_TYPE_LABEL[b.type]}</dt>
              <dd className="num mt-1.5 text-base font-medium text-ink">
                {b.feesPerDollar === null ? "—" : `$${(b.feesPerDollar * 1000).toFixed(2)}`}
                <span className="text-xs font-normal text-ink-3"> fees per $1,000 allocated</span>
              </dd>
              <dd className="num mt-0.5 text-xs text-ink-3">
                {b.events} {b.events === 1 ? "event" : "events"}, result {b.resultPerDollar === null ? "—" : `${signedUsd(b.resultPerDollar * 1000, 2)} per $1,000`}
              </dd>
            </div>
          ))}
        </dl>
      )}

      <div className="mt-12 max-w-[860px] text-sm leading-[22px] text-ink-2">
        <h3 className="display text-[20px] text-ink">{VAULT_FLASH_COST.title}</h3>
        <p className="mt-2 md:text-base">{VAULT_FLASH_COST.short}</p>
        <ul className="mt-4 flex flex-wrap gap-2" aria-label="Fixes shipped">
          {VAULT_FLASH_COST.chips.map((c) => (
            <li key={c} className="num rounded-full border border-line px-3 py-1 text-xs text-ink">
              {c}
            </li>
          ))}
        </ul>
        <details className="mt-4">
          <summary className="cursor-pointer text-sm text-ink-2 hover:text-ink">Learn more</summary>
          <div className="mt-3 border-t border-line pt-3">
            <p>{VAULT_FLASH_COST.body}</p>
            <ul className="mt-3 flex flex-col gap-2">
              {VAULT_FLASH_COST.fixes.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
            {data?.sweepsSource && <p className="mt-3 text-xs text-ink-3">{HOUSE_NET_NOTE}</p>}
            <p className="mt-3 text-xs text-ink-3">
              Read from each event&apos;s own program events on devnet (EventCreated, Resolved, VaultLanded, Liquidated). Branch perps is the remainder after fees, the odds pool and liquidations. Source:{" "}
              <a href="/api/vault/breakdown" className="link text-ink-2">
                /api/vault/breakdown
              </a>
              .
            </p>
          </div>
        </details>
      </div>
    </Section>
  );
}
