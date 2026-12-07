"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useData } from "@/components/data/DataProvider";
import { useActiveAccount } from "@/components/wallet/WalletProviders";
import { useToast } from "@/components/ui/Toast";
import { useUserState } from "@/lib/tx/useTrader";
import { Button, EmptyState, Segmented, Term } from "@/components/ui/primitives";
import { compactUsd, odds, pct, signedUsd, usd } from "@/lib/format";
import { PreviewNote, TableSkeleton } from "../common";
import { Header, HeroFigures, Ledger, Sect, Shell, SplitBar, Surface, TermRows, WorldName } from "../stats/kit";
import { LABEL, TIP, useProof } from "@/lib/proof";
import { HOUSE_MM } from "@/lib/site";
import { explorerTx } from "@/components/ui/Toast";
import { readLp, vaultAction, type LpState } from "./vaultTx";
import { LandedBreakdown, useBreakdown } from "./LandedBreakdown";
import { VAULT_KEYS_TEXT, vaultReading } from "@/lib/vaultCopy";
import { useCallback, useEffect } from "react";

const TIPS = {
  tvl: "All practice USDC the vault holds: the free part plus what is allocated to open events.",
  share: "What one vault share is worth: total value divided by shares. It rises as the vault books fees.",
  free: "USDC not tied to any event. Withdrawals are paid from this part.",
  allocated: "USDC the vault put into events so it can take the other side of trades in both worlds.",
  realised:
    "The vault's 70% of the fees of events that have landed. The program's fees_earned counters hold all fees of landed events (vault, protocol and creator), so this shows 70% of them.",
  pnl: "For landed events: what the vault got back minus what it put in. It already includes the vault's fees, its result as the other side of the branch perps, and what the odds pools paid out as their odds were repriced toward the outcome.",
  houseNet:
    "The vault's result on landed events plus the house market makers' result in the same events. On devnet both are run by the team, and the bots do most of the odds-pool repricing the vault pays for, so together they show the economic result.",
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

  const feesY = v ? v.feesEarnedYes * vaultPct : 0;
  const feesN = v ? v.feesEarnedNo * vaultPct : 0;
  const breakdown = useBreakdown();
  const bt = breakdown.data?.totals ?? null;
  const houseNet = bt?.houseNet ?? null;

  return (
    <Shell>
      <Header
        title="World Vault"
        lede="The vault is the other side of every branch perp, in both worlds of every event, and it seeds every odds pool. Liquidity providers deposit practice USDC, receive shares and earn 70% of all fees."
        aside={
          <a
            href="#deposit"
            className="inline-flex h-11 items-center rounded-full bg-ink px-5 text-sm font-semibold text-bg transition-opacity hover:opacity-90 lg:hidden"
          >
            Jump to deposit
          </a>
        }
      />

      {!v ? (
        <div className="skeleton mt-14 h-[220px] rounded-[12px]" />
      ) : (
        <>
          {/* Lead with what an LP owns (the share price), then the house's combined result; the landed-event P&L of
              the vault alone is a secondary line, explained, because the house bots took the other side of it */}
          <HeroFigures
            lead={{ label: <Term tip={TIPS.share}>LP share price</Term>, value: sharePrice != null ? `$${sharePrice.toFixed(4)}` : "—", sub: `Book value per share, ${v.totalShares.toLocaleString("en-US", { notation: "compact", maximumFractionDigits: 2 })} shares outstanding` }}
            rest={[
              ...(houseNet !== null && bt
                ? [
                    {
                      label: <Term tip={TIPS.houseNet}>House net</Term>,
                      value: signedUsd(houseNet, 0),
                      sub: `Bots plus vault, ${bt.events} landed events${bt.allocated > 0 ? ` (${signedPctSmall(houseNet / bt.allocated)} of ${compactUsd(bt.allocated)} allocated)` : ""}`,
                    },
                  ]
                : []),
              { label: <Term tip={TIPS.tvl}>Total value</Term>, value: compactUsd(tvl), sub: tvl ? `${compactUsd(v.freeUsdc)} free, withdrawable now` : undefined },
              ...(v.donated !== undefined
                ? [
                    {
                      label: <Term tip="USDC added to the vault with vault_donate (program v4), with no shares issued: house market makers' profit returned to every LP's share price.">Returned to LPs</Term>,
                      value: compactUsd(v.donated),
                      sub: "House profit added with no new shares",
                    },
                  ]
                : []),
              // three cells fill the row; a fourth would sit alone under the first
              ...(houseNet === null || v.donated === undefined ? [{ label: <Term tip={TIPS.free}>Free USDC</Term>, value: compactUsd(v.freeUsdc), sub: tvl ? `${pct(v.freeUsdc / tvl, 1)} of total, withdrawable now` : undefined }] : []),
            ].slice(0, 3)}
          />
          {bt && (
            <p className="num mt-4 max-w-[860px] text-sm leading-[22px] text-ink-2">
              <span className="text-ink">Landed events.</span> The vault alone {signedUsd(bt.vaultResult, 0)}, mostly odds-pool repricing near each event&apos;s end
              {bt.houseBotsResult !== null ? <>, which the house market makers took the other side of for {signedUsd(bt.houseBotsResult, 0)}. Together that is the house net above</> : null}
              .{" "}
              <a href="#landed" className="link text-ink">
                See each event
              </a>
            </p>
          )}
          {tvl ? <AllocationBar free={v.freeUsdc} allocated={v.allocated} /> : null}
          <div className="mt-10">
            <Ledger
              cols={4}
              items={[
                { label: <Term tip={TIP.vault}>{LABEL.vault}</Term>, value: proof ? usd(proof.fees.vault, 2) : "—", sub: "70%, odds-weighted" },
                { label: <Term tip={TIPS.realised}>Fees realised</Term>, value: usd((v.feesEarnedYes + v.feesEarnedNo) * vaultPct, 2), sub: "70% of landed events" },
                {
                  label: <Term tip={TIPS.pnl}>Vault alone, landed events</Term>,
                  value: <span className={v.pnlRealized >= 0 ? "text-ink" : "text-down"}>{signedUsd(v.pnlRealized, 0)}</span>,
                  sub: houseNet !== null ? "Before the house bots' result" : "Fees in, profits out",
                },
                { label: "Events landed", value: proof ? proof.landed : "—", sub: proof ? `${proof.open} open now` : undefined },
              ]}
            />
          </div>
          {feesY + feesN > 0 && (
            <figure className="mt-8 max-w-[760px]" aria-label={`Realised vault fees: ${usd(feesY, 2)} from YES worlds, ${usd(feesN, 2)} from NO worlds`}>
              <figcaption className="num mb-3 flex flex-col gap-1.5 text-sm sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
                <WorldName w={0}>
                  From YES worlds <span className="text-ink">{usd(feesY, 2)}</span>
                </WorldName>
                <span className="text-xs text-ink-3 max-sm:hidden">Fees realised, by the world that happened</span>
                <WorldName w={1}>
                  From NO worlds <span className="text-ink">{usd(feesN, 2)}</span>
                </WorldName>
              </figcaption>
              <SplitBar yes={feesY} no={feesN} height={6} />
            </figure>
          )}
        </>
      )}
      <PreviewNote />
      {bt && (
        <p className="mt-6 max-w-[860px] text-sm leading-[22px] text-ink-2">
          <span className="text-ink">Reading these figures.</span> {vaultReading(bt, (x) => signedUsd(x, 0))} Fees on open events and in Reality are not in these figures yet.{" "}
          <a href="#landed" className="link text-ink">
            Line by line
          </a>
        </p>
      )}
      <p className="mt-3 text-xs text-ink-3">{HOUSE_MM}</p>

      <section aria-labelledby="earn-h" className="mt-20 grid gap-12 md:mt-28 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:gap-16">
        <div>
          <h2 id="earn-h" className="display text-[25px] text-ink md:text-[31px]">
            How the vault earns
          </h2>
          <ol className="mt-8 border-t border-line">
            {[
              [
                "Allocate",
                "When an event opens, the vault allocates USDC into it. Like any trader's dollar, each allocated dollar becomes one YES$ and one NO$, so the vault can take the other side of trades in both worlds with the same capital.",
              ],
              [
                "Earn in both worlds",
                "Every taker fee, odds-pool fee and landing fee is split three ways: 70% to the vault, 20% to the protocol and 10% to the event's creator. Fees are booked in the world where they were paid. When the event resolves, the winning world's fees become real and the vault reclaims its winning-world balance.",
              ],
              ["Seed the odds", "The odds pool is seeded from the vault too. As resolution nears the pool thins out on its own, and the released dollars flow back to the vault."],
            ].map(([t, b], i) => (
              <li key={t} className="grid grid-cols-[36px_minmax(0,1fr)] gap-4 border-b border-line py-6">
                <span className="num flex h-7 w-7 items-center justify-center rounded-full border border-line-2 text-xs font-medium text-ink-2">{i + 1}</span>
                <div>
                  <h3 className="text-base font-semibold text-ink">{t}</h3>
                  <p className="mt-2 max-w-[62ch] text-sm leading-[22px] text-ink-2 md:text-base md:leading-[26px]">{b}</p>
                </div>
              </li>
            ))}
          </ol>
          <WorldsDiagram />
        </div>
        <div id="deposit" className="scroll-mt-20 lg:sticky lg:top-24 lg:self-start">
          <DepositPanel sharePrice={sharePrice} />
        </div>
      </section>

      <Sect id="allocations" title="Allocations by event" lede="The vault's balance in each world of each event, and what that stake is worth at today's odds.">
        <Surface>
          <div className="hidden grid-cols-[minmax(0,1fr)_260px_90px_120px] gap-8 border-b border-line px-6 py-3 text-xs text-ink-2 md:grid">
            <span>Event</span>
            <span>
              <Term tip={TIPS.vbal}>In each world</Term>
            </span>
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
              {rows.map((r) => {
                const voidY = !r.reality && !r.open && r.x.event.outcome !== 0;
                const voidN = !r.open && r.x.event.outcome !== 1;
                return (
                  <li key={r.x.event.id} className="border-b border-line last:border-b-0">
                    <Link
                      href={`/trade/${r.x.event.id}`}
                      className="grid gap-4 px-5 py-4 transition-colors hover:bg-[color:color-mix(in_srgb,var(--raised)_60%,transparent)] md:grid-cols-[minmax(0,1fr)_260px_90px_120px] md:items-center md:gap-8 md:px-6"
                    >
                      <div className="min-w-0">
                        <div className="text-sm text-ink md:truncate">{r.reality ? "Reality perps" : r.x.event.question}</div>
                        <div className="mt-0.5 text-xs text-ink-3">
                          {r.reality ? "Counterparty to plain perps" : r.open ? "Open" : r.x.event.outcome === 0 ? "Resolved YES, reclaiming" : "Resolved NO, reclaiming"}
                        </div>
                      </div>
                      <div className="num min-w-0">
                        {r.reality ? (
                          <div className="text-sm text-ink">{usd(r.y, 0)}</div>
                        ) : (
                          <>
                            <div className="mb-2 flex justify-between gap-3 text-xs">
                              <span className={voidY ? "text-ink-3 line-through decoration-[color:var(--line-2)]" : "text-yes-ink"}>
                                <span className="md:hidden">YES </span>
                                {usd(r.y, 0)}
                              </span>
                              <span className={voidN ? "text-ink-3 line-through decoration-[color:var(--line-2)]" : "text-no-ink"}>
                                <span className="md:hidden">NO </span>
                                {usd(r.n, 0)}
                              </span>
                            </div>
                            <SplitBar yes={r.y} no={r.n} height={4} dimYes={voidY} dimNo={voidN} label={`YES world ${usd(r.y, 0)}, NO world ${usd(r.n, 0)}`} />
                          </>
                        )}
                      </div>
                      <div className="num grid grid-cols-2 gap-3 text-sm md:contents">
                        <Cell label="Odds of YES" v={r.reality ? "—" : r.open ? odds(r.p) : r.p === 1 ? "YES" : "NO"} />
                        <Cell label="Value today" v={usd(r.value, 0)} strong />
                      </div>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </Surface>
      </Sect>

      <LandedBreakdown data={breakdown.data} error={breakdown.error} />

      <Sect id="risks" title="Risks and limits" lede="What a vault deposit is exposed to, in plain words.">
        <TermRows
          items={[
            ["Traders can win", "The vault is the counterparty to every position. When traders profit in the world that happens, the vault pays them from its balance in that world."],
            ["Allocations are locked per event", "Dollars allocated to an event return to the free balance when the event lands. From resolution until then, the event's expected result is already counted in the share price."],
            ["Withdrawals use free USDC", "You can withdraw shares against the free part of the vault. If most of the vault is allocated, a withdrawal can wait for the next events to land."],
            ["The odds pools cost something", "The vault seeds every odds pool. Traders who move the odds toward the real outcome are paid from those reserves, the usual cost of always quoting. Fees are meant to cover it over many events."],
            ["Who holds the keys", VAULT_KEYS_TEXT],
            ["Guards on every trade", "Each world caps how far its price can move from spot (15%), and trades that would leave the vault short of what it owes in a world are refused."],
          ]}
        />
        <p className="mt-5 text-xs text-ink-3">If Only runs on Solana devnet with practice USDC. Nothing here has cash value.</p>
      </Sect>
    </Shell>
  );
}

/** One allocated dollar, drawn: it splits into a YES$ and a NO$, and the vault quotes in both worlds with it. */
function WorldsDiagram() {
  return (
    <figure className="mt-8 overflow-hidden rounded-[12px] border border-line">
      <div className="grid grid-cols-[minmax(0,1fr)_2px_minmax(0,1fr)]">
        <div className="relative px-5 py-5">
          <span aria-hidden="true" className="absolute inset-0" style={{ background: "radial-gradient(120% 140% at 0% 50%, var(--yes-glow), transparent 70%)" }} />
          <div className="relative">
            <WorldName w={0} />
            <p className="display-num mt-3 text-[25px] text-ink">1 YES$</p>
            <p className="mt-1 text-xs text-ink-2">Margin for the vault&apos;s side of YES-world trades</p>
          </div>
        </div>
        <span aria-hidden="true" className="bg-ink/70 shadow-[0_0_12px_color-mix(in_srgb,var(--ink)_40%,transparent)]" />
        <div className="relative px-5 py-5 text-right">
          <span aria-hidden="true" className="absolute inset-0" style={{ background: "radial-gradient(120% 140% at 100% 50%, var(--no-glow), transparent 70%)" }} />
          <div className="relative flex flex-col items-end">
            <WorldName w={1} />
            <p className="display-num mt-3 text-[25px] text-ink">1 NO$</p>
            <p className="mt-1 text-xs text-ink-2">Margin for the vault&apos;s side of NO-world trades</p>
          </div>
        </div>
      </div>
      <figcaption className="border-t border-line px-5 py-3 text-xs text-ink-3">One allocated dollar backs both worlds. Only the world that happens settles.</figcaption>
    </figure>
  );
}

/** "−0.07%": two decimals under 1%, one above. */
function signedPctSmall(x: number): string {
  const a = Math.abs(x * 100);
  return `${x < 0 ? "−" : "+"}${a.toFixed(a < 1 ? 2 : 1)}%`;
}

function Cell({ label, v, strong, dim }: { label: string; v: string; strong?: boolean; dim?: boolean }) {
  return (
    <div className="min-w-0 md:text-right">
      <div className="text-xs text-ink-3 md:hidden">{label}</div>
      <div className={`truncate ${strong ? "font-semibold text-ink" : dim ? "text-ink-3" : v === "YES" ? "font-medium text-yes-ink" : v === "NO" ? "font-medium text-no-ink" : "text-ink"}`}>{v}</div>
    </div>
  );
}

function AllocationBar({ free, allocated }: { free: number; allocated: number }) {
  const total = free + allocated;
  const a = total > 0 ? allocated / total : 0;
  return (
    <figure className="mt-6" aria-label={`Allocated ${pct(a, 0)}, free ${pct(1 - a, 0)}`}>
      <div className="flex h-1 w-full items-center gap-[3px]">
        <span className="h-full rounded-l-full bg-ink/80" style={{ width: `${a * 100}%` }} />
        <span className="h-full flex-1 rounded-r-full bg-line-2" />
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
  const { mode, snapshot, refresh, now } = useData();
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
  const lockLeft = lp?.lastDepositTs ? lp.lastDepositTs + 3600 - (now || lp.lastDepositTs + 3600) : 0;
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
    <form onSubmit={submit} className="relative overflow-hidden rounded-[12px] border border-line bg-[color:color-mix(in_srgb,var(--surface)_80%,transparent)] p-5 backdrop-blur-sm md:p-6" aria-label="Deposit or withdraw">
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-px" style={{ background: "linear-gradient(90deg, var(--yes), transparent 40%, transparent 60%, var(--no))" }} />
      <h2 className="mb-4 text-base font-semibold text-ink">Provide liquidity</h2>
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
        className="display-num mt-2 h-14 w-full rounded-[8px] border border-line bg-[color:color-mix(in_srgb,var(--raised)_70%,transparent)] px-4 text-[25px] text-ink outline-none placeholder:text-ink-3 focus-visible:border-line-2"
      />
      {err && <p className="mt-1.5 text-xs text-down">{err}</p>}
      <dl className="num mt-5 flex flex-col gap-2.5 border-t border-line pt-4 text-sm">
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
