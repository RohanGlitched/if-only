"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useData } from "@/components/data/DataProvider";
import { useActiveAccount } from "@/components/wallet/WalletProviders";
import { useToast } from "@/components/ui/Toast";
import { useUserState } from "@/lib/tx/useTrader";
import { Button, EmptyState, Segmented, Term } from "@/components/ui/primitives";
import { compactUsd, odds, pct, signedUsd, usd } from "@/lib/format";
import { Figures, PageHeader, PageShell, PreviewNote, Section, TableSkeleton } from "../common";
import { LABEL, TIP, useProof } from "@/lib/proof";
import { HOUSE_MM } from "@/lib/site";
import { explorerTx } from "@/components/ui/Toast";
import { readLp, vaultAction, type LpState } from "./vaultTx";
import { useCallback, useEffect } from "react";

const TIPS = {
  tvl: "All practice USDC the vault holds: the free part plus what is allocated to open events.",
  share: "What one vault share is worth: total value divided by shares. It rises as the vault books fees.",
  free: "USDC not tied to any event. Withdrawals are paid from this part.",
  allocated: "USDC the vault put into events so it can take the other side of trades in both worlds.",
  realised:
    "The vault's 70% of the fees of events that have landed. The program's fees_earned counters hold all fees of landed events (vault, protocol and creator), so this shows 70% of them.",
  pnl: "For landed events: what the vault got back minus what it put in. It already includes the vault's fees, traders' profits and losses against it, and what the odds pool paid to traders who moved the odds.",
  vbal: "The vault's conditional dollars inside the event, one balance per world.",
  value: "What the vault's stake in the event is worth today: p times its YES-world balance plus (1 − p) times its NO-world balance.",
};

