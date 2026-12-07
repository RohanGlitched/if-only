"use client";

import Link from "next/link";
import { useState } from "react";
import { LandingSection } from "./Section";
import { CodeBlock } from "@/components/docs/Code";
import { Button } from "@/components/ui/primitives";
import { SITE_URL } from "@/lib/site";

const API = `// The Event Impact API: open, no key, CORS enabled.
const res = await fetch("${SITE_URL}/api/v1/impact?event=1");
const { data, impact } = await res.json();

// One row per market of the event:
// { event_id, question, symbol, spot, c_yes, c_no,
//   impact_usd, impact_pct, p_amm, p_perp, gap, summary }
console.log(data, impact[0].summary);`;

const SDK = `import { Connection } from "@solana/web3.js";
import { IfOnlyClient, impliedOdds, eventImpact } from "@ifonly/sdk";

const connection = new Connection("https://api.devnet.solana.com", "confirmed");
const client = IfOnlyClient.connect(connection); // read-only without a wallet

const event = await client.event(1);
const { pAmm, pPerp, gap } = impliedOdds(event, 0);

const sol = await client.oracle(0); // asset 0 is SOL, 6-decimal prices
const impact = eventImpact(event, 0, BigInt(sol.price.toString()));
// impact.usd = C_yes - C_no, impact.pct = (C_yes - C_no) / spot`;

const ENDPOINTS = [
  { path: "/api/v1/events", what: "Every event with odds two ways, the gap, impact per market, volume and fees by world." },
  { path: "/api/v1/events/{id}", what: "One event in the same shape." },
  { path: "/api/v1/impact", what: "A compact row per open event and market, with a one-line summary. Add ?event=1 for one event." },
];

export function Builders() {
  const [live, setLive] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const tryIt = async () => {
    setLoading(true);
    setErr(null);
    try {
      const r = await fetch("/api/v1/impact", { cache: "no-store" });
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
      title="For builders"
      lede="The prices inside each world say what an event is worth to an asset. Read them over HTTP, or build worlds into your own venue with the SDK."
    >
      <div className="grid gap-12 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-x-20 lg:gap-y-20">
        <div className="min-w-0">
          <h3 className="text-base font-semibold text-ink">Event Impact API</h3>
          <p className="mt-2 text-sm text-ink-2">
            Implied odds two ways, the gap between them, and impact in dollars and percent, for every event. JSON, no key needed.
          </p>
          <ul className="mt-5 border-b border-line">
            {ENDPOINTS.map((e) => (
              <li key={e.path} className="border-t border-line py-3.5">
                <code className="font-mono text-[13px] text-ink">GET {e.path}</code>
                <p className="mt-1 text-sm text-ink-2">{e.what}</p>
              </li>
            ))}
          </ul>
          <div className="mt-5 flex flex-wrap items-center gap-4">
            <Button size="sm" variant="secondary" onClick={tryIt} loading={loading}>
              Send a request
            </Button>
            <Link href="/docs#impact-api" className="link text-sm">
              API reference
            </Link>
          </div>
        </div>
        <div className="min-w-0">
          <CodeBlock code={API} lang="ts" title="fetch-impact.ts" />
          {live && <CodeBlock className="mt-4" code={live} lang="json" title="Response from this site, first row" />}
          {err && <p className="mt-3 text-sm text-down">{err}</p>}
        </div>

        <div className="min-w-0">
          <h3 className="text-base font-semibold text-ink">Branch Engine SDK</h3>
          <p className="mt-2 text-sm text-ink-2">
            The TypeScript SDK ships the program IDL, PDA helpers, account decoders, instruction builders, and off-chain copies of the pm-AMM and perp math that match the program&apos;s results.
          </p>
          <p className="mt-3 text-sm text-ink-2">
            A perp venue can use it to add a YES world and a NO world to any of its markets, and share the fees with If Only.
          </p>
          <Link href="/docs#sdk" className="link mt-5 inline-block text-sm">
            SDK guide
          </Link>
        </div>
        <div className="min-w-0">
          <CodeBlock code={SDK} lang="ts" title="read-odds.ts" />
        </div>
      </div>
    </LandingSection>
  );
}
