"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Transaction } from "@solana/web3.js";
import { useConnection } from "@solana/wallet-adapter-react";
import { setActivePreference, useActiveAccount, usePractice } from "@/components/wallet/WalletProviders";
import { explorerTx } from "@/components/ui/Toast";
import { Spinner } from "@/components/ui/primitives";
import { refreshUserState, useUserState } from "@/lib/tx/useTrader";
import { explainError } from "@/lib/tx/errors";
import { blinkPageUrl, shareBlink, solanaActionUrl, type BlinkLinkParams } from "@/lib/blink";
import { shortAddr } from "@/lib/format";

/** The Solana Actions GET response, as /api/actions/trade returns it. */
export interface ActionParameter {
  type?: string;
  name: string;
  label?: string;
  required?: boolean;
  min?: number;
  max?: number;
  options?: { label: string; value: string; selected?: boolean }[];
}
export interface LinkedAction {
  type?: string;
  label: string;
  href: string;
  parameters?: ActionParameter[];
}
export interface ActionGet {
  type?: string;
  icon?: string;
  title?: string;
  description?: string;
  label?: string;
  disabled?: boolean;
  error?: { message: string };
  links?: { actions: LinkedAction[] };
  /** set by the API on errors */
  message?: string;
}

type Stage =
  | { k: "idle" }
  | { k: "build"; label: string }
  | { k: "sign"; label: string }
  | { k: "send"; label: string }
  | { k: "done"; sig: string; message: string; ms: number }
  | { k: "cancelled" }
  | { k: "error"; message: string };

const REJECTED = /User rejected|rejected the request|declined|cancel|denied|aborted|closed the (popup|window)|4001/i;

/** The action hrefs are absolute URLs on whichever host served the GET; post to the same path on this origin. */
function samePath(href: string): string {
  try {
    const u = new URL(href, window.location.origin);
    return `${u.pathname}${u.search}`;
  } catch {
    return href;
  }
}

function fill(href: string, values: Record<string, string>): string {
  return href.replace(/\{(\w+)\}/g, (_, k: string) => encodeURIComponent(values[k] ?? ""));
}