export function VaultPage() {
  const { snapshot, views } = useData();
  const v = snapshot?.vault;
  const tvl = v ? v.freeUsdc + v.allocated : null;
  const sharePrice = v && v.totalShares > 0 ? (v.freeUsdc + v.allocated) / v.totalShares : null;

  const rows = useMemo(
    () =>
      views
        .filter((x) => x.event.status !== "landed")
        .map((x) => {
          const [y, n] = x.event.ledgers.vaultBal;
          const reality = x.event.id === 0;
          const open = x.event.status === "open";
          const p = reality ? 1 : open ? (x.pAmm ?? 0.5) : x.event.outcome === 0 ? 1 : 0;
          return { x, y, n, p, value: reality ? y : p * y + (1 - p) * n, reality, open };
        })
        .sort((a, b) => Number(b.reality) - Number(a.reality) || b.value - a.value),
    [views],
  );

  const proof = useProof();
  const vaultPct = (snapshot?.config.feeSplit.vault ?? 70) / 100;

  return (
    <PageShell>
      <PageHeader
        title="World Vault"
        lede="The vault is the other side of every branch perp, in both worlds of every event, and it seeds every odds pool. Liquidity providers deposit practice USDC, receive shares and earn 70% of all fees."
      />

      <div className="mt-10">
        {!v ? (
          <div className="skeleton h-[184px] rounded-[14px]" />
        ) : (
          <Figures
            cols={4}
            items={[
              { label: <Term tip={TIPS.tvl}>Total value</Term>, value: <span className="num">{compactUsd(tvl)}</span>, sub: `${v.totalShares.toLocaleString("en-US", { notation: "compact", maximumFractionDigits: 2 })} shares` },
              { label: <Term tip={TIPS.share}>Share price</Term>, value: <span className="num">{sharePrice != null ? `$${sharePrice.toFixed(4)}` : "—"}</span>, sub: "Book value per share" },
              { label: <Term tip={TIPS.free}>Free USDC</Term>, value: <span className="num">{compactUsd(v.freeUsdc)}</span>, sub: tvl ? `${pct(v.freeUsdc / tvl, 0)} of total` : undefined },
              { label: <Term tip={TIPS.allocated}>Allocated to events</Term>, value: <span className="num">{compactUsd(v.allocated)}</span>, sub: tvl ? `${pct(v.allocated / tvl, 0)} of total` : undefined },
              { label: <Term tip={TIP.vault}>{LABEL.vault}</Term>, value: <span className="num">{proof ? usd(proof.fees.vault, 2) : "—"}</span>, sub: "70%, odds-weighted" },
              {
                label: <Term tip={TIPS.realised}>Fees realised</Term>,
                value: <span className="num">{usd((v.feesEarnedYes + v.feesEarnedNo) * vaultPct, 2)}</span>,
                sub: "70% of landed events",
              },
              {
                label: <Term tip={TIPS.pnl}>Result of landed events</Term>,
                value: <span className={`num ${v.pnlRealized >= 0 ? "text-ink" : "text-down"}`}>{signedUsd(v.pnlRealized, 2)}</span>,
                sub: "Fees in, profits out",
              },
              { label: "Events landed", value: <span className="num">{proof ? proof.landed : "—"}</span>, sub: proof ? `${proof.open} open now` : undefined },
            ]}
          />
        )}
        <PreviewNote />
        {v && v.pnlRealized < 0 && (
          <p className="mt-4 max-w-[860px] text-sm leading-[22px] text-ink-2">
            <span className="text-ink">Reading this figure.</span> The vault takes the other side of every trade and seeds every odds pool. On landed events, traders&apos; winning positions and traders who moved the odds
            toward the outcome took out {usd(Math.abs(v.pnlRealized), 2)} more than the fees paid in. That is the price of always quoting; fees on open events and in Reality are not in this figure yet.
          </p>
        )}
        <p className="mt-3 text-xs text-ink-3">{HOUSE_MM}</p>
      </div>

      <div className="mt-16 grid gap-10 md:mt-24 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:gap-12">
        <div>
          <h2 className="display text-xl text-ink md:text-[25px] md:leading-[32px]">How the vault earns</h2>
          <div className="mt-5 flex flex-col gap-5 text-sm leading-[22px] text-ink-2 md:text-base md:leading-[26px]">
            <p>
              When an event opens, the vault allocates USDC into it. Like any trader&apos;s dollar, each allocated dollar becomes one YES$ and one NO$, so the vault can take the other side of trades in both worlds with the same capital.
            </p>
            <p>
              Every taker fee, odds-pool fee and landing fee is split three ways: 70% to the vault, 20% to the protocol and 10% to the event&apos;s creator. Fees are booked in the world where they were paid. When the event resolves, the winning world&apos;s fees become real and the vault reclaims its winning-world balance.
            </p>
            <p>
              The odds pool is seeded from the vault too. As resolution nears the pool thins out on its own, and the released dollars flow back to the vault.
            </p>
          </div>
          {v && tvl ? <AllocationBar free={v.freeUsdc} allocated={v.allocated} /> : null}
        </div>
        <DepositPanel sharePrice={sharePrice} />
      </div>

      <Section
        id="allocations"
        title="Allocations by event"
        lede="The vault's balance in each world of each event, and what that stake is worth at today's odds."
      >
        <div className="overflow-hidden rounded-[14px] border border-line bg-surface">
          <div className="hidden grid-cols-[minmax(0,1fr)_120px_120px_90px_130px] gap-6 border-b border-line px-6 py-3 text-xs text-ink-2 md:grid">
            <span>Event</span>
            <span className="text-right">
              <Term tip={TIPS.vbal}>In YES world</Term>
            </span>
            <span className="text-right">In NO world</span>
            <span className="text-right">Odds of YES</span>
            <span className="text-right">
              <Term tip={TIPS.value}>Value today</Term>
            </span>
          </div>
          {!snapshot ? (
            <TableSkeleton rows={5} />
          ) : rows.length === 0 ? (
            <EmptyState title="No allocations yet" body="The vault allocates to each event when it is listed." />
          ) : (
            <ul>
              {rows.map((r) => (
                <li key={r.x.event.id} className="border-b border-line last:border-b-0">
                  <Link
                    href={`/trade/${r.x.event.id}`}
                    className="grid gap-3 px-5 py-4 transition-colors hover:bg-raised/60 md:grid-cols-[minmax(0,1fr)_120px_120px_90px_130px] md:items-center md:gap-6 md:px-6"
                  >
                    <div className="min-w-0">
                      <div className="text-sm text-ink md:truncate">{r.reality ? "Reality perps" : r.x.event.question}</div>
                      <div className="mt-0.5 text-xs text-ink-3">
                        {r.reality ? "Counterparty to plain perps" : r.open ? "Open" : r.x.event.outcome === 0 ? "Resolved YES, reclaiming" : "Resolved NO, reclaiming"}
                      </div>
                    </div>
                    <div className="num grid grid-cols-4 gap-3 text-sm md:contents">
                      <Cell label="YES world" v={usd(r.y, 0)} dim={!r.reality && !r.open && r.x.event.outcome !== 0} />
                      <Cell label="NO world" v={r.reality ? "—" : usd(r.n, 0)} dim={!r.open && r.x.event.outcome !== 1} />
                      <Cell label="Odds" v={r.reality ? "—" : r.open ? odds(r.p) : r.p === 1 ? "YES" : "NO"} />
                      <Cell label="Value" v={usd(r.value, 0)} strong />
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Section>

      <Section id="risks" title="Risks and limits" lede="What a vault deposit is exposed to, in plain words.">
        <dl className="grid gap-px overflow-hidden rounded-[14px] border border-line bg-line md:grid-cols-2">
          {[
            ["Traders can win", "The vault is the counterparty to every position. When traders profit in the world that happens, the vault pays them from its balance in that world."],
            ["Allocations are locked per event", "Dollars allocated to an event return to the free balance when the event lands. From resolution until then, the event's expected result is already counted in the share price."],
            ["Withdrawals use free USDC", "You can withdraw shares against the free part of the vault. If most of the vault is allocated, a withdrawal can wait for the next events to land."],
            ["The odds pools cost something", "The vault seeds every odds pool. Traders who move the odds toward the real outcome are paid from those reserves, the usual cost of always quoting. Fees are meant to cover it over many events."],
            ["Who holds the keys", "On devnet one admin key resolves the Fed and CPI events, sets parameters and holds the program's upgrade authority. Price events resolve from Pyth with no resolver. The mainnet plan is a multisig with a timelock."],
            ["Guards on every trade", "Each world caps how far its price can move from spot (15%), and trades that would leave the vault short of what it owes in a world are refused."],
          ].map(([t, b]) => (
            <div key={t} className="bg-surface p-6">
              <dt className="text-base font-semibold text-ink">{t}</dt>
              <dd className="mt-2 text-sm leading-[22px] text-ink-2">{b}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-4 text-xs text-ink-3">If Only runs on Solana devnet with practice USDC. Nothing here has cash value.</p>
      </Section>
    </PageShell>
  );
}

function Cell({ label, v, strong, dim }: { label: string; v: string; strong?: boolean; dim?: boolean }) {
  return (
    <div className="min-w-0 md:text-right">
      <div className="text-xs text-ink-3 md:hidden">{label}</div>
      <div className={`truncate ${strong ? "font-semibold text-ink" : dim ? "text-ink-3" : "text-ink"}`}>{v}</div>
    </div>
  );
}

function AllocationBar({ free, allocated }: { free: number; allocated: number }) {
  const total = free + allocated;
  const a = total > 0 ? allocated / total : 0;
  return (
    <figure className="mt-8" aria-label={`Allocated ${pct(a, 0)}, free ${pct(1 - a, 0)}`}>
      <div className="flex h-2 w-full gap-[2px] overflow-hidden rounded-full">
        <span className="h-full rounded-full bg-ink" style={{ width: `${a * 100}%` }} />
        <span className="h-full flex-1 rounded-full bg-line-2" />
      </div>
      <figcaption className="num mt-3 flex justify-between text-xs text-ink-2">
        <span className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-ink" aria-hidden="true" />
          Allocated {compactUsd(allocated)}
        </span>
        <span className="flex items-center gap-2">
          Free {compactUsd(free)}
          <span className="h-2 w-2 rounded-full bg-line-2" aria-hidden="true" />
        </span>
      </figcaption>
    </figure>
  );
}

function DepositPanel({ sharePrice }: { sharePrice: number | null }) {
  const { mode, snapshot, refresh } = useData();
  const acct = useActiveAccount();
  const { usdc } = useUserState();
  const { toast, update } = useToast();
  const [side, setSide] = useState<"deposit" | "withdraw">("deposit");
  const [amount, setAmount] = useState("");
  const [lp, setLp] = useState<LpState | null>(null);
  const [busy, setBusy] = useState(false);
  const n = Number(amount) || 0;
  const live = mode === "chain";

  const loadLp = useCallback(() => {
    if (!acct.address || !live) return;
    readLp(acct.address)
      .then(setLp)
      .catch(() => setLp((x) => x ?? { shares: 0, lastDepositTs: null }));
  }, [acct.address, live]);
  useEffect(() => {
    loadLp();
  }, [loadLp]);

  const myShares = lp?.shares ?? 0;
  const lockLeft = lp?.lastDepositTs ? lp.lastDepositTs + 3600 - Math.floor(Date.now() / 1000) : 0;
  const shares = sharePrice ? n / sharePrice : 0;
  const freeVault = snapshot?.vault.freeUsdc ?? 0;
  const err =
    side === "deposit"
      ? acct.address && n > usdc
        ? `You have ${usd(usdc, 2)} practice USDC.`
        : null
      : n > myShares + 1e-9
        ? myShares > 0
          ? `You hold ${myShares.toLocaleString("en-US", { maximumFractionDigits: 4 })} shares.`
          : "You have no vault shares yet. Deposit first."
        : lockLeft > 0 && n > 0
          ? `Deposits unlock an hour after they land, in about ${Math.ceil(lockLeft / 60)} minutes.`
          : sharePrice && n * sharePrice > freeVault
          ? "That is more than the vault's free USDC right now. Try a smaller amount."
          : null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!acct.address) {
      window.dispatchEvent(new Event("ifonly:open-wallet"));
      return;
    }
    if (!(n > 0) || err || busy) return;
    if (!live) {
      toast({ tone: "info", title: "Vault deposits run on devnet", body: "This page is showing preview data, so nothing was sent." });
      return;
    }
    setBusy(true);
    const verb = side === "deposit" ? `Depositing ${usd(n, 2)}` : `Withdrawing ${n.toLocaleString("en-US", { maximumFractionDigits: 4 })} shares`;
    const id = toast({ tone: "pending", title: `${verb}…` });
    try {
      const sig = await vaultAction(side, n, acct);
      update(id, {
        tone: "success",
        title: side === "deposit" ? `Deposited ${usd(n, 2)} into the World Vault` : `Withdrew about ${usd(sharePrice ? n * sharePrice : 0, 2)}`,
        href: explorerTx(sig),
      });
      setAmount("");
      window.dispatchEvent(new CustomEvent("ifonly:ledger"));
      refresh();
      setTimeout(loadLp, 1200);
    } catch (x) {
      update(id, { tone: "error", title: `${verb} did not go through`, body: x instanceof Error ? x.message : "Try again." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="self-start rounded-[14px] border border-line bg-surface p-5 md:p-6" aria-label="Deposit or withdraw">
      <Segmented
        label="Deposit or withdraw"
        value={side}
        onChange={(s) => {
          setSide(s);
          setAmount("");
        }}
        options={[
          { value: "deposit", label: "Deposit" },
          { value: "withdraw", label: "Withdraw" },
        ]}
      />
      <label htmlFor="vault-amt" className="mt-5 flex items-baseline justify-between text-sm">
        <span className="font-medium text-ink">{side === "deposit" ? "Amount (USDC)" : "Shares to withdraw"}</span>
        {acct.address && side === "deposit" && (
          <button type="button" onClick={() => setAmount((Math.floor(usdc * 100) / 100).toFixed(2))} className="num text-xs text-ink-2 hover:text-ink">
            Wallet {usd(usdc, 2)}
          </button>
        )}
        {acct.address && side === "withdraw" && myShares > 0 && (
          <button type="button" onClick={() => setAmount(String(Math.floor(myShares * 10_000) / 10_000))} className="num text-xs text-ink-2 hover:text-ink">
            Max {myShares.toLocaleString("en-US", { maximumFractionDigits: 4 })}
          </button>
        )}
      </label>
      <input
        id="vault-amt"
        inputMode="decimal"
        value={amount}
        onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))}
        placeholder="0.00"
        aria-invalid={!!err}
        className="num mt-2 h-12 w-full rounded-[10px] border border-line bg-raised px-3 text-lg text-ink outline-none placeholder:text-ink-3 focus-visible:border-line-2"
      />
      {err && <p className="mt-1.5 text-xs text-down">{err}</p>}
      <dl className="num mt-5 flex flex-col gap-2.5 text-sm">
        <div className="flex justify-between">
          <dt className="text-ink-2">{side === "deposit" ? "You receive" : "You receive about"}</dt>
          <dd className="text-ink">{side === "deposit" ? `${shares.toLocaleString("en-US", { maximumFractionDigits: 2 })} shares` : usd(sharePrice ? n * sharePrice : 0, 2)}</dd>
        </div>
        <div className="flex justify-between">
          <dt className="text-ink-2">Share price</dt>
          <dd className="text-ink">{sharePrice ? `$${sharePrice.toFixed(4)}` : "—"}</dd>
        </div>
        <div className="flex justify-between">
          <dt className="text-ink-2">Your shares</dt>
          <dd className="text-ink">
            {acct.address ? (lp ? `${myShares.toLocaleString("en-US", { maximumFractionDigits: 4 })}${sharePrice && myShares ? `, ${usd(myShares * sharePrice, 2)}` : ""}` : "…") : "Connect to see"}
          </dd>
        </div>
        <div className="flex justify-between">
          <dt className="text-ink-2">Withdrawable now</dt>
          <dd className="text-ink">{snapshot ? compactUsd(snapshot.vault.freeUsdc) : "—"} vault-wide</dd>
        </div>
      </dl>
      <Button type="submit" size="lg" className="mt-6 w-full" loading={busy} disabled={!!acct.address && (!(n > 0) || !!err)}>
        {!acct.address ? "Connect to deposit" : side === "deposit" ? (n > 0 ? `Deposit ${usd(n, 2)}` : "Enter an amount") : n > 0 ? "Withdraw shares" : "Enter shares"}
      </Button>
      <p className="mt-3 text-xs leading-[18px] text-ink-3">
        Practice USDC on devnet; the relayer pays the network fee. Shares track the vault&apos;s book value and lock for one hour after each deposit.
        {side === "withdraw" && lockLeft > 0 ? ` A new deposit can be withdrawn after an hour; about ${Math.ceil(lockLeft / 60)} minutes to go.` : ""}
      </p>
    </form>
  );
}
