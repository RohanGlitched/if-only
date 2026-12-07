"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useData } from "@/components/data/DataProvider";
import { useActiveAccount } from "@/components/wallet/WalletProviders";
import { useToast } from "@/components/ui/Toast";
import { useUserState } from "@/lib/tx/useTrader";
import { Button, EmptyState, Segmented, Term } from "@/components/ui/primitives";
import { FEE_SPLIT } from "@/lib/math/perp";
import { compactUsd, odds, pct, signedUsd, usd } from "@/lib/format";
import { Figures, PageHeader, PageShell, PreviewNote, Section, TableSkeleton } from "../common";

const TIPS = {
  tvl: "All practice USDC the vault holds: the free part plus what is allocated to open events.",
  share: "What one vault share is worth: total value divided by shares. It rises as the vault books fees.",
  free: "USDC not tied to any event. Withdrawals are paid from this part.",
  allocated: "USDC the vault put into events so it can take the other side of trades in both worlds.",
  expected: "Fees the vault keeps once events resolve, weighting each world's fees by its odds. Fees booked in the world that does not happen vanish with it.",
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

  const expectedFees = useMemo(() => views.reduce((s, x) => s + x.expectedRevenue * FEE_SPLIT.vault, 0), [views]);

  return (
    <PageShell>
      <PageHeader
        title="World Vault"
        lede="The vault is the other side of every branch perp, in both worlds of every event. Liquidity providers deposit practice USDC and earn 70% of all fees."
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
              { label: "Fees earned in YES worlds", value: <span className="num">{compactUsd(v.feesEarnedYes)}</span>, sub: "Kept only where YES happens" },
              { label: "Fees earned in NO worlds", value: <span className="num">{compactUsd(v.feesEarnedNo)}</span>, sub: "Kept only where NO happens" },
              { label: <Term tip={TIPS.expected}>Expected fee income</Term>, value: <span className="num">{compactUsd(expectedFees)}</span>, sub: "Odds-weighted, 70% share" },
              { label: "Realized P&L against traders", value: <span className={`num ${v.pnlRealized >= 0 ? "text-ink" : "text-down"}`}>{signedUsd(v.pnlRealized, 0)}</span>, sub: "From closed positions" },
            ]}
          />
        )}
        <PreviewNote />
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
            ["Allocations are locked per event", "Dollars allocated to an event return to the free balance only after the event resolves and every position has landed."],
            ["Withdrawals use free USDC", "You can withdraw shares against the free part of the vault. If most of the vault is allocated, a withdrawal can wait for the next events to land."],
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
  const { mode, snapshot } = useData();
  const acct = useActiveAccount();
  const { usdc } = useUserState();
  const { toast } = useToast();
  const [side, setSide] = useState<"deposit" | "withdraw">("deposit");
  const [amount, setAmount] = useState("");
  const n = Number(amount) || 0;
  const shares = sharePrice ? n / sharePrice : 0;
  const err =
    side === "deposit" && acct.address && n > usdc ? `You have ${usd(usdc, 2)} practice USDC.` : side === "withdraw" && n > 0 ? "You have no vault shares yet." : null;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!acct.address) {
      window.dispatchEvent(new Event("ifonly:open-wallet"));
      return;
    }
    if (!(n > 0) || err) return;
    toast({
      tone: "info",
      title: mode === "mock" ? "Vault deposits open with the devnet program" : "Vault deposits are connected through the program SDK",
      body: mode === "mock" ? "This page is showing preview data, so nothing was deposited." : "Depositing from this panel arrives with the SDK wiring.",
    });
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
          <button type="button" onClick={() => setAmount(usdc.toFixed(2))} className="num text-xs text-ink-2 hover:text-ink">
            Wallet {usd(usdc, 2)}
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
          <dd className="text-ink">0</dd>
        </div>
        <div className="flex justify-between">
          <dt className="text-ink-2">Withdrawable now</dt>
          <dd className="text-ink">{snapshot ? compactUsd(snapshot.vault.freeUsdc) : "—"} vault-wide</dd>
        </div>
      </dl>
      <Button type="submit" size="lg" className="mt-6 w-full" disabled={!!acct.address && (!(n > 0) || !!err)}>
        {!acct.address ? "Connect to deposit" : side === "deposit" ? (n > 0 ? `Deposit ${usd(n, 2)}` : "Enter an amount") : n > 0 ? "Withdraw shares" : "Enter shares"}
      </Button>
      <p className="mt-3 text-xs text-ink-3">Deposits are in practice USDC on devnet. Shares track the vault&apos;s book value.</p>
    </form>
  );
}