function initialValues(a: LinkedAction): Record<string, string> {
  const v: Record<string, string> = {};
  for (const p of a.parameters ?? []) {
    if (p.options?.length) v[p.name] = (p.options.find((o) => o.selected) ?? p.options[0]).value;
    else if (p.type === "number") v[p.name] = p.name === "usd" ? "50" : "";
    else v[p.name] = "";
  }
  return v;
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

/** Tone of a button from its label: "… if YES" in the YES world's colour, "… if NO" in the NO world's. */
function tone(label: string, href = ""): "yes" | "no" | "plain" {
  if (/\bif YES\b/i.test(label) || /[?&]world=yes\b/.test(href)) return "yes";
  if (/\bif NO\b/i.test(label) || /[?&]world=no\b/.test(href)) return "no";
  return "plain";
}

const TONE_CLS = {
  yes: "bg-yes text-[color:var(--on-yes)] hover:opacity-90",
  no: "bg-no text-[color:var(--on-no)] hover:opacity-90",
  plain: "bg-ink text-bg hover:bg-[color:color-mix(in_srgb,var(--ink)_88%,var(--bg))]",
};
const BTN =
  "inline-flex h-11 w-full items-center justify-center gap-2 rounded-[8px] px-4 text-sm font-semibold transition-[opacity,background-color,transform] duration-150 active:translate-y-px disabled:cursor-not-allowed disabled:opacity-45";

export function BlinkCard({ initial, query, eventId }: { initial: ActionGet; query: string; eventId: number }) {
  const [action, setAction] = useState<ActionGet>(initial);
  const [stage, setStage] = useState<Stage>({ k: "idle" });
  const [note, setNote] = useState<string | null>(null);
  const acct = useActiveAccount();
  const practice = usePractice();
  const { connection } = useConnection();
  const busy = stage.k === "build" || stage.k === "sign" || stage.k === "send";
  const pendingHref = useRef<string | null>(null);
  // the wallet button funds an empty wallet with practice USDC once per session; a trade waits for that to land
  // instead of racing it (the Blink would otherwise try to mint into the same wallet within the faucet's limit)
  const user = useUserState();
  const funds = useRef({ usdc: 0, loading: true });
  useEffect(() => {
    funds.current = { usdc: user.usdc, loading: user.loading };
  }, [user.usdc, user.loading]);
  const waitForFunds = useCallback(async (owner: string, need: number) => {
    const t0 = Date.now();
    for (;;) {
      const f = funds.current;
      if (!f.loading && f.usdc >= need) return;
      const funding = sessionStorage.getItem(`ifonly.funded.${owner}`) !== null;
      if (!f.loading && !funding && Date.now() - t0 > 2500) return; // no faucet run coming: the Blink mints itself
      if (Date.now() - t0 > 12_000) return;
      await new Promise((r) => setTimeout(r, 400));
    }
  }, []);

  // keep the odds and prices in the description current while the page is open
  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState === "hidden") return;
      fetch(`/api/actions/trade?${query}`, { cache: "no-store" })
        .then((r) => (r.ok ? (r.json() as Promise<ActionGet>) : null))
        .then((j) => j && j.title && setAction(j))
        .catch(() => {});
    }, 30_000);
    return () => clearInterval(t);
  }, [query]);

  const run = useCallback(
    async (href: string, label: string) => {
      if (!acct.address || !acct.signTransaction) {
        pendingHref.current = href;
        setNote("Pick a wallet below first: the practice wallet takes one tap and needs no SOL. Your trade starts as soon as it is ready.");
        return;
      }
      setNote(null);
      const t0 = performance.now();
      const who = acct.kind === "wallet" ? acct.label : "the practice wallet";
      try {
        setStage({ k: "build", label });
        const need = Number(new URL(href, window.location.origin).searchParams.get("usd")) || 0;
        await waitForFunds(acct.address, need);
        const res = await fetch(samePath(href), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ account: acct.address }) });
        const j = (await res.json().catch(() => ({}))) as { transaction?: string; message?: string };
        if (!res.ok || !j.transaction) throw new Error(j.message || "Could not build this trade right now. Try again.");
        const tx = Transaction.from(base64ToBytes(j.transaction));

        setStage({ k: "sign", label: acct.kind === "wallet" ? `Approve in ${acct.label}…` : "Signing with the practice wallet…" });
        let signed: Transaction;
        try {
          signed = await acct.signTransaction(tx);
        } catch (e) {
          const text = e instanceof Error ? `${e.name} ${e.message}` : String(e);
          if (REJECTED.test(text) || /WalletSignTransactionError/.test(text)) {
            setStage({ k: "cancelled" });
            return;
          }
          throw new Error(`${who} could not sign this transaction. Nothing was sent.`);
        }

        setStage({ k: "send", label: "Confirming on Solana…" });
        const raw = signed.serialize({ requireAllSignatures: false, verifySignatures: false });
        // sent by the site (only transactions our relayer signed), since the RPC proxy only reads
        const sres = await fetch("/api/actions/send", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ transaction: bytesToBase64(raw) }) });
        const sj = (await sres.json().catch(() => ({}))) as { signature?: string; error?: string };
        if (!sres.ok || !sj.signature) throw new Error(sj.error || "Devnet did not take this transaction. Try again.");
        const sig = sj.signature;
        const deadline = Date.now() + 60_000;
        for (;;) {
          const { value } = await connection.getSignatureStatuses([sig]);
          const s = value[0];
          if (s?.err) throw new Error(explainError(JSON.stringify(s.err)));
          if (s && (s.confirmationStatus === "confirmed" || s.confirmationStatus === "finalized")) break;
          if (Date.now() > deadline) throw new Error("Devnet has not confirmed this yet. Check the explorer in a minute before trying again.");
          await new Promise((r) => setTimeout(r, 800));
        }
        setStage({ k: "done", sig, message: j.message ?? "Your trade landed.", ms: performance.now() - t0 });
        refreshUserState();
        window.dispatchEvent(new CustomEvent("ifonly:ledger"));
      } catch (e) {
        setStage({ k: "error", message: e instanceof Error && e.message ? explainError(e) : "Something went wrong. Try again." });
      }
    },
    [acct, connection, waitForFunds],
  );

  // a tap on a trade button before any wallet existed runs once the practice wallet is made
  useEffect(() => {
    if (acct.address && pendingHref.current) {
      const h = pendingHref.current;
      pendingHref.current = null;
      run(h, "Trade");
    }
  }, [acct.address, run]);

  const actions = action.links?.actions ?? [];
  const plain = actions.filter((a) => !a.parameters?.length);
  const forms = actions.filter((a) => a.parameters?.length);
  const disabled = !!action.disabled || !actions.length;
  const errorMsg = action.error?.message ?? (!action.title ? (action.message ?? "This Blink could not be loaded.") : null);

  return (
    <article className="overflow-hidden rounded-[12px] border border-line bg-surface shadow-[0_40px_80px_-48px_rgb(2_4_14/0.65)]">
      {/* the Action's image: the If Only mark between the two worlds' light */}
      <div className="relative flex h-[148px] items-center justify-center overflow-hidden border-b border-line md:h-[168px]">
        <div
          aria-hidden="true"
          className="absolute inset-0"
          style={{ background: "radial-gradient(60% 90% at 0% 50%, var(--yes-glow), transparent 72%), radial-gradient(60% 90% at 100% 50%, var(--no-glow), transparent 72%)" }}
        />
        <span aria-hidden="true" className="absolute inset-y-6 left-1/2 w-px -translate-x-1/2 bg-[color:color-mix(in_srgb,var(--ink)_45%,transparent)]" />
        {action.icon ? (
          // the Action's own icon URL; plain img keeps it exactly what Blink clients render
          // eslint-disable-next-line @next/next/no-img-element
          <img src={action.icon} alt="" width={72} height={72} className="relative h-[72px] w-[72px] rounded-[12px] shadow-[0_12px_32px_-12px_rgb(2_4_14/0.6)]" />
        ) : null}
      </div>

      <div className="p-5 md:p-6">
        <div className="flex items-center gap-2 text-xs text-ink-3">
          <span className="text-ink-2">ifonlymarkets.xyz</span>
          <span aria-hidden="true">·</span>
          <span>Solana Action</span>
          <span aria-hidden="true">·</span>
          <span className="inline-flex items-center gap-1.5">
            <span className="live-dot" aria-hidden="true" />
            devnet
          </span>
        </div>
        <h2 className="mt-3 text-xl leading-[28px] font-semibold text-pretty text-ink">{action.title ?? `Event ${eventId}`}</h2>
        {action.description ? <p className="mt-2 text-sm leading-[22px] text-pretty text-ink-2">{action.description}</p> : null}

        {errorMsg ? (
          <div className="mt-5 rounded-[8px] border border-line-2 bg-raised px-4 py-3 text-sm text-ink-2">
            {errorMsg}{" "}
            <Link href="/events" className="text-ink underline decoration-[color:var(--line-2)] underline-offset-4">
              See the open events
            </Link>
          </div>
        ) : null}

        {!errorMsg || actions.length ? (
          <div className="mt-5 flex flex-col gap-3">
            {plain.length ? (
              <div className={`grid gap-2 ${plain.length > 1 ? "sm:grid-cols-2" : ""}`}>
                {plain.map((a) => (
                  <button key={a.href} type="button" disabled={disabled || busy} onClick={() => run(a.href, a.label)} className={`${BTN} ${TONE_CLS[tone(a.label, a.href)]}`}>
                    {a.label}
                  </button>
                ))}
              </div>
            ) : null}
            {forms.map((a) => (
              <ParamForm key={a.href} action={a} disabled={disabled || busy} onRun={(href) => run(href, a.label)} />
            ))}
          </div>
        ) : null}

        <StageLine stage={stage} eventId={eventId} onReset={() => setStage({ k: "idle" })} />
        {note ? <p className="mt-3 text-sm text-ink-2">{note}</p> : null}

        {/* who signs */}
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4 text-sm">
          {acct.address ? (
            <>
              <span className="min-w-0 text-ink-2">
                Signing as <span className="text-ink">{acct.label}</span> <span className="num text-ink-3">{shortAddr(acct.address)}</span>
              </span>
              <button type="button" onClick={() => window.dispatchEvent(new Event("ifonly:open-wallet"))} className="text-ink underline decoration-[color:var(--line-2)] underline-offset-4 hover:decoration-[color:var(--ink-2)]">
                Change wallet
              </button>
            </>
          ) : (
            <>
              <span className="text-ink-2">No SOL needed: our relayer pays the fee.</span>
              <span className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={!practice.ready}
                  onClick={() => {
                    practice.create();
                    setActivePreference("practice");
                    setNote(null);
                  }}
                  className="inline-flex h-8 items-center rounded-[8px] bg-ink px-3 text-sm font-semibold text-bg hover:bg-[color:color-mix(in_srgb,var(--ink)_88%,var(--bg))] disabled:opacity-45"
                >
                  Start with a practice wallet
                </button>
                <button
                  type="button"
                  onClick={() => window.dispatchEvent(new Event("ifonly:open-wallet"))}
                  className="inline-flex h-8 items-center rounded-[8px] px-3 text-sm font-semibold text-ink shadow-[inset_0_0_0_1px_var(--line-2)] hover:shadow-[inset_0_0_0_1px_var(--ink-3)]"
                >
                  Connect Solflare
                </button>
              </span>
            </>
          )}
        </div>
      </div>
    </article>
  );
}

