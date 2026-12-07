"use client";

import { useEffect, useState } from "react";
import { useData } from "@/components/data/DataProvider";
import { asModel, referenceDemand, type VenueDemand } from "@/lib/modelView";

const compact = (v: number) =>
  v >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `$${(v / 1e3).toFixed(0)}K` : `$${v.toFixed(0)}`;

/**
 * Live demand for the same questions elsewhere: Kalshi and Polymarket volume for the macro events' matched markets,
 * read from the published model's reference inputs. Renders nothing until a venue reports volume.
 */
export function WhyNowDemand() {
  const { views } = useData();
  const ids = views
    .filter((v) => v.event.kind === "manual" && v.event.status === "open")
    .map((v) => v.event.id)
    .slice(0, 3)
    .join(",");
  const [rows, setRows] = useState<{ question: string; venues: VenueDemand[] }[]>([]);

  useEffect(() => {
    if (!ids) return;
    let stop = false;
    Promise.all(
      ids.split(",").map((id) =>
        fetch(`/api/indexer/model?event=${id}`)
          .then((r) => (r.ok ? r.json() : null))
          .then((j) => {
            const m = asModel(j);
            const q = (j?.model?.question as string | undefined) ?? "";
            return { question: q, venues: referenceDemand(m).filter((v) => v.volume !== null || v.volume24h !== null) };
          })
          .catch(() => ({ question: "", venues: [] as VenueDemand[] })),
      ),
    ).then((r) => !stop && setRows(r.filter((x) => x.venues.length)));
    return () => {
      stop = true;
    };
  }, [ids]);

  if (!rows.length) return null;
  return (
    <ul className="mt-3 space-y-2 text-xs leading-[18px] text-ink-3">
      {rows.map((r) => (
        <li key={r.question}>
          <span className="text-ink-2">{r.question}</span> trades{" "}
          {r.venues.map((v, i) => (
            <span key={v.venue}>
              {i > 0 && " and "}
              <a href={v.page} className="link text-ink-2" target="_blank" rel="noreferrer">
                {compact(v.volume ?? v.volume24h ?? 0)} on {v.venue}
              </a>
              {v.volume24h !== null && v.volume !== null ? ` (${compact(v.volume24h)} in 24 h)` : ""}
            </span>
          ))}
          .
        </li>
      ))}
    </ul>
  );
}
