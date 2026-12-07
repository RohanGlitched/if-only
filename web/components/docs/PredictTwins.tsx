"use client";

/** Live table of the PREDICT pm-AMM twin markets, from /api/indexer/predict (keeper/src/predict.ts). */
import { useEffect, useState } from "react";
import { explorerAddr } from "@/components/ui/Toast";
import { odds, shortAddr } from "@/lib/format";
import { SimpleTable } from "./Layout";

interface Row {
  eventId: number;
  market: string;
  name?: string;
  status: string;
  price: number | null;
  winner: "yes" | "no" | null;
  modelFair: number | null;
  ifOnlyOdds: number | null;
  poolValueUsdc: number;
  lpDepositedUsdc: number;
  volumeUsdc: number;
  trades: number;
}

/** The twins as created (deployments/devnet.json "predictTwins"), shown until the live rows arrive. */
export const PREDICT_TWINS: { eventId: number; label: string; market: string }[] = [
  { eventId: 17, label: "BTC at or above $48,080 on Dec 14", market: "2P3VUJAAFRCSMeJFYbvewHbdS9Ro8tUktr2U1ybGxiFf" },
  { eventId: 18, label: "ETH at or above $1,496 on Dec 14", market: "5ZQDgfVuyvKSbssNKKyBJDk3Dhdquoj5QEqXYZSFxQux" },
  { eventId: 8, label: "Fed raises rates on Dec 8–9", market: "9tA3BeybkTnvjeKdSwjxQF6gCsJ2fijjas3UZLcJdpNq" },
  { eventId: 9, label: "US CPI up 0.3% or more in November", market: "HReJxyJwaibnkuPgdVxsQGfQ8Y3SWWNDEcRfvxBBxKax" },
];

const usdc = (v: number) => (v > 0 ? `${Math.round(v).toLocaleString("en-US")} mUSDC` : "—");

export function PredictTwinsTable() {
  const [rows, setRows] = useState<Row[] | null>(null);
  useEffect(() => {
    let stop = false;
    const load = () =>
      fetch("/api/indexer/predict", { cache: "no-store" })
        .then((r) => (r.ok ? (r.json() as Promise<{ rows?: Row[] }>) : { rows: [] }))
        .then((j) => !stop && setRows(Array.isArray(j.rows) ? j.rows : []))
        .catch(() => !stop && setRows([]));
    load();
    const id = setInterval(load, 60_000);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, []);
  const byId = new Map((rows ?? []).map((r) => [r.eventId, r]));
  return (
    <SimpleTable
      caption="Twin markets on PREDICT's program (devnet)"
      head={["Event", "PREDICT pm-AMM", "Model fair", "If Only pool", "Liquidity", "Market account"]}
      rows={PREDICT_TWINS.map((t) => {
        const r = byId.get(t.eventId);
        const price = r?.winner ? `${r.winner.toUpperCase()} won` : r?.price != null ? `YES ${odds(r.price)}` : rows === null ? "…" : "Opening";
        return [
          <a key="e" href={`/trade/${t.eventId}`} className="link">
            {t.label}
          </a>,
          <span key="p" className="num text-ink">
            {price}
          </span>,
          <span key="m" className="num">
            {r?.modelFair != null ? `YES ${odds(r.modelFair)}` : "—"}
          </span>,
          <span key="i" className="num">
            {r?.ifOnlyOdds != null ? `YES ${odds(r.ifOnlyOdds)}` : "—"}
          </span>,
          <span key="l" className="num">
            {usdc(r?.lpDepositedUsdc ?? 0)}
          </span>,
          <a key="a" href={explorerAddr(t.market)} target="_blank" rel="noreferrer" className="link font-mono text-xs">
            {shortAddr(t.market, 5)}
          </a>,
        ];
      })}
    />
  );
}