function ParamForm({ action, disabled, onRun }: { action: LinkedAction; disabled: boolean; onRun: (href: string) => void }) {
  const [values, setValues] = useState<Record<string, string>>(() => initialValues(action));
  const [err, setErr] = useState<string | null>(null);
  const set = (k: string, v: string) => setValues((x) => ({ ...x, [k]: v }));
  const params = action.parameters ?? [];

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    for (const p of params) {
      const v = values[p.name] ?? "";
      if (p.required && !v) return setErr(`Fill in ${p.label ?? p.name}.`);
      if (p.type === "number") {
        const n = Number(v);
        if (!Number.isFinite(n) || (p.min !== undefined && n < p.min) || (p.max !== undefined && n > p.max))
          return setErr(`${p.label ?? p.name}: enter a number${p.min !== undefined && p.max !== undefined ? ` from ${p.min} to ${p.max}` : ""}.`);
      }
    }
    setErr(null);
    onRun(fill(action.href, values));
  };

  const worldSel = values.world;
  const btnTone = worldSel === "yes" ? "yes" : worldSel === "no" ? "no" : tone(action.label);

  return (
    <form onSubmit={submit} className="rounded-[12px] border border-line bg-[color:color-mix(in_srgb,var(--raised)_55%,transparent)] p-3">
      <div className="flex flex-col gap-3">
        {params.map((p) =>
          p.options?.length ? (
            <fieldset key={p.name} className="min-w-0">
              <legend className="mb-1.5 text-xs text-ink-3">{p.label ?? p.name}</legend>
              <div className="flex gap-1 rounded-[8px] bg-bg p-1 shadow-[inset_0_0_0_1px_var(--line)]">
                {p.options.map((o) => {
                  const on = values[p.name] === o.value;
                  const w = p.name === "world" ? (o.value === "yes" ? "text-yes-ink" : "text-no-ink") : "text-ink";
                  return (
                    <button
                      key={o.value}
                      type="button"
                      aria-pressed={on}
                      onClick={() => set(p.name, o.value)}
                      className={`h-9 flex-1 rounded-[8px] text-sm font-medium transition-colors ${on ? `bg-raised shadow-[inset_0_0_0_1px_var(--line-2)] ${w}` : "text-ink-2 hover:text-ink"}`}
                    >
                      {o.label}
                    </button>
                  );
                })}
              </div>
            </fieldset>
          ) : (
            <label key={p.name} className="block">
              <span className="mb-1.5 block text-xs text-ink-3">{p.label ?? p.name}</span>
              <span className="flex h-11 items-center gap-1 rounded-[8px] bg-bg px-3 shadow-[inset_0_0_0_1px_var(--line-2)] focus-within:shadow-[inset_0_0_0_1px_var(--ink-3)]">
                {p.name === "usd" ? <span className="text-ink-3">$</span> : null}
                <input
                  inputMode={p.type === "number" ? "decimal" : undefined}
                  type={p.type === "number" ? "number" : "text"}
                  min={p.min}
                  max={p.max}
                  step="any"
                  required={p.required}
                  value={values[p.name] ?? ""}
                  onChange={(e) => set(p.name, e.target.value)}
                  className="num w-full min-w-0 bg-transparent text-base text-ink outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
                />
              </span>
            </label>
          ),
        )}
        <button type="submit" disabled={disabled} className={`${BTN} ${TONE_CLS[btnTone]}`}>
          {action.label === "Trade" && values.world && values.side ? `${values.side === "short" ? "Short" : "Long"} if ${values.world === "no" ? "NO" : "YES"}${values.usd ? ` · $${values.usd}` : ""}` : action.label}
        </button>
        {err ? <p className="text-sm text-ink-2">{err}</p> : null}
      </div>
    </form>
  );
}

