"use client";

import Link from "next/link";
import { useState } from "react";
import { LandingSection } from "./Section";
import { CodeBlock } from "@/components/docs/Code";
import { Button, Segmented } from "@/components/ui/primitives";
import { useData } from "@/components/data/DataProvider";
import { useOrigin } from "@/lib/useOrigin";
import { SDK_PATH } from "@/lib/site";

const ENDPOINTS = [
  { path: "/api/v1/impact", what: "One row per open event and market: odds, the two world prices, and impact in dollars and percent." },
  { path: "/api/v1/events", what: "Every event with its odds, markets, volume and fees by world." },
  { path: "/api/v1/events/{id}", what: "One event in the same shape." },
];

export function Builders() {
  const origin = useOrigin();
  const { snapshot } = useData();
  const ev = snapshot?.flagship?.[0] ?? 8;
  const [tab, setTab] = useState<"api" | "sdk">("api");
  const [live, setLive] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const API = `// The Event Impact API: open, no key, CORS enabled.
const res = await fetch("${origin}/api/v1/impact?event=${ev}");
const { impact } = await res.json();

// impact_usd = SOL's price in the YES world minus its price in the NO world
for (const row of impact) console.log(row.symbol, row.impact_usd, row.p_amm, row.summary);`;

  const SDK = `// The SDK lives in the repo at sdk/ (not on npm yet).
import { Connection } from "@solana/web3.js";
import { IfOnlyClient, impliedOdds, eventImpact } from "../sdk/src";

const client = IfOnlyClient.connect(new Connection("https://api.devnet.solana.com", "confirmed"));
const event = await client.event(${ev});
const { pAmm, pPerp, gap } = impliedOdds(event, 0);
const sol = await client.oracle(0); // SOL, 6-decimal prices
const impact = eventImpact(event, 0, BigInt(sol.price.toString()));`;

  const tryIt = async () => {
    setLoading(true);
    setErr(null);
    try {
      const r = await fetch(`/api/v1/impact?event=${ev}`, { cache: "no-store" });
      const j = await r.json();
      if (!r.ok) throw new Error(j?.error ?? `The API answered ${r.status}.`);
      const first = Array.isArray(j.impact) ? j.impact.slice(0, 1) : [];
      setLive(JSON.stringify({ data: j.data, count: j.count, impact: first }, null, 2));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not reach the API. Try again.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <LandingSection
      id="builders"
      variant="split"
      eyebrow="For builders"
      title="Read what an event is worth, or add worlds to your venue"
      lede="The two world prices say what an event is worth to an asset. Read them over HTTP, or add worlds to your own venue with the SDK."
    >
      <div className="grid gap-12">
        <div className="min-w-0">
          <ul className="border-b border-line">
            {ENDPOINTS.map((e) => (
              <li key={e.path} className="border-t border-line py-3.5">
                <code className="font-mono text-xs text-ink">GET {e.path}</code>
                <p className="mt-1 text-sm text-ink-2">{e.what}</p>
              </li>
            ))}
          </ul>
          <p className="mt-5 text-sm text-ink-2">
            The Branch Engine SDK ships the IDL, PDA helpers, decoders, instruction builders and the same pm-AMM and perp math as the program. It is in the repo at{" "}
            <a href={SDK_PATH} target="_blank" rel="noreferrer" className="link font-mono text-xs">
              sdk/
            </a>
            .
          </p>
          <div className="mt-5 flex flex-wrap items-center gap-4">
            <Button size="sm" variant="secondary" onClick={tryIt} loading={loading}>
              Send a live request
            </Button>
            <Link href="/docs#impact-api" className="link text-sm">
              API reference
            </Link>
            <Link href="/docs#sdk" className="link text-sm">
              SDK guide
            </Link>
          </div>
        </div>
        <div className="min-w-0">
          <Segmented
            label="Example"
            size="sm"
            value={tab}
            onChange={setTab}
            options={[
              { value: "api", label: "HTTP" },
              { value: "sdk", label: "SDK" },
            ]}
          />
          <CodeBlock className="mt-3" code={tab === "api" ? API : SDK} lang="ts" title={tab === "api" ? "fetch-impact.ts" : "read-odds.ts"} />
          {live && <CodeBlock className="mt-4" code={live} lang="json" title="Response from this site, first row" />}
          {err && <p className="mt-3 text-sm text-down">{err}</p>}
        </div>
      </div>
    </LandingSection>
  );
}
