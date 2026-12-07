"use client";

/** Small live pieces for the docs: the page's own origin in samples, oracle limits and keys read from chain. */
import { useData } from "@/components/data/DataProvider";
import { useFacts } from "@/components/landing/WhySolana";
import { explorerAddr } from "@/components/ui/Toast";
import { shortAddr } from "@/lib/format";
import { stalenessText } from "@/lib/copy";
import { useOrigin } from "@/lib/useOrigin";
import { CodeBlock } from "./Code";

/** A code sample with {origin} replaced by the site the reader is on. */
export function OriginCode({ code, lang, title }: { code: string; lang?: React.ComponentProps<typeof CodeBlock>["lang"]; title?: string }) {
  const origin = useOrigin();
  return <CodeBlock code={code.replaceAll("{origin}", origin)} lang={lang} title={title} />;
}

export function Origin() {
  return <code className="rounded-[6px] border border-line bg-[color:color-mix(in_srgb,var(--raised)_70%,transparent)] px-1.5 py-[1px] font-mono text-[0.84em] text-ink">{useOrigin()}</code>;
}

/** "120 seconds for trades that add risk and 600 seconds for closing and liquidations", from the Config account. */
export function Staleness() {
  const { snapshot } = useData();
  const st = stalenessText(snapshot?.config);
  if (st.risk && st.loose) return <>{`${st.risk} for anything that adds risk, and ${st.loose} for closing and liquidations`}</>;
  if (st.loose) return <>{`${st.loose} on devnet`}</>;
  return <>the limit set in the Config account</>;
}

function Addr({ a }: { a: string | null | undefined }) {
  if (!a) return <span className="skeleton inline-block h-3.5 w-24 align-middle" />;
  return (
    <a href={explorerAddr(a)} target="_blank" rel="noreferrer" className="link font-mono text-xs">
      {shortAddr(a, 5)}
    </a>
  );
}

export function AdminKey() {
  const { snapshot } = useData();
  return <Addr a={snapshot?.config.admin} />;
}

export function UpgradeAuthority() {
  const f = useFacts();
  const { snapshot } = useData();
  if (f && !f.upgrade_authority) return <>none (the program is immutable)</>;
  const same = f?.upgrade_authority && snapshot?.config.admin === f.upgrade_authority;
  return (
    <>
      <Addr a={f?.upgrade_authority} />
      {same ? ", the same admin key" : ""}
    </>
  );
}

/** Measured chain figures for the docs' Why Solana section. */
export function SolanaFigures() {
  const f = useFacts();
  const { snapshot } = useData();
  const sol = snapshot?.oracles.find((o) => o.assetId === 0)?.price;
  const usd = (l: number | null | undefined) => (l != null && sol ? `$${((l / 1e9) * sol).toFixed(4)}` : "—");
  const rows: [string, string][] = [
    ["Slot time now", f?.slot_time_s ? `${f.slot_time_s.toFixed(2)} s` : "—"],
    [
      f?.relayed_trade ? `Median fee, relayed user trade (${f.relayed_trade.signatures} signatures)` : "Median fee, our trades",
      usd(f?.relayed_trade?.fee_lamports ?? f?.by_kind.Trade?.fee_lamports ?? f?.fee_lamports_median),
    ],
    ["Median fee, one landing", f?.by_kind.Land || f?.land_last ? usd((f!.by_kind.Land ?? f!.land_last)!.fee_lamports) : "Measured at the next landing"],
    ["Trader account rent, refundable", f?.world_account ? `${(f.world_account.rent_lamports / 1e9).toFixed(4)} SOL` : "—"],
  ];
  return (
    <div className="my-7 grid border-y border-line sm:grid-cols-2 lg:grid-cols-4">
      {rows.map(([k, v]) => (
        <div key={k} className="border-b border-line py-4 last:border-b-0 sm:odd:pr-4 sm:even:border-l sm:even:pl-4 sm:[&:nth-child(n+3)]:border-b-0 lg:border-b-0 lg:border-l lg:px-4 lg:first:border-l-0 lg:first:pl-0">
          <div className="text-xs leading-[18px] text-ink-2">{k}</div>
          <div className="display-num mt-2 text-[20px] text-ink">{f ? v : <span className="skeleton block h-4 w-16" />}</div>
        </div>
      ))}
    </div>
  );
}