function StageLine({ stage, eventId, onReset }: { stage: Stage; eventId: number; onReset: () => void }) {
  if (stage.k === "idle") return null;
  if (stage.k === "build" || stage.k === "sign" || stage.k === "send") {
    const steps = ["build", "sign", "send"] as const;
    const at = steps.indexOf(stage.k);
    const text = stage.k === "build" ? "Building the transaction…" : stage.label;
    return (
      <div role="status" aria-live="polite" className="mt-4 rounded-[8px] border border-line bg-raised px-4 py-3">
        <div className="flex items-center gap-2 text-sm text-ink">
          <Spinner />
          {text}
        </div>
        <div className="mt-3 grid grid-cols-3 gap-1.5" aria-hidden="true">
          {steps.map((s, i) => (
            <span key={s} className={`h-1 rounded-full ${i <= at ? "bg-ink" : "bg-line-2"}`} />
          ))}
        </div>
        <div className="mt-1.5 grid grid-cols-3 gap-1.5 text-xs text-ink-3" aria-hidden="true">
          <span>Build</span>
          <span>Sign</span>
          <span>Confirm</span>
        </div>
      </div>
    );
  }
  if (stage.k === "done")
    return (
      <div role="status" aria-live="polite" className="mt-4 rounded-[8px] border border-[color:color-mix(in_srgb,var(--up)_45%,var(--line))] bg-[color:color-mix(in_srgb,var(--up)_8%,transparent)] px-4 py-3">
        <div className="text-sm font-semibold text-ink">
          Landed on devnet <span className="num font-normal text-ink-2">in {(stage.ms / 1000).toFixed(1)} s</span>
        </div>
        <p className="mt-1 text-sm text-ink-2">{stage.message}</p>
        <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm">
          <a href={explorerTx(stage.sig)} target="_blank" rel="noreferrer" className="text-ink underline decoration-[color:var(--line-2)] underline-offset-4 hover:decoration-[color:var(--ink-2)]">
            View on Explorer
          </a>
          <Link href={`/trade/${eventId}`} className="text-ink underline decoration-[color:var(--line-2)] underline-offset-4 hover:decoration-[color:var(--ink-2)]">
            See the position
          </Link>
          <button type="button" onClick={onReset} className="text-ink-2 hover:text-ink">
            Trade again
          </button>
        </div>
      </div>
    );
  if (stage.k === "cancelled")
    return (
      <p role="status" className="mt-4 rounded-[8px] border border-line bg-raised px-4 py-3 text-sm text-ink-2">
        Cancelled in your wallet. Nothing was sent.
      </p>
    );
  return (
    <div role="alert" className="mt-4 rounded-[8px] border border-[color:color-mix(in_srgb,var(--down)_45%,var(--line))] bg-[color:color-mix(in_srgb,var(--down)_7%,transparent)] px-4 py-3 text-sm">
      <div className="font-semibold text-ink">That did not go through</div>
      <p className="mt-1 text-ink-2">{stage.message}</p>
    </div>
  );
}

/** "Copy Action URL" and "Share this Blink", for the page around the card. */
export function BlinkLinks({ params, title }: { params: BlinkLinkParams; title: string }) {
  const [msg, setMsg] = useState<string | null>(null);
  const flash = (m: string) => {
    setMsg(m);
    setTimeout(() => setMsg(null), 2400);
  };
  const linkCls = "text-ink underline decoration-[color:var(--line-2)] underline-offset-4 hover:decoration-[color:var(--ink-2)]";
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
      <button
        type="button"
        className={linkCls}
        onClick={async () => {
          const r = await shareBlink(blinkPageUrl(params, window.location.origin), title);
          if (r === "copied") flash("Blink link copied");
          else if (r === "shared") flash("Shared");
        }}
      >
        Share this Blink
      </button>
      <button
        type="button"
        className={linkCls}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(solanaActionUrl(params, window.location.origin));
            flash("Action URL copied");
          } catch {
            flash("Copy is blocked in this browser");
          }
        }}
      >
        Copy Action URL
      </button>
      <Link href={`/trade/${params.eventId}`} className={linkCls}>
        Open the full trade page
      </Link>
      <span aria-live="polite" className="text-ink-3">
        {msg}
      </span>
    </div>
  );
}
