"use client";

import { useMemo, useState } from "react";
import { useData } from "@/components/data/DataProvider";
import { useActiveAccount } from "@/components/wallet/WalletProviders";
import { useToast } from "@/components/ui/Toast";
import { Button, OddsBar, Segmented, Term } from "@/components/ui/primitives";
import { CATEGORIES, type AssetId } from "@/lib/data/types";
import { TAKER_FEE_BPS, SWAP_FEE_BPS, FEE_SPLIT } from "@/lib/math/perp";
import { odds, usd } from "@/lib/format";
import { RESOLUTION_SHORT, span } from "@/lib/copy";

const MAX_Q = 160;
const MAX_URL = 96;
const SYMBOLS: Record<AssetId, string> = { 0: "SOL", 1: "BTC", 2: "ETH" };
const RESOLVE_IN = [
  { value: "1d", label: "1 day", sec: 86400 },
  { value: "3d", label: "3 days", sec: 3 * 86400 },
  { value: "1w", label: "1 week", sec: 7 * 86400 },
  { value: "custom", label: "Custom", sec: 0 },
] as const;
const CLOSE_BEFORE = [
  { value: 300, label: "5 min" },
  { value: 900, label: "15 min" },
  { value: 3600, label: "1 hour" },
] as const;

function toLocalInput(ts: number): string {
  const d = new Date(ts * 1000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
function fromLocalInput(v: string): number {
  const t = new Date(v).getTime();
  return Number.isFinite(t) ? Math.floor(t / 1000) : NaN;
}
function utc(ts: number): string {
  if (!Number.isFinite(ts)) return "—";
  const d = new Date(ts * 1000);
  return `${d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}, ${d.toISOString().slice(11, 16)} UTC`;
}

const inputCls =
  "h-10 w-full rounded-[12px] border border-line bg-raised px-3 text-sm text-ink outline-none placeholder:text-ink-3 focus-visible:border-line-2 aria-[invalid=true]:border-down";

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

/**
 * Propose an event. Listings are curated, so this validates the proposal, previews the market it would open,
 * explains what a creator earns and how the bond works, and stores the proposal for review (/api/proposals).
 * Nothing is sent on chain from here.
 */
export function CreateEvent() {
  const { snapshot, now } = useData();
  const acct = useActiveAccount();
  const { toast } = useToast();

  const [question, setQuestion] = useState("");
  const [category, setCategory] = useState(0);
  const [kind, setKind] = useState<"oracle" | "manual">("oracle");
  const [asset, setAsset] = useState<AssetId>(0);
  const [cmp, setCmp] = useState<"gte" | "lt">("gte");
  const [threshold, setThreshold] = useState("");
  const [source, setSource] = useState("");
  const [resolveIn, setResolveIn] = useState<(typeof RESOLVE_IN)[number]["value"]>("3d");
  const [customAt, setCustomAt] = useState("");
  const [closeBefore, setCloseBefore] = useState<number>(900);
  const [p0, setP0] = useState(0.5);
  const [note, setNote] = useState("");
  const [tried, setTried] = useState(false);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState<{ id: string } | null>(null);
  const [volume, setVolume] = useState("100000");

  const spot = snapshot?.oracles.find((o) => o.assetId === asset)?.price ?? null;
  const bond = snapshot?.config.bondUsdc ?? null;

  const preset = RESOLVE_IN.find((r) => r.value === resolveIn)!;
  const baseResolve = now ? Math.ceil((now + preset.sec) / 3600) * 3600 : NaN;
  const resolveTs = resolveIn === "custom" ? fromLocalInput(customAt) : baseResolve;
  const closeTs = Number.isFinite(resolveTs) ? resolveTs - closeBefore : NaN;
  const th = Number(threshold);

  const errors = useMemo(() => {
    const e: Record<string, string | null> = {};
    const q = question.trim();
    e.question = !q ? "Write the question traders will answer YES or NO." : q.length > MAX_Q ? `Keep it to ${MAX_Q} characters.` : !q.endsWith("?") ? "End the question with a question mark so it reads as YES or NO." : null;
    if (kind === "oracle") e.threshold = !threshold ? "Enter the price that decides the event." : !(th > 0) ? "Enter a price above zero." : null;
    const s = source.trim();
    e.source = !s ? "Link the page that will show the result." : s.length > MAX_URL ? `Keep the link under ${MAX_URL} characters.` : !/^https:\/\/\S+\.\S+/.test(s) ? "Use a full https:// link." : null;
    e.resolveAt = !Number.isFinite(resolveTs) ? "Pick when the event resolves." : resolveTs < now + 3600 ? "Pick a time at least an hour from now." : null;
    e.closeAt = Number.isFinite(closeTs) && closeTs < now + 1800 ? "Leave at least 30 minutes of trading." : null;
    return e;
  }, [question, kind, threshold, th, source, resolveTs, closeTs, now]);

  const valid = Object.values(errors).every((x) => !x);
  const show = (k: string) => (tried || touched[k] ? errors[k] : null);
  const touch = (k: string) => () => setTouched((t) => ({ ...t, [k]: true }));

  const volN = Math.max(0, Number(volume) || 0);
  const feesAtVol = (volN * TAKER_FEE_BPS) / 10_000;
  const creatorAtVol = feesAtVol * FEE_SPLIT.creator;

  const ruleText =
    kind === "oracle" ? (
      <>
        YES if {SYMBOLS[asset]} is {cmp === "gte" ? "at or above" : "below"} {th > 0 ? usd(th) : "the threshold"} at {utc(resolveTs)}, from <Term tip={RESOLUTION_SHORT}>Pyth</Term>.
      </>
    ) : (
      <>
        From your source, resolved by the <Term tip="During the beta, curated events like this are resolved by the If Only admin key, which is named on the event page.">If Only admin key</Term>.
      </>
    );

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (!valid) {
      toast({ tone: "error", title: "A few fields need attention", body: "Each one says what to change." });
      return;
    }
    setSending(true);
    try {
      const r = await fetch("/api/proposals", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          question: question.trim(),
          category,
          kind,
          asset,
          cmp,
          threshold: kind === "oracle" ? th : undefined,
          source: source.trim(),
          closeTs,
          resolveTs,
          p0,
          note: note.trim() || undefined,
          wallet: acct.address ?? undefined,
        }),
      });
      const j = (await r.json().catch(() => ({}))) as { id?: string; error?: string };
      if (!r.ok || !j.id) throw new Error(j.error ?? "The proposal could not be saved right now. Try again in a minute.");
      setSent({ id: j.id });
    } catch (x) {
      toast({ tone: "error", title: "The proposal did not go through", body: x instanceof Error ? x.message : "Try again in a minute." });
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:gap-10">
      {sent ? (
        <div className="rounded-[12px] border border-line bg-surface p-6 md:p-8" role="status">
          <svg width="40" height="28" viewBox="0 0 28 20" fill="none" aria-hidden="true">
            <path d="M2 10H10.5" stroke="var(--ink)" strokeWidth="1.6" strokeLinecap="round" />
            <path d="M10.5 10C16 10 16.5 3 25.5 3" stroke="var(--yes)" strokeWidth="1.6" strokeLinecap="round" />
            <path d="M10.5 10C16 10 16.5 17 25.5 17" stroke="var(--no)" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
          <h3 className="mt-5 text-lg font-semibold text-ink">Proposal received</h3>
          <p className="mt-2 max-w-[56ch] text-sm leading-[22px] text-ink-2">
            Saved for review as <span className="num font-mono text-ink">{sent.id}</span>. Nothing went on chain. If it lists, it gets its own page and its creator share starts then.
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            <Button
              variant="secondary"
              onClick={() => {
                setSent(null);
                setQuestion("");
                setThreshold("");
                setSource("");
                setNote("");
                setTried(false);
                setTouched({});
              }}
            >
              Propose another
            </Button>
          </div>
        </div>
      ) : (
        <form onSubmit={submit} noValidate className="rounded-[12px] border border-line bg-surface p-5 md:p-7" aria-label="Propose an event">
          <div className="grid gap-6">
            <Field
              label="Question"
              htmlFor="ce-q"
              error={show("question")}
              hint={
                <span className="num">
                  YES or NO, with a deadline. {question.length}/{MAX_Q}
                </span>
              }
            >
              <textarea
                id="ce-q"
                value={question}
                onChange={(e) => setQuestion(e.target.value.slice(0, MAX_Q + 20))}
                onBlur={touch("question")}
                rows={2}
                placeholder="Will SOL be at or above $80 at 16:00 UTC on Dec 31?"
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
                <div className="text-sm font-medium text-ink">How it resolves</div>
                <Segmented
                  className="mt-2"
                  label="How it resolves"
                  value={kind}
                  onChange={setKind}
                  options={[
                    { value: "oracle", label: "Price condition" },
                    { value: "manual", label: "Public source" },
                  ]}
                />
              </div>
            </div>

            {kind === "oracle" && (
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
            )}

            <Field label="Result source" htmlFor="ce-src" error={show("source")} hint="A public page that shows the outcome.">
              <input
                id="ce-src"
                type="url"
                value={source}
                onChange={(e) => setSource(e.target.value)}
                onBlur={touch("source")}
                placeholder={kind === "oracle" ? "https://pyth.network/price-feeds/crypto-sol-usd" : "https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm"}
                aria-invalid={!!show("source")}
                className={inputCls}
              />
            </Field>

            <div className="grid gap-6 sm:grid-cols-2">
              <div className="min-w-0">
                <div className="text-sm font-medium text-ink">Resolves in</div>
                <Segmented className="mt-2" label="Resolves in" size="sm" value={resolveIn} onChange={setResolveIn} options={RESOLVE_IN.map((r) => ({ value: r.value, label: r.label }))} />
                {resolveIn === "custom" && (
                  <input
                    aria-label="Resolution time, your local time"
                    type="datetime-local"
                    value={customAt || (now ? toLocalInput(Math.ceil((now + 2 * 86400) / 3600) * 3600) : "")}
                    onChange={(e) => setCustomAt(e.target.value)}
                    onBlur={touch("resolveAt")}
                    className={`${inputCls} num mt-2`}
                  />
                )}
                <p className={`mt-1.5 text-xs ${show("resolveAt") ? "text-down" : "text-ink-3"}`}>{show("resolveAt") ?? utc(resolveTs)}</p>
              </div>
              <div className="min-w-0">
                <div className="text-sm font-medium text-ink">Trading closes</div>
                <Segmented className="mt-2" label="Trading closes" size="sm" value={closeBefore} onChange={setCloseBefore} options={CLOSE_BEFORE.map((c) => ({ value: c.value, label: c.label }))} />
                <p className={`mt-1.5 text-xs ${errors.closeAt ? "text-down" : "text-ink-3"}`}>{errors.closeAt ?? `${span(closeBefore)} before resolution, ${utc(closeTs)}`}</p>
              </div>
            </div>

            <div className="grid gap-6 sm:grid-cols-2">
              <div>
                <div className="flex items-baseline justify-between">
                  <label htmlFor="ce-p0" className="text-sm font-medium text-ink">
                    <Term tip="Where you think the odds should open. House market makers quote from a published model, so treat this as your estimate.">Your odds of YES</Term>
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
              <Field label="Why this event (optional)" htmlFor="ce-note" hint="Who would trade it, and why now.">
                <textarea id="ce-note" value={note} onChange={(e) => setNote(e.target.value.slice(0, 500))} rows={2} className={`${inputCls} h-auto resize-none py-2.5 leading-[22px]`} />
              </Field>
            </div>
          </div>

          <div className="mt-8 flex flex-col gap-4 border-t border-line pt-6 sm:flex-row sm:items-center sm:justify-between">
            <p className="max-w-[46ch] text-xs leading-[18px] text-ink-3">For review only. No wallet, no payment, nothing on chain.</p>
            <Button type="submit" size="lg" loading={sending}>
              Send proposal
            </Button>
          </div>
        </form>
      )}

      <aside className="flex flex-col gap-6" aria-label="Preview">
        <div>
          <div className="text-sm font-medium text-ink">The market it would open</div>
          <div className="mt-3 rounded-[12px] border border-line bg-surface p-5">
            <div className="text-xs text-ink-3">{CATEGORIES[category]}</div>
            <div className={`mt-1.5 text-base leading-[24px] ${question.trim() ? "text-ink" : "text-ink-3"}`}>{question.trim() || "Your question appears here"}</div>
            <div className="num mt-5 mb-1.5 flex justify-between text-xs">
              <span className="text-yes">YES {odds(p0)}</span>
              <span className="text-no">NO {odds(1 - p0)}</span>
            </div>
            <OddsBar p={p0} thin />
            <p className="mt-4 text-sm text-ink-2">{ruleText}</p>
            <div className="mt-4 grid grid-cols-2 gap-3 text-xs">
              <div className="rounded-[8px] bg-yes-tint px-3 py-2">
                <div className="text-yes">YES world</div>
                <div className="mt-0.5 text-ink-2">Perps in YES$, up to 10x</div>
              </div>
              <div className="rounded-[8px] bg-no-tint px-3 py-2">
                <div className="text-no">NO world</div>
                <div className="mt-0.5 text-ink-2">Same perps, in NO$</div>
              </div>
            </div>
            <div className="num mt-4 flex flex-wrap gap-x-5 gap-y-1 text-xs text-ink-3">
              <span>Closes {utc(closeTs)}</span>
              <span>Resolves {utc(resolveTs)}</span>
            </div>
          </div>
        </div>

        <div className="rounded-[12px] border border-line p-5">
          <dl className="grid grid-cols-2 gap-4">
            <div>
              <dt className="text-xs text-ink-2">Creator share</dt>
              <dd className="display-num mt-1 text-[31px] text-ink">{Math.round(FEE_SPLIT.creator * 100)}%</dd>
              <dd className="mt-0.5 text-xs text-ink-3">of the event&apos;s fees</dd>
            </div>
            <div>
              <dt className="text-xs text-ink-2">
                <Term tip="Read from the Config account. The admin can slash it while the event is open and for 24 hours after it resolves.">Public creator bond</Term>
              </dt>
              <dd className="display-num mt-1 text-[31px] text-ink">{bond != null ? usd(bond, 0) : "—"}</dd>
              <dd className="mt-0.5 text-xs text-ink-3">slashable for 24 h</dd>
            </div>
          </dl>
          <p className="num mt-4 text-xs leading-[18px] text-ink-3">
            {TAKER_FEE_BPS} bps per branch trade, {SWAP_FEE_BPS}–90 bps per odds trade. Only the world that happens pays out.
          </p>
          <label htmlFor="ce-vol" className="mt-4 block text-xs text-ink-2">
            Try a branch trading volume
          </label>
          <div className="mt-1.5 flex flex-wrap items-center gap-3">
            <input id="ce-vol" inputMode="numeric" value={volume} onChange={(e) => setVolume(e.target.value.replace(/[^0-9]/g, ""))} className={`${inputCls} num max-w-[160px]`} />
            <span className="num text-sm text-ink-2">
              {usd(feesAtVol, 2)} in fees, <span className="font-medium text-ink">{usd(creatorAtVol, 2)}</span> to you
            </span>
          </div>
          <details className="mt-4 border-t border-line pt-3">
            <summary className="cursor-pointer text-xs text-ink-2 hover:text-ink">Why listings are curated</summary>
            <p className="mt-2 text-xs leading-[18px] text-ink-2">
              In the program, a public creator funds the pool and allocation from their own USDC (the World Vault puts in nothing), a manual event names an allowlisted resolver, and the creator posts the bond. Public creation is
              off on devnet, so events list by curation and proposals are reviewed.
            </p>
          </details>
        </div>
      </aside>
    </div>
  );
}
