"use client";

import { useEffect, useMemo, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import { useData } from "@/components/data/DataProvider";
import { useActiveAccount } from "@/components/wallet/WalletProviders";
import { useToast } from "@/components/ui/Toast";
import { Button, OddsBar, Segmented, Term } from "@/components/ui/primitives";
import { CATEGORIES, type AssetId } from "@/lib/data/types";
import { TAKER_FEE_BPS, SWAP_FEE_BPS, FEE_SPLIT } from "@/lib/math/perp";
import { dateTime, odds, shortAddr, usd } from "@/lib/format";

const MAX_Q = 160;
const MAX_URL = 96;
const SYMBOLS: Record<AssetId, string> = { 0: "SOL", 1: "BTC", 2: "ETH" };

function toLocalInput(ts: number): string {
  const d = new Date(ts * 1000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
function fromLocalInput(v: string): number {
  const t = new Date(v).getTime();
  return Number.isFinite(t) ? Math.floor(t / 1000) : NaN;
}

const inputCls =
  "h-10 w-full rounded-[10px] border border-line bg-raised px-3 text-sm text-ink outline-none placeholder:text-ink-3 focus-visible:border-line-2 aria-[invalid=true]:border-down";

function Field({ label, hint, error, htmlFor, children }: { label: React.ReactNode; hint?: React.ReactNode; error?: string | null; htmlFor: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <label htmlFor={htmlFor} className="block text-sm font-medium text-ink">
        {label}
      </label>
      <div className="mt-2">{children}</div>
      {error ? (
        <p id={`${htmlFor}-err`} className="mt-1.5 text-xs text-down">
          {error}
        </p>
      ) : hint ? (
        <p className="mt-1.5 text-xs text-ink-3">{hint}</p>
      ) : null}
    </div>
  );
}

export function CreateEvent() {
  const { snapshot, mode, now } = useData();
  const acct = useActiveAccount();
  const { toast } = useToast();

  const [question, setQuestion] = useState("");
  const [category, setCategory] = useState(0);
  const [kind, setKind] = useState<"oracle" | "manual">("oracle");
  const [asset, setAsset] = useState<AssetId>(0);
  const [cmp, setCmp] = useState<"gte" | "lt">("gte");
  const [threshold, setThreshold] = useState("");
  const [resolver, setResolver] = useState("");
  const [resolverTouched, setResolverTouched] = useState(false);
  const [source, setSource] = useState("");
  const [closeAt, setCloseAt] = useState("");
  const [resolveAt, setResolveAt] = useState("");
  const [p0, setP0] = useState(0.5);
  const [l0, setL0] = useState("20000");
  const [tried, setTried] = useState(false);
  const [volume, setVolume] = useState("100000");

  // sensible defaults once the clock is known
  useEffect(() => {
    if (!now || resolveAt) return;
    const r = Math.ceil((now + 2 * 86400) / 3600) * 3600;
    setResolveAt(toLocalInput(r));
    setCloseAt(toLocalInput(r - 15 * 60));
  }, [now, resolveAt]);

  useEffect(() => {
    if (!resolverTouched && acct.address) setResolver(acct.address);
  }, [acct.address, resolverTouched]);

  const spot = snapshot?.oracles.find((o) => o.assetId === asset)?.price ?? null;
  const bond = snapshot?.config.bondUsdc ?? null;

  const closeTs = fromLocalInput(closeAt);
  const resolveTs = fromLocalInput(resolveAt);
  const th = Number(threshold);
  const l0n = Number(l0);

  const errors = useMemo(() => {
    const e: Record<string, string | null> = {};
    const q = question.trim();
    e.question = !q ? "Write the question traders will answer YES or NO." : q.length > MAX_Q ? `Keep it to ${MAX_Q} characters.` : !q.endsWith("?") ? "End the question with a question mark so it reads as YES or NO." : null;
    if (kind === "oracle") e.threshold = !threshold ? "Enter the price that decides the event." : !(th > 0) ? "Enter a price above zero." : null;
    else {
      let ok = false;
      try {
        new PublicKey(resolver.trim());
        ok = resolver.trim().length >= 32;
      } catch {}
      e.resolver = !resolver.trim() ? "Name the wallet that will settle this event." : ok ? null : "That is not a valid Solana address.";
    }
    const s = source.trim();
    e.source = !s ? "Link the page that will show the result." : s.length > MAX_URL ? `Keep the link under ${MAX_URL} characters.` : !/^https:\/\/\S+\.\S+/.test(s) ? "Use a full https:// link." : null;
    e.resolveAt = !Number.isFinite(resolveTs) ? "Pick when the event resolves." : resolveTs < now + 3600 ? "Pick a time at least an hour from now." : null;
    e.closeAt = !Number.isFinite(closeTs) ? "Pick when trading closes." : closeTs > resolveTs ? "Trading has to close before the event resolves." : closeTs < now + 1800 ? "Leave at least 30 minutes of trading." : null;
    e.l0 = !(l0n >= 1000) ? "Start with at least $1,000 of liquidity." : l0n > 1_000_000 ? "Keep liquidity under $1,000,000 for now." : null;
    return e;
  }, [question, kind, threshold, th, resolver, source, resolveTs, closeTs, now, l0n]);

  const valid = Object.values(errors).every((x) => !x);
  const show = (k: string) => (tried || touchedAny(k) ? errors[k] : null);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  function touchedAny(k: string) {
    return !!touched[k];
  }
  const touch = (k: string) => () => setTouched((t) => ({ ...t, [k]: true }));

  const volN = Math.max(0, Number(volume) || 0);
  const feesAtVol = (volN * TAKER_FEE_BPS) / 10_000;
  const creatorAtVol = feesAtVol * FEE_SPLIT.creator;

  const ruleText =
    kind === "oracle"
      ? `Resolves YES if ${SYMBOLS[asset]} is ${cmp === "gte" ? "at or above" : "below"} ${th > 0 ? usd(th) : "the threshold"} at the resolve time, read from the Pyth price feed.`
      : `Resolved by ${resolver.trim() ? shortAddr(resolver.trim(), 5) : "the resolver you name"}, using the source you link.`;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (!valid) {
      toast({ tone: "error", title: "A few fields need attention", body: "Each one says what to change." });
      return;
    }
    if (mode === "mock") {
      toast({
        tone: "info",
        title: "Event creation opens with the devnet program",
        body: "This page is showing preview data, so nothing was created. Your draft stays here.",
      });
      return;
    }
    toast({
      tone: "info",
      title: "Event creation is connected through the program SDK",
      body: "Listing from this form arrives with the SDK wiring. Your draft stays here.",
    });
  };

  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:gap-10">
      <form onSubmit={submit} noValidate className="rounded-[14px] border border-line bg-surface p-5 md:p-7" aria-label="Create an event">
        <div className="grid gap-6">
          <Field
            label="Question"
            htmlFor="ce-q"
            error={show("question")}
            hint={
              <span className="num">
                A YES or NO question with a clear deadline. {question.length}/{MAX_Q}
              </span>
            }
          >
            <textarea
              id="ce-q"
              value={question}
              onChange={(e) => setQuestion(e.target.value.slice(0, MAX_Q + 20))}
              onBlur={touch("question")}
              rows={2}
              placeholder="Will SOL trade at or above $200 on Dec 12 at 16:00 UTC?"
              aria-invalid={!!show("question")}
              aria-describedby={show("question") ? "ce-q-err" : undefined}
              className={`${inputCls} h-auto resize-none py-2.5 leading-[22px]`}
            />
          </Field>

          <div className="grid gap-6 sm:grid-cols-2">
            <Field label="Category" htmlFor="ce-cat">
              <select id="ce-cat" value={category} onChange={(e) => setCategory(Number(e.target.value))} className={inputCls}>
                {CATEGORIES.map((c, i) => (
                  <option key={c} value={i}>
                    {c}
                  </option>
                ))}
              </select>
            </Field>
            <div>
              <div className="text-sm font-medium text-ink" id="ce-kind-l">
                How it resolves
              </div>
              <Segmented
                className="mt-2"
                label="How it resolves"
                value={kind}
                onChange={setKind}
                options={[
                  { value: "oracle", label: "Price condition" },
                  { value: "manual", label: "Named resolver" },
                ]}
              />
            </div>
          </div>

          {kind === "oracle" ? (
            <div className="grid gap-6 sm:grid-cols-[1fr_1fr_1.3fr]">
              <Field label="Asset" htmlFor="ce-asset">
                <select id="ce-asset" value={asset} onChange={(e) => setAsset(Number(e.target.value) as AssetId)} className={inputCls}>
                  {([0, 1, 2] as AssetId[]).map((a) => (
                    <option key={a} value={a}>
                      {SYMBOLS[a]}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="YES when the price is" htmlFor="ce-cmp">
                <select id="ce-cmp" value={cmp} onChange={(e) => setCmp(e.target.value as "gte" | "lt")} className={inputCls}>
                  <option value="gte">At or above</option>
                  <option value="lt">Below</option>
                </select>
              </Field>
              <Field label="Threshold (USD)" htmlFor="ce-th" error={show("threshold")} hint={spot ? `${SYMBOLS[asset]} is ${usd(spot)} now.` : undefined}>
                <input
                  id="ce-th"
                  inputMode="decimal"
                  value={threshold}
                  onChange={(e) => setThreshold(e.target.value.replace(/[^0-9.]/g, ""))}
                  onBlur={touch("threshold")}
                  placeholder={spot ? String(Math.round(spot)) : "200"}
                  aria-invalid={!!show("threshold")}
                  className={`${inputCls} num`}
                />
              </Field>
            </div>
          ) : (
            <Field
              label="Resolver wallet"
              htmlFor="ce-res"
              error={show("resolver")}
              hint={acct.address && resolver === acct.address ? "Your connected wallet. Only this wallet can settle the event." : "Only this wallet can settle the event."}
            >
              <input
                id="ce-res"
                value={resolver}
                onChange={(e) => {
                  setResolverTouched(true);
                  setResolver(e.target.value.trim());
                }}
                onBlur={touch("resolver")}
                placeholder="Solana address"
                spellCheck={false}
                aria-invalid={!!show("resolver")}
                className={`${inputCls} font-mono text-[13px]`}
              />
            </Field>
          )}

          <Field label="Result source" htmlFor="ce-src" error={show("source")} hint="The public page anyone can check for the outcome.">
            <input
              id="ce-src"
              type="url"
              value={source}
              onChange={(e) => setSource(e.target.value)}
              onBlur={touch("source")}
              placeholder={kind === "oracle" ? "https://pyth.network/price-feeds/crypto-sol-usd" : "https://"}
              aria-invalid={!!show("source")}
              className={inputCls}
            />
          </Field>

          <div className="grid gap-6 sm:grid-cols-2">
            <Field label="Trading closes" htmlFor="ce-close" error={show("closeAt")} hint="Your local time. Usually 15 minutes before resolution.">
              <input id="ce-close" type="datetime-local" value={closeAt} onChange={(e) => setCloseAt(e.target.value)} onBlur={touch("closeAt")} aria-invalid={!!show("closeAt")} className={`${inputCls} num`} />
            </Field>
            <Field label="Resolves at" htmlFor="ce-resolve" error={show("resolveAt")} hint="Your local time.">
              <input id="ce-resolve" type="datetime-local" value={resolveAt} onChange={(e) => setResolveAt(e.target.value)} onBlur={touch("resolveAt")} aria-invalid={!!show("resolveAt")} className={`${inputCls} num`} />
            </Field>
          </div>

          <div className="grid gap-6 sm:grid-cols-2">
            <div>
              <div className="flex items-baseline justify-between">
                <label htmlFor="ce-p0" className="text-sm font-medium text-ink">
                  <Term tip="Where the odds pool opens. Traders move it from there; pick your honest best guess.">Starting odds of YES</Term>
                </label>
                <span className="num text-sm text-ink">{odds(p0)}</span>
              </div>
              <input
                id="ce-p0"
                type="range"
                min={5}
                max={95}
                step={1}
                value={Math.round(p0 * 100)}
                onChange={(e) => setP0(Number(e.target.value) / 100)}
                className="range mt-2"
                style={{ ["--accent" as string]: "var(--yes)", ["--fill" as string]: `${((p0 * 100 - 5) / 90) * 100}%` }}
              />
              <div className="num mt-1 flex justify-between text-xs text-ink-3">
                <span>5%</span>
                <span>95%</span>
              </div>
            </div>
            <Field
              label={<Term tip="How deep the odds pool starts. Deeper pools move less per trade. The pool thins out on its own as resolution nears.">Starting liquidity (USD)</Term>}
              htmlFor="ce-l0"
              error={show("l0")}
              hint="Allocated from the World Vault, not from your wallet."
            >
              <input id="ce-l0" inputMode="numeric" value={l0} onChange={(e) => setL0(e.target.value.replace(/[^0-9]/g, ""))} onBlur={touch("l0")} aria-invalid={!!show("l0")} className={`${inputCls} num`} />
            </Field>
          </div>
        </div>

        <div className="mt-8 flex flex-col gap-4 border-t border-line pt-6 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-ink-2">
            Bond <span className="num font-medium text-ink">{bond != null ? usd(bond, 0) : "—"}</span> in practice USDC, returned when the event resolves cleanly.
          </p>
          <Button type="submit" size="lg">
            Create event
          </Button>
        </div>
      </form>

      <aside className="flex flex-col gap-6" aria-label="Preview">
        <div>
          <div className="text-sm font-medium text-ink">How it will look</div>
          <div className="mt-3 rounded-[14px] border border-line bg-surface p-5">
            <div className="text-xs text-ink-3">{CATEGORIES[category]}</div>
            <div className={`mt-1.5 text-base leading-[24px] ${question.trim() ? "text-ink" : "text-ink-3"}`}>{question.trim() || "Your question appears here"}</div>
            <div className="num mt-5 mb-1.5 flex justify-between text-xs">
              <span className="text-ink">YES {odds(p0)}</span>
              <span className="text-ink-2">NO {odds(1 - p0)}</span>
            </div>
            <OddsBar p={p0} thin />
            <p className="mt-4 text-sm text-ink-2">{ruleText}</p>
            <div className="num mt-4 flex flex-wrap gap-x-5 gap-y-1 text-xs text-ink-3">
              <span>Closes {Number.isFinite(closeTs) ? dateTime(closeTs) : "—"}</span>
              <span>Resolves {Number.isFinite(resolveTs) ? dateTime(resolveTs) : "—"}</span>
            </div>
          </div>
        </div>

        <div className="rounded-[14px] border border-line p-5">
          <div className="text-sm font-medium text-ink">What you earn as the creator</div>
          <p className="mt-2 text-sm leading-[22px] text-ink-2">
            You earn {Math.round(FEE_SPLIT.creator * 100)}% of every fee your event books: {TAKER_FEE_BPS} basis points on each branch trade and {SWAP_FEE_BPS} on each odds trade. Fees are booked in the world where they were paid, so only the fees from the world that happens pay out.
          </p>
          <label htmlFor="ce-vol" className="mt-4 block text-xs text-ink-2">
            Try a branch trading volume
          </label>
          <div className="mt-1.5 flex items-center gap-3">
            <input
              id="ce-vol"
              inputMode="numeric"
              value={volume}
              onChange={(e) => setVolume(e.target.value.replace(/[^0-9]/g, ""))}
              className={`${inputCls} num max-w-[180px]`}
            />
            <span className="num text-sm text-ink-2">
              books {usd(feesAtVol, 2)} in fees, <span className="font-medium text-ink">{usd(creatorAtVol, 2)}</span> to you
            </span>
          </div>
          <p className="mt-2 text-xs text-ink-3">An example you type in, not a forecast. Odds-pool fees add to it.</p>
        </div>
      </aside>
    </div>
  );
}
