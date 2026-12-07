"use client";

/** Small live pieces for the docs: the page's own origin in samples, oracle limits and keys read from chain. */
import { useData } from "@/components/data/DataProvider";
import { useFacts } from "@/components/landing/WhySolana";
import { explorerAddr } from "@/components/ui/Toast";
import { shortAddr } from "@/lib/format";
import { stalenessText, useOrigin } from "@/lib/copy";
import { CodeBlock } from "./Code";

/** A code sample with {origin} replaced by the site the reader is on. */
export function OriginCode({ code, lang, title }: { code: string; lang?: React.ComponentProps<typeof CodeBlock>["lang"]; title?: string }) {
  const origin = useOrigin();
  return <CodeBlock code={code.replaceAll("{origin}", origin)} lang={lang} title={title} />;
}

export function Origin() {
  return <code className="rounded-[8px] bg-raised px-1.5 py-0.5 font-mono text-[0.9em] text-ink">{useOrigin()}</code>;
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
