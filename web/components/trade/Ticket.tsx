"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { EventView, AccountView } from "@/lib/data/derive";
import type { World, WorldAccount } from "@/lib/data/types";
import { useData } from "@/components/data/DataProvider";
import { landSummary } from "@/lib/tx/landSummary";
import { useTrader, useUserState, useFaucetCooldown, waitClock } from "@/lib/tx/useTrader";
import { useActiveAccount } from "@/components/wallet/WalletProviders";
import { Button, Segmented, Term, Kbd } from "@/components/ui/primitives";
import { emaSkewAt, previewTrade, ticketLiquidation, worldMargin, TAKER_FEE_BPS, MAX_PREMIUM_BPS, type MarginPos, type TicketLiq } from "@/lib/math/perp";
import { quoteSwap, swapFeeAt } from "@/lib/math/pmamm";
import { countdown, odds, pct, qty, signedUsd, usd } from "@/lib/format";
import { flySplit } from "./fly";
import { useRentCheck, RELAYER_PAYS_RENT, WORLD_ACCOUNT_RENT_LAMPORTS } from "./rent";
import { buyOddsQuote, landWindow, marginSplit, marginUse, primaryAction, priceStale as feedStale, resolvingState, tradableMarketIdx } from "@/lib/data/trading";
import { blinkShareUrl, shareBlink } from "@/lib/blink";
import { When, phaseOf, swapCutoff, useLeadOdds } from "./common";
import { setTicketPreview } from "./ticketPreview";
import { ResolvingPanel } from "./Resolving";
import type { ProgramEvent } from "@/lib/tx/events";

export type TicketTab = "trade" | "split" | "odds";
export type Side = "long" | "short";

const WNAME = ["YES", "NO"] as const;

export interface TicketProps {
  view: EventView;
  world: World;
  onWorld: (w: World) => void;
  marketIdx: number;
  onMarket: (i: number) => void;
  side: Side;
  onSide: (s: Side) => void;
  tab: TicketTab;
  onTab: (t: TicketTab) => void;
  acct: WorldAccount | null;
  av: AccountView | null;
  sizeRef?: React.RefObject<HTMLInputElement | null>;
}

export function Ticket(props: TicketProps) {
  const { view, world, onWorld, tab, onTab } = props;
  const ev = view.event;
  const isReality = ev.kind === "reality";
  const { now } = useData();
  const phase = phaseOf(ev, now);
  const open = ev.status === "open";
  const tradable = phase === "open";
  const tone = world === 0 ? "yes" : "no";
  const lead = useLeadOdds(view);
  const p = lead?.lead ?? view.pAmm ?? 0.5;

  return (
    <div
      data-world={isReality ? undefined : world}
      className={`relative flex flex-col overflow-clip rounded-[12px] border bg-[color:color-mix(in_srgb,var(--surface)_62%,transparent)] backdrop-blur-md ${isReality ? "border-line" : "world-frame"}`}
    >
      {!isReality && (
        <>
          {/* the rim is lit from the selected world's edge; switching worlds swings it across */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-px transition-[background-position] duration-300 ease-[var(--ease-out-quart)]"
            style={{ background: "linear-gradient(90deg, var(--yes), transparent 45%, transparent 55%, var(--no))", backgroundSize: "200% 100%", backgroundPosition: world === 0 ? "0% 0" : "100% 0" }}
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-40 transition-opacity duration-300"
            style={{ background: `radial-gradient(90% 100% at ${world === 0 ? "0%" : "100%"} 0%, var(--world-glow), transparent 70%)` }}
          />
        </>
      )}
      <div className="relative p-4 md:p-5">
        {!isReality && (
          <div role="radiogroup" aria-label="World" className="grid grid-cols-2 gap-2">
            {([0, 1] as World[]).map((w) => {
              const on = world === w;
              const pr = w === 0 ? p : 1 - p;
              return (
                <button
                  key={w}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => onWorld(w)}
                  disabled={!open && ev.outcome !== w}
                  className={`flex h-12 min-w-0 items-center justify-between gap-2 rounded-[10px] border px-3 text-sm font-medium transition-colors disabled:opacity-40 ${
                    on
                      ? w === 0
                        ? "border-yes bg-yes text-[color:var(--on-yes)]"
                        : "border-no bg-no text-[color:var(--on-no)]"
                      : "border-line bg-surface text-ink-2 hover:text-ink"
                  }`}
                >
                  <span className="whitespace-nowrap">{WNAME[w]} world</span>
                  <span className="num whitespace-nowrap opacity-80">{open ? odds(pr) : ev.outcome === w ? "Won" : "Void"}</span>
                </button>
              );
            })}
          </div>
        )}

        <Balances {...props} />

        {!isReality && tradable && (
          <Segmented<TicketTab>
            label="Ticket"
            className="mt-4"
            size="sm"
            value={tab}
            onChange={onTab}
            options={[
              { value: "trade", label: "Trade" },
              { value: "split", label: "Split" },
              { value: "odds", label: "Buy odds" },
            ]}
          />
        )}
        {isReality && (
          <Segmented<TicketTab>
            label="Ticket"
            className="mt-4"
            size="sm"
            value={tab === "odds" ? "trade" : tab}
            onChange={onTab}
            options={[
              { value: "trade", label: "Trade" },
              { value: "split", label: "Deposit" },
            ]}
          />
        )}

        <div className="mt-4">
          {tradable && tab === "trade" && <TradeForm {...props} tone={tone} />}
          {tradable && tab === "split" && <SplitForm {...props} />}
          {tradable && tab === "odds" && !isReality && <OddsForm {...props} />}
          {phase === "closed" && <ClosedNote view={view} />}
          {!open && !isReality && (
            <>
              <ResolvedNote {...props} />
              {props.acct && !props.acct.landed && props.acct.bal[(ev.outcome ?? 0) as World] > 0.005 && (
                <div className="mt-5 border-t border-line pt-4">
                  <SplitForm {...props} />
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function Balances({ view, acct, av, world }: TicketProps) {
  const { usdc, loading } = useUserState();
  const ev = view.event;
  const isReality = ev.kind === "reality";
  const { run, busy } = useTrader();
  const account = useActiveAccount();
  const resolved = ev.status !== "open";
  const cell = (label: React.ReactNode, value: React.ReactNode, sub?: React.ReactNode, key?: number) => (
    <div key={key} className="min-w-0" data-balance={key}>
      <div className="text-ink-2">{label}</div>
      <div className="num mt-0.5 truncate rounded-[4px] text-sm font-medium text-ink" data-fly-target={key}>
        {value}
      </div>
      {sub && <div className="num mt-0.5 truncate text-[12px] leading-4 text-ink-3">{sub}</div>}
    </div>
  );
  const cooldown = useFaucetCooldown();
  const use = (w: World) => (acct && av ? marginUse(acct.bal[w], av.free[w]) : null);
  const money = (v: number | undefined) => (account.address ? (loading ? <span className="skeleton inline-block h-4 w-12 align-middle" /> : usd(v ?? 0, 2)) : "—");
  return (
    <div className="mt-4 grid grid-cols-3 gap-2 text-xs">
      {cell("USDC", money(usdc))}
      {isReality ? (
        <>
          {cell("Margin", acct ? usd(acct.bal[0], 2) : "—", use(0) && use(0)!.inUse > 0.005 ? `In use ${usd(use(0)!.inUse, 2)}` : undefined)}
          {cell("Equity", av ? usd(av.equity[0], 2) : "—", use(0) ? `Free ${usd(use(0)!.free, 2)}` : undefined)}
        </>
      ) : (
        ([0, 1] as World[]).map((w) =>
          cell(
            <span className={w === world ? (w === 0 ? "text-yes" : "text-no-ink") : ""}>
              <Term tip={`${w === 0 ? "YES dollars: worth $1 if YES happens, $0 if not. They are your margin in the YES world." : "NO dollars: worth $1 if NO happens, $0 if not. They are your margin in the NO world."} Balance, then In use (margin your positions need, their closing impact and any loss at the oracle price) and Free. In use plus Free is the balance.`}>
                {WNAME[w]}$
              </Term>
            </span>,
            // the void world's dollars are worth nothing once the event resolves: show $0, not the old balance
            acct ? (resolved && ev.outcome !== w ? usd(0, 2) : usd(acct.bal[w], 2)) : "—",
            acct && av && !(resolved && ev.outcome !== w) ? (
              <>
                <span className="block truncate">In use {usd(use(w)!.inUse, 2)}</span>
                <span className="block truncate">Free {usd(use(w)!.free, 2)}</span>
              </>
            ) : resolved && ev.outcome !== w ? (
              <span data-void>Void{acct && acct.bal[w] > 0.005 && !acct.landed ? <>, was <s>{usd(acct.bal[w], 2)}</s></> : ""}</span>
            ) : undefined,
            w,
          ),
        )
      )}
      {account.address && !loading && usdc < 1 && !(acct && (acct.bal[0] > 0 || acct.bal[1] > 0)) && (
        <div className="col-span-3 mt-1 flex items-center justify-between rounded-[8px] bg-raised px-3 py-2 text-xs text-ink-2">
          <span>You have no practice USDC yet.</span>
          <button
            type="button"
            className="inline-flex items-center gap-1.5 font-medium text-ink hover:underline disabled:opacity-60"
            disabled={busy === "faucet" || cooldown > 0}
            onClick={() => run({ kind: "faucet" }, { pending: "Sending 1,000 practice USDC…", done: "Added 1,000 practice USDC" })}
          >
            {busy === "faucet" ? "Sending…" : cooldown > 0 ? `Get 1,000 in ${waitClock(cooldown)}` : "Get 1,000"}
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * Never offer a transaction the wallet cannot pay for. Returns a working action instead: practice USDC when the
 * wallet has too little, devnet SOL when it cannot pay the rent for its first account in this event.
 */
function FundingGate({ usdNeeded, needsAccount, children }: { usdNeeded: number; needsAccount: boolean; children: React.ReactNode }) {
  const { usdc, loading } = useUserState();
  const { run, busy, account } = useTrader();
  const [nonce, setNonce] = useState(0);
  const rent = useRentCheck(account.address, needsAccount, nonce);
  const cooldown = useFaucetCooldown();
  if (!account.address || loading) return <>{children}</>;
  const faucet = async (pending: string, done: string) => {
    await run({ kind: "faucet" }, { pending, done });
    setNonce((n) => n + 1);
  };
  const action = primaryAction({
    connected: true,
    usdc,
    usdNeeded,
    needsAccount,
    lamports: rent.lamports,
    rentLamports: rent.need,
    relayerPaysRent: RELAYER_PAYS_RENT,
  });
  if (action.kind === "get-usdc") {
    return (
      <div className="flex flex-col gap-2">
        <Button size="lg" loading={busy === "faucet"} disabled={cooldown > 0} onClick={() => faucet("Sending 1,000 practice USDC…", "Added 1,000 practice USDC")}>
          {cooldown > 0 ? `Get practice USDC in ${waitClock(cooldown)}` : "Get 1,000 practice USDC"}
        </Button>
        <p className="num text-xs leading-[18px] text-ink-2">
          This needs {usd(usdNeeded, 2)} of practice USDC and the wallet has {usd(usdc, 2)}.{" "}
          {cooldown > 0
            ? `The practice faucet's limit for this network is used up for now; it opens again in ${Math.max(1, Math.ceil(cooldown / 60))} min.`
            : "Practice USDC is free; each wallet can ask once every 30 minutes."}
        </p>
      </div>
    );
  }
  if (action.kind === "get-rent") {
    return (
      <div className="flex flex-col gap-2">
        <Button size="lg" loading={busy === "faucet"} onClick={() => faucet("Asking for devnet SOL for account rent…", "Sent devnet SOL for account rent")}>
          Add devnet SOL for account rent
        </Button>
        <p className="num text-xs leading-[18px] text-ink-2">
          Your first trade in an event opens an account for it, which holds about {(WORLD_ACCOUNT_RENT_LAMPORTS / 1e9).toFixed(4)} devnet SOL as rent. This wallet
          has {((rent.lamports ?? 0) / 1e9).toFixed(4)} SOL. Our faucet sends the rent once per wallet; you can also get devnet SOL from{" "}
          <a href="https://faucet.solana.com" target="_blank" rel="noreferrer" className="link">
            faucet.solana.com
          </a>
          .
        </p>
      </div>
    );
  }
  return <>{children}</>;
}

function ClosedNote({ view }: { view: EventView }) {
  const { now } = useData();
  const ev = view.event;
  if (resolvingState(ev, now)) return <ResolvingPanel ev={ev} />;
  return (
    <div className="flex flex-col gap-2 rounded-[10px] border border-line bg-raised px-3.5 py-3 text-sm" role="status">
      <div className="font-medium text-ink">Trading closed</div>
      <p className="text-ink-2">
        The worlds stopped trading at <When ts={ev.closeTs} withDate={false} />. This event resolves in <span className="num text-ink">{countdown(ev.resolveTs - now)}</span>, then
        the world that happened lands in Reality.
      </p>
    </div>
  );
}

/** The primary action. In the phone sheet it stays pinned to the bottom while the rows scroll above it. */
function StickyCta({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2 max-lg:sticky max-lg:bottom-0 max-lg:z-10 max-lg:-mx-4 max-lg:border-t max-lg:border-line max-lg:bg-bg max-lg:px-4 max-lg:pt-3 max-lg:pb-[max(12px,env(safe-area-inset-bottom))]">
      {children}
    </div>
  );
}

function Row({ label, value, strong }: { label: React.ReactNode; value: React.ReactNode; strong?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1 text-sm">
      <span className="text-ink-2">{label}</span>
      <span className={`num text-right ${strong ? "font-medium text-ink" : "text-ink"}`}>{value}</span>
    </div>
  );
}

function NumberInput({
  value,
  onChange,
  suffix,
  label,
  inputRef,
  id,
  onEnter,
}: {
  value: string;
  onChange: (v: string) => void;
  suffix: string;
  label: string;
  inputRef?: React.RefObject<HTMLInputElement | null>;
  id: string;
  onEnter?: () => void;
}) {
  return (
    <div className="flex h-11 items-center rounded-[10px] border border-line bg-raised pr-3 focus-within:border-line-2 focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-[color:var(--focus)]">
      <input
        ref={inputRef}
        id={id}
        inputMode="decimal"
        autoComplete="off"
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/[^0-9.]/g, "").replace(/(\..*)\./g, "$1"))}
        onKeyDown={(e) => {
          if (e.key === "Enter" && onEnter) {
            e.preventDefault();
            onEnter();
          }
        }}
        className="num h-full min-w-0 flex-1 bg-transparent px-3 text-base text-ink outline-none"
      />
      <span className="text-sm text-ink-2">{suffix}</span>
    </div>
  );
}

function TradeForm({ view, world, marketIdx, onMarket, side, onSide, acct, av, sizeRef, tone }: TicketProps & { tone: "yes" | "no" }) {
  const { snapshot } = useData();
  const { run, busy, account } = useTrader();
  const [marginStr, setMarginStr] = useState("100");
  const [lev, setLev] = useState(5);
  const ev = view.event;
  const isReality = ev.kind === "reality";
  const w: World = isReality ? 0 : world;
  const m = ev.markets[marketIdx];
  const mv = view.markets[marketIdx];
  // Reality allows 20x (im 5%, mm 2.5%); event worlds 10x (im 10%, mm 5%)
  const maxLev = isReality ? 20 : 10;
  const mmBps = isReality ? 250 : (snapshot?.config.mmBps ?? 500);
  const margin = Number(marginStr) || 0;
  const free = av ? Math.max(0, av.free[w]) : 0;
  const sign = side === "long" ? 1 : -1;
  const spot = mv?.spot ?? 0;
  const markW = mv?.worlds[w].mark ?? 0;
  const size = markW > 0 ? (sign * margin * Math.min(lev, maxLev)) / markW : 0;

  const preview = useMemo(() => {
    if (!m || !mv || !size) return null;
    const skew = m.worlds[w].skew;
    const existing = acct?.pos[w]?.[marketIdx];
    const collateral = (av?.equity[w] ?? margin) - (av ? av.im[w] - (existing ? (Math.abs(existing.size) * markW) / 10 : 0) : 0);
    const pv = previewTrade(spot, skew, m.skewScale, size, Math.max(margin, collateral), mmBps);
    const capBreak = Math.abs(skew + size) / m.skewScale > MAX_PREMIUM_BPS / 10_000;
    const impact = markW > 0 ? (pv.fill - markW) / markW : 0;
    return { ...pv, capBreak, impact };
  }, [m, mv, size, w, acct, marketIdx, av, margin, spot, markW, mmBps]);

  // Program v2 margin after this fill: equity at the exit price, IM on oracle notional, and the closing impact.
  const imBps = isReality ? 500 : (snapshot?.config.imBps ?? 1000);
  const post = useMemo(() => {
    if (!preview || !size) return null;
    let realized = 0;
    const nowSec = ev.resolveTs - view.secondsToResolve;
    // v4: liquidation values positions at the time-weighted skew, which a single trade barely moves at first
    const emaOf = (i: number) => emaSkewAt(ev.emaPrem?.[w]?.[i], ev.emaTs, ev.markets[i].worlds[w].skew, ev.markets[i].skewScale, nowSec, snapshot?.config.liqEmaSecs);
    const positions: MarginPos[] = view.markets.map((vm, i) => {
      const mk = ev.markets[i];
      const old = acct?.pos[w]?.[i] ?? { size: 0, entry: 0 };
      if (i !== marketIdx) return { size: old.size, entry: old.entry, spot: vm.spot, skew: mk.worlds[w].skew, skewScale: mk.skewScale, emaSkew: emaOf(i) };
      const ns = old.size + size;
      let entry = old.entry;
      if (old.size === 0 || Math.sign(old.size) === Math.sign(size)) entry = ns !== 0 ? (old.size * old.entry + size * preview.fill) / ns : 0;
      else {
        const closed = Math.sign(old.size) * Math.min(Math.abs(size), Math.abs(old.size));
        realized = closed * (preview.fill - old.entry);
        if (Math.sign(ns) !== Math.sign(old.size) && ns !== 0) entry = preview.fill;
      }
      return { size: ns, entry, spot: vm.spot, skew: mk.worlds[w].skew + size, skewScale: mk.skewScale, emaSkew: emaOf(i) };
    });
    const bal = (acct?.bal[w] ?? 0) + realized - preview.fee;
    const r = worldMargin(bal, positions, imBps, mmBps);
    return { ...r, needed: (acct?.bal[w] ?? 0) - r.free, bal, positions };
  }, [preview, size, view.markets, view.secondsToResolve, ev, acct, w, marketIdx, imBps, mmBps, snapshot?.config.liqEmaSecs]);
  // What the world's open positions already need before this trade (0 when flat).
  const split = post ? marginSplit(acct?.bal[w] ?? 0, acct && av ? av.free[w] : acct?.bal[w] ?? 0, post.free) : null;
  const preNeeded = split?.existing ?? 0;
  const reduces = !!acct?.pos[w]?.[marketIdx] && acct.pos[w][marketIdx].size !== 0 && Math.sign(acct.pos[w][marketIdx].size) !== Math.sign(size) && Math.abs(size) <= Math.abs(acct.pos[w][marketIdx].size);
  const needSplit = !reduces && (!acct || (post ? post.free < 0 : (av?.free[w] ?? 0) < margin));
  // Risk-increasing trades need a fresh price (program v2): the market pauses increases while its Pyth feed is older than the limit.
  const oracle = snapshot?.oracles.find((o) => o.assetId === mv?.assetId);
  const priceStale = feedStale(oracle, snapshot?.now ?? 0, snapshot?.config);
  const freshIdx = priceStale ? tradableMarketIdx(view, snapshot, marketIdx) : marketIdx;
  const notional = Math.abs(size) * (preview?.fill ?? markW);
  const tooSmall = margin <= 0;
  const disabledReason = !account.address
    ? null
    : priceStale && !reduces
      ? null
      : tooSmall
      ? "Enter the margin to use."
      : preview?.capBreak
        ? "That size would push this world's price more than 15% from spot. Lower the size or leverage."
        : notional > 0 && notional < 1
          ? "The smallest trade is $1 of notional. Raise the margin or leverage."
          : null;

  // After a fill the ticket says so first, instead of offering the next split straight away.
  const [opened, setOpened] = useState<{ side: Side; size: number; symbol: string; world: World; fill: number; fee: number | null } | null>(null);
  useEffect(() => {
    setOpened(null);
  }, [marginStr, lev, side, w, marketIdx, ev.id]);

  // the lens shows what this ticket is worth in the other world
  useEffect(() => {
    setTicketPreview(preview && size && mv ? { eventId: ev.id, world: w, marketIdx, size, entry: preview.fill, symbol: mv.symbol } : null);
  }, [preview, size, mv, ev.id, w, marketIdx]);
  useEffect(() => () => setTicketPreview(null), []);

  const submit = () => {
    if (!preview || disabledReason || needSplit) return;
    const verb = side === "long" ? "long" : "short";
    const sym = mv?.symbol ?? "";
    const shown = { side, size, symbol: sym, world: w, fill: preview.fill, fee: null as number | null };
    run(
      { kind: "trade", eventId: ev.id, world: w, marketIdx, size, maxSlippageBps: 75 },
      {
        pending: isReality ? `Opening ${verb} ${qty(Math.abs(size))} ${sym}…` : `Opening ${verb} in the ${WNAME[w]} world…`,
        done: isReality ? `Opened ${verb} ${qty(Math.abs(size))} ${sym}` : `Opened ${verb} ${qty(Math.abs(size))} ${sym} in the ${WNAME[w]} world`,
        describe: (evs: ProgramEvent[]) => {
          const t = evs.find((e) => e.name === "Traded");
          if (!t) return null;
          const fill = Number(String(t.data.fillPrice ?? 0)) / 1e6;
          const fee = Number(String(t.data.fee ?? 0)) / 1e6;
          const got = Math.abs(Number(String(t.data.sizeDelta ?? 0)) / 1e6);
          if (fill > 0) setOpened((o) => (o ? { ...o, fill, fee } : o));
          return fill > 0 ? `Filled ${qty(got, 4)} ${sym} at ${usd(fill)}, fee ${usd(fee, 2)}.` : null;
        },
      },
    ).then((sig) => {
      if (sig) setOpened(shown);
    });
  };

  // The Split button funds the margin you typed (what your free balance does not cover), and at least what the trade
  // needs to pass the margin check. The liquidation preview runs on that funded balance, never on the free balance
  // alone: a fresh wallet has none, which used to put a long's liquidation above its entry.
  const freeNow = acct && av ? Math.max(0, av.free[w]) : 0;
  const topUp = Math.max(0, margin - freeNow);
  const splitAmt = Math.max(10, Math.ceil(Math.max(topUp, post && acct ? -post.free * 1.02 + 1 : post ? post.needed * 1.02 + 1 : margin)));
  const fund = needSplit && !tooSmall ? splitAmt : 0;
  const liq: TicketLiq | null = post ? ticketLiquidation(post.bal + fund, post.positions, marketIdx, mmBps) : null;
  const liqText = (l: TicketLiq | null) =>
    !l ? "—" : l.kind === "none" ? "None at this size" : l.kind === "world" ? `${usd(l.price)} ${WNAME[w]}-world price` : usd(l.price);

  return (
    <div className="flex flex-col gap-4">
      {ev.markets.length > 1 && (
        <div>
          <div
            role="radiogroup"
            aria-label="Market"
            className="grid gap-1 rounded-[10px] border border-line bg-raised p-1"
            style={{ gridTemplateColumns: `repeat(${view.markets.length}, minmax(0, 1fr))` }}
          >
            {view.markets.map((mm, i) => {
              const on = i === marketIdx;
              return (
                <button
                  key={mm.symbol}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => onMarket(i)}
                  className={`num flex h-11 min-w-0 flex-col items-center justify-center rounded-[7px] transition-colors ${
                    on ? "bg-surface text-ink shadow-[0_0_0_1px_var(--line-2)]" : "text-ink-2 hover:text-ink"
                  }`}
                >
                  <span className="text-sm leading-4 font-medium">{mm.symbol}</span>
                  <span className={`mt-0.5 max-w-full truncate text-xs leading-4 ${on ? "text-ink-2" : "text-ink-3"}`}>{usd(mm.worlds[w].mark)}</span>
                </button>
              );
            })}
          </div>
          {!isReality && <p className="mt-1.5 text-xs text-ink-3">Prices in the {WNAME[w]} world</p>}
        </div>
      )}

      <Segmented<Side>
        label="Direction"
        value={side}
        onChange={onSide}
        options={[
          { value: "long", label: "Long", tone: "up" },
          { value: "short", label: "Short", tone: "down" },
        ]}
      />

      <div>
        <div className="mb-1.5 flex items-baseline justify-between text-xs">
          <label htmlFor="ticket-margin" className="text-ink-2">
            Margin
          </label>
          <span className="num text-ink-3">
            {isReality ? "Free" : `Free ${WNAME[w]}$`} {usd(free, 2)}
          </span>
        </div>
        <NumberInput id="ticket-margin" value={marginStr} onChange={setMarginStr} suffix={isReality ? "USDC" : `${WNAME[w]}$`} label="Margin" inputRef={sizeRef} onEnter={submit} />
        <div className="mt-2 grid grid-cols-4 gap-1.5">
          {[25, 50, 100, 250].map((v) => (
            <button
              key={v}
              type="button"
              onClick={() => setMarginStr(String(v))}
              className="num h-7 rounded-[7px] border border-line text-xs text-ink-2 transition-colors hover:border-line-2 hover:text-ink"
            >
              {v}
            </button>
          ))}
        </div>
      </div>

      <div>
        <div className="mb-1 flex items-baseline justify-between text-xs">
          <label htmlFor="ticket-lev" className="text-ink-2">
            <Term tip="Position size divided by the margin you put in. Up to 10× before the event, 20× after a position lands.">Leverage</Term>
          </label>
          <span className="num text-sm font-medium text-ink">{Math.min(lev, maxLev)}×</span>
        </div>
        <input
          id="ticket-lev"
          type="range"
          min={1}
          max={maxLev}
          step={1}
          value={Math.min(lev, maxLev)}
          onChange={(e) => setLev(Number(e.target.value))}
          className="range"
          style={{ ["--accent" as string]: isReality ? "var(--ink)" : `var(--${tone})`, ["--fill" as string]: `${((Math.min(lev, maxLev) - 1) / (maxLev - 1)) * 100}%` }}
        />
        <div className="num flex justify-between text-[11px] text-ink-3" aria-hidden="true">
          <span>1×</span>
          <span>{maxLev / 2}×</span>
          <span>{maxLev}×</span>
        </div>
      </div>

      <div className="border-t border-line pt-3">
        <Row label="Size" value={`${qty(Math.abs(size), 4)} ${mv?.symbol ?? ""}`} strong />
        <Row label={<Term tip="The full size of the position in dollars: size times entry price. Margin times leverage.">Notional</Term>} value={usd(notional, 2)} />
        <Row label={<Term tip="The average price you get. Larger trades move this world's price more.">Entry price</Term>} value={preview ? usd(preview.fill) : "—"} />
        <Row label={<Term tip="How far your entry price is from this world's current price, because your trade moves it.">Price impact</Term>} value={preview ? pct(Math.abs(preview.impact), 3) : "—"} />
        <Row label={`Fee (${TAKER_FEE_BPS / 100}%)`} value={preview ? usd(preview.fee, 2) : "—"} />
        <Row
          label={<Term tip="What you put up for this trade, as you typed it: its notional divided by the leverage.">Margin you set</Term>}
          value={size ? usd(margin, 2) : "—"}
        />
        <Row
          label={
            <Term
              tip={`What your ${isReality ? "margin" : `${WNAME[w]}$`} In use rises by: ${isReality ? 5 : 10}% of the size at the oracle price, the price impact of closing it and the fee, plus any loss at the oracle price when this world trades away from spot. The rest of your margin stays Free as a buffer.`}
            >
              In use rises by
            </Term>
          }
          value={split && post ? <span className={acct && post.free < 0 && !reduces && preNeeded <= 0.005 ? "text-down" : ""}>{usd(split.thisTrade, 2)}</span> : "—"}
        />
        {split && post && size !== 0 && !reduces && Math.abs(margin - split.thisTrade) >= 0.01 && (
          <p className="num pb-1 text-xs leading-[18px] text-ink-3" data-margin-why>
            {split.thisTrade < margin
              ? `Of the ${usd(margin, 2)} you set, ${usd(split.thisTrade, 2)} is locked now: ${isReality ? 5 : 10}% of the size valued at the price you would close at, plus impact and fee. The other ${usd(margin - split.thisTrade, 2)} stays Free as a buffer.`
              : `In use rises by more than you set because margin is checked at the price you would close at${preNeeded > 0.005 ? ", and your open positions here share this balance" : ""}.`}
          </p>
        )}
        {post && preNeeded > 0.005 && (
          <Row
            label={
              <Term tip={`Margin is shared across all your positions in ${isReality ? "Reality" : `the ${WNAME[w]} world`}, so your ${isReality ? "margin" : `${WNAME[w]}$ balance`} must cover all of them after this trade, not just this one. Your open positions there already have ${usd(preNeeded, 2)} In use.`}>
                {isReality ? "In use after, Reality" : `In use after, ${WNAME[w]} world`}
              </Term>
            }
            value={<span className={acct && post.free < 0 && !reduces ? "text-down" : ""}>{usd(split?.worldTotal ?? 0, 2)}</span>}
          />
        )}
        {post && Math.abs(mv?.worlds[w].premium ?? 0) >= 0.03 && !isReality && (
          <p className="num pt-1 text-xs leading-[18px] text-ink-3">
            {WNAME[w]}-world {mv?.symbol} trades {Math.abs((mv?.worlds[w].premium ?? 0) * 100).toFixed(1)}% {(mv?.worlds[w].premium ?? 0) > 0 ? "above" : "below"} today&apos;s price. Margin is
            checked at the price you would close at, so it can differ from margin ÷ leverage.
          </p>
        )}
        <Row
          label={<Term tip={isReality ? "If the price reaches this level, the position is closed to protect the vault. Margin is shared across your Reality positions." : `The ${mv?.symbol ?? "oracle"} spot price (Pyth) at which this position is closed. The program values it on the ${WNAME[w]} world's curve at its 10-minute average premium, so a brief spike does not trigger it. Margin is shared across your positions in this world (cross-margined over your ${WNAME[w]}$ balance), so this can differ from what the leverage alone suggests.`}>Liquidation price</Term>}
          value={liq && liq.kind !== "none" ? <span className="text-down">{liqText(liq)}</span> : liqText(liq)}
        />
        {fund > 0 && liq && (
          <p className="num pt-0.5 text-xs leading-[18px] text-ink-3">
            Counts the {usd(fund, 0)} the {isReality ? "deposit" : "split"} below adds{acct && acct.bal[w] > 0.005 ? `, on top of your ${usd(acct.bal[w], 2)} ${isReality ? "margin" : `${WNAME[w]}$`}` : ""}.
          </p>
        )}
      </div>

      {!isReality && preview && (
        <OutcomePreview view={view} world={w} side={side} size={size} entry={preview.fill} liq={liq} symbol={mv?.symbol ?? ""} acct={acct} />
      )}

      <StickyCta>
      {opened ? (
        <div className="flex flex-col gap-2.5 rounded-[10px] border border-line bg-raised px-3.5 py-3" role="status">
          <div className="flex items-center gap-2 text-sm font-medium text-ink">
            <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
              <path d="M2.5 7.5l3 3 6-7" stroke="var(--up)" strokeWidth="1.8" fill="none" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            Position opened
          </div>
          <p className="num text-xs leading-[18px] text-ink-2">
            {opened.side === "long" ? "Long" : "Short"} {qty(Math.abs(opened.size), 4)} {opened.symbol}
            {isReality ? "" : ` in the ${WNAME[opened.world]} world`} at {usd(opened.fill)}
            {opened.fee !== null ? `, fee ${usd(opened.fee, 2)}` : ""}. It is in your positions{isReality ? "" : ` under ${WNAME[opened.world]} world`}.
          </p>
          <Button size="md" variant="secondary" onClick={() => setOpened(null)}>
            New trade
          </Button>
        </div>
      ) : !account.address ? (
        <Button size="lg" onClick={() => window.dispatchEvent(new Event("ifonly:open-wallet"))}>
          Connect to trade
        </Button>
      ) : priceStale && !reduces ? (
        <div className="flex flex-col gap-2">
          <Button size="lg" disabled>
            {mv?.symbol} price is updating
          </Button>
          <p className="text-xs leading-[18px] text-ink-2" role="status">
            {mv?.symbol} price is updating, so new positions in {mv?.symbol} are paused for a moment. Closing and reducing still work.
            {freshIdx !== marketIdx ? " Its price feed is fresh in another market of this event." : " Try again shortly."}
          </p>
          {freshIdx !== marketIdx && view.markets[freshIdx] && (
            <Button size="md" variant="secondary" onClick={() => onMarket(freshIdx)} data-trade-instead>
              Trade {view.markets[freshIdx].symbol} instead
            </Button>
          )}
        </div>
      ) : needSplit && !tooSmall ? (
        <FundingGate usdNeeded={splitAmt} needsAccount={!acct}>
        <div className="flex flex-col gap-2">
          <Button
            size="lg"
            variant={isReality ? "primary" : tone}
            loading={busy === "split"}
            onClick={() =>
              run(
                { kind: "split", eventId: ev.id, usd: splitAmt },
                isReality ? { pending: `Depositing $${splitAmt}…`, done: `Deposited $${splitAmt}` } : { pending: `Splitting $${splitAmt}…`, done: `Split $${splitAmt} into YES$ and NO$` },
              )
            }
          >
            {isReality ? `Deposit $${splitAmt}` : `Split $${splitAmt}`}
          </Button>
          <p className="text-xs text-ink-2">
            {isReality
              ? "Deposit USDC as margin first. You can withdraw what positions do not use at any time."
              : `You need ${WNAME[w]}$ for margin in this world. Splitting gives you the same amount of YES$ and NO$, so your other world is funded too.`}
          </p>
        </div>
        </FundingGate>
      ) : (
        <>
          <Button
            size="lg"
            variant={side === "long" ? "primary" : "primary"}
            className={isReality ? "" : tone === "yes" ? "!bg-yes !text-[color:var(--on-yes)]" : "!bg-no !text-[color:var(--on-no)]"}
            disabled={!!disabledReason}
            loading={busy === "trade"}
            onClick={submit}
          >
            {isReality ? `Open ${side}` : `Open ${side} in ${WNAME[w]} world`}
          </Button>
          {disabledReason && <p className="text-xs text-ink-2">{disabledReason}</p>}
        </>
      )}
      </StickyCta>
      {!isReality && <ShareBlink eventId={ev.id} world={w} side={side} marketIdx={marketIdx} />}
      <p className="hidden text-xs text-ink-3 2xl:flex 2xl:flex-wrap 2xl:items-center 2xl:gap-1.5">
        {!isReality && (
          <>
            <Kbd>Y</Kbd>
            <Kbd>N</Kbd> world,
          </>
        )}
        <Kbd>L</Kbd>
        <Kbd>S</Kbd> side, <Kbd>Enter</Kbd> open
      </p>
    </div>
  );
}

/** Copies a dial.to link to this trade as a Solana Action (Blink), which any wallet can sign from X or a chat. */
function ShareBlink({ eventId, world, side, marketIdx }: { eventId: number; world: World; side: Side; marketIdx: number }) {
  const [done, setDone] = useState<"shared" | "copied" | null>(null);
  const url = blinkShareUrl({ eventId, world, side, m: marketIdx });
  return (
    <button
      type="button"
      onClick={() =>
        // the system share sheet on phones, the clipboard elsewhere
        shareBlink(url, "If Only")
          .then((r) => {
            if (r === "cancelled") return;
            setDone(r);
            setTimeout(() => setDone(null), 1800);
          })
          .catch(() => window.open(url, "_blank", "noopener"))
      }
      title={url}
      className="self-start text-xs text-ink-2 underline decoration-[color:var(--line-2)] underline-offset-[3px] hover:text-ink"
    >
      {done === "shared" ? "Shared" : done === "copied" ? "Blink link copied" : "Share as Blink"}
    </button>
  );
}

/** A tiny two-branch fork: where this position ends up in each world. */
function OutcomePreview({
  view,
  world,
  side,
  size,
  entry,
  liq,
  symbol,
  acct,
}: {
  view: EventView;
  world: World;
  side: Side;
  size: number;
  entry: number;
  liq: TicketLiq | null;
  symbol: string;
  acct: WorldAccount | null;
}) {
  const move = 0.05;
  const gain = Math.abs(size) * entry * move;
  const other: World = world === 0 ? 1 : 0;
  const otherBal = acct?.bal[other] ?? 0;
  const y = (w: World) => (w === 0 ? 22 : 82);
  const sel = (w: World) => w === world;
  return (
    <div className="rounded-[10px] border border-line" aria-label="Outcome preview">
      <div className="flex items-center justify-between border-b border-line px-3 py-2 text-xs text-ink-2">
        <span>What happens to this trade</span>
      </div>
      <div className="grid grid-cols-[44px_1fr]">
        <svg viewBox="0 0 44 104" className="h-full w-[44px]" aria-hidden="true" preserveAspectRatio="none">
          <path d="M4 52 H14" stroke="var(--ink-3)" strokeWidth="1.5" strokeLinecap="round" fill="none" />
          {([0, 1] as World[]).map((w) => (
            <path
              key={w}
              d={`M14 52 C26 52 26 ${y(w)} 40 ${y(w)}`}
              stroke={w === 0 ? "var(--yes)" : "var(--no)"}
              strokeWidth={sel(w) ? 2.2 : 1.3}
              strokeDasharray={sel(w) ? undefined : "2 3"}
              strokeLinecap="round"
              fill="none"
              opacity={sel(w) ? 1 : 0.6}
              style={{ transition: "stroke-width .3s, opacity .3s" }}
            />
          ))}
          <circle cx="14" cy="52" r="2.6" fill="var(--ink)" />
        </svg>
        <div className="flex flex-col">
          {([0, 1] as World[]).map((w) => (
            <div
              key={w}
              className={`flex min-h-[52px] flex-col justify-center py-2 pr-3 pl-1 text-xs ${w === 0 ? "" : "border-t border-line"} ${sel(w) ? (w === 0 ? "bg-yes-tint" : "bg-no-tint") : ""}`}
            >
              <div className={`font-medium ${w === 0 ? "text-yes" : "text-no"}`}>If {WNAME[w]} happens</div>
              {sel(w) ? (
                <div className="num mt-0.5 leading-[18px] text-ink">
                  Lands as a {side} of {qty(Math.abs(size), 3)} {symbol} at {usd(entry)}.{" "}
                  <span className="text-up">{signedUsd(gain, 2)}</span> if {symbol} moves 5% your way
                  {liq?.kind === "spot" ? (
                    <>
                      , liquidated if {symbol} reaches <span className="text-down">{usd(liq.price)}</span>.
                    </>
                  ) : liq?.kind === "world" ? (
                    <>
                      , liquidated if the {WNAME[w]}-world price reaches <span className="text-down">{usd(liq.price)}</span>.
                    </>
                  ) : liq?.kind === "none" ? (
                    ", with no liquidation price at this size."
                  ) : (
                    "."
                  )}
                </div>
              ) : (
                <div className="mt-0.5 leading-[18px] text-ink-2">
                  This position is voided.{" "}
                  {otherBal > 0 ? <span className="num">Your {usd(otherBal, 2)} {WNAME[w]}$ redeem 1:1.</span> : `Your ${WNAME[w]}$ redeem 1:1.`}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function SplitForm({ view, acct, av }: TicketProps) {
  const { run, busy, account } = useTrader();
  const { usdc } = useUserState();
  const ev = view.event;
  const resolvedEv = ev.kind !== "reality" && ev.status !== "open";
  const isReality = ev.kind === "reality" || resolvedEv;
  const [mode, setMode] = useState<"split" | "merge">(resolvedEv ? "merge" : "split");
  const [amt, setAmt] = useState("100");
  const touched = useRef(false);
  const src = useRef<HTMLDivElement>(null);
  const v = Number(amt) || 0;
  const winner = (ev.kind === "reality" ? 0 : (ev.outcome ?? 0)) as World;
  // What can be merged (or withdrawn): limited by each world's balance and by the margin open positions use.
  const worldsUsed: World[] = isReality ? [winner] : [0, 1];
  const limits = worldsUsed.map((w) => ({ w, bal: Math.max(0, acct?.bal[w] ?? 0), free: Math.max(0, av?.free[w] ?? 0), im: av?.im[w] ?? 0 }));
  const maxMerge = acct ? Math.floor(Math.min(...limits.map((l) => Math.min(l.bal, l.free))) * 100) / 100 : 0;
  const over = mode === "split" ? v > usdc + 1e-9 : v > maxMerge + 1e-9;
  // Program check_margin: taking dollars out of a world with positions needs every market's price within
  // max_staleness and each market with a position within the risk limit, or the merge fails as StalePrice.
  const { snapshot } = useData();
  const holding = acct ? worldsUsed.some((w) => acct.pos[w]?.some((p) => p.size !== 0)) : false;
  const staleSym =
    mode === "merge" && holding && snapshot
      ? view.markets.find((mk, i) => {
          const o = snapshot.oracles.find((x) => x.assetId === mk.assetId);
          if (!o || !(o.publishTs > 0)) return false;
          const age = snapshot.now - o.publishTs;
          const held = worldsUsed.some((w) => (acct?.pos[w]?.[i]?.size ?? 0) !== 0);
          return age > (snapshot.config.maxStaleness ?? 120) || (held && feedStale(o, snapshot.now, snapshot.config));
        })?.symbol ?? null
      : null;

  // Merge and withdraw show the most you can take out, kept in step with it (after a merge, a withdrawal or a price
  // move) until the user types their own amount. Split starts at 100.
  const defaulted = useRef<string | null>(null);
  useEffect(() => {
    if (touched.current) return;
    if (mode === "merge") {
      defaulted.current = mode;
      setAmt(maxMerge >= 0.01 ? maxMerge.toFixed(2) : "");
      return;
    }
    if (defaulted.current === mode) return;
    defaulted.current = mode;
    setAmt("100");
  }, [mode, maxMerge]);

  const mergeWhy = (() => {
    if (mode !== "merge" || !over) return null;
    if (!acct) return isReality ? "You have nothing to withdraw here yet." : "You have no YES$ and NO$ in this event yet. Split dollars first.";
    const byBal = [...limits].sort((a, b) => a.bal - b.bal)[0];
    const byFree = [...limits].sort((a, b) => a.free - b.free)[0];
    if (byBal.bal <= byFree.free + 1e-9) {
      return isReality
        ? `You have ${usd(byBal.bal, 2)} to withdraw.`
        : `You have only ${usd(byBal.bal, 2)} ${WNAME[byBal.w]}$ to pair. Each merged dollar takes one YES$ and one NO$.`;
    }
    return `Open positions use ${usd(Math.max(0, byFree.bal - byFree.free), 2)} of your ${isReality ? "margin" : `${WNAME[byFree.w]}$`}, so ${usd(Math.max(0, byFree.free), 2)} is free to ${isReality ? "withdraw" : "merge"}. Close positions to free more.`;
  })();

  const go = async () => {
    if (!v || over) return;
    const label = mode === "merge" ? usd(v, 2) : `$${v.toLocaleString("en-US")}`;
    const sig = await run(
      { kind: mode, eventId: ev.id, usd: v },
      isReality
        ? mode === "split"
          ? { pending: `Depositing ${label}…`, done: `Deposited ${label}` }
          : { pending: `Withdrawing ${label}…`, done: `Withdrew ${label}` }
        : mode === "split"
          ? { pending: `Splitting ${label}…`, done: `Split ${label} into YES$ and NO$` }
          : { pending: `Merging ${label}…`, done: `Merged ${label} back into USDC` },
    );
    if (sig) {
      // back to the new maximum once the balances refresh (the effect above follows maxMerge while untouched)
      touched.current = false;
      if (mode === "merge") setAmt(Math.max(0, maxMerge - v) >= 0.01 ? (Math.floor((maxMerge - v) * 100) / 100).toFixed(2) : "");
    }
    if (sig && !isReality) {
      flySplit(
        src.current,
        document.querySelector<HTMLElement>('[data-fly-target="0"]'),
        document.querySelector<HTMLElement>('[data-fly-target="1"]'),
        v.toLocaleString("en-US"),
        mode === "merge",
      );
    }
  };

  return (
    <div className="flex flex-col gap-4">
      {!resolvedEv ? (
        <Segmented<"split" | "merge">
          label="Split or merge"
          size="sm"
          value={mode}
          onChange={(m) => {
            touched.current = false;
            defaulted.current = null;
            setMode(m);
          }}
          options={isReality ? [{ value: "split", label: "Deposit" }, { value: "merge", label: "Withdraw" }] : [{ value: "split", label: "Split" }, { value: "merge", label: "Merge" }]}
        />
      ) : (
        <div className="text-sm font-medium text-ink">Withdraw {WNAME[winner]}$ as USDC</div>
      )}
      <div ref={src}>
        <div className="mb-1.5 flex items-baseline justify-between text-xs">
          <label htmlFor="split-amt" className="text-ink-2">
            Amount
          </label>
          {mode === "split" ? (
            <span className="num text-ink-3">USDC {usd(usdc, 2)}</span>
          ) : (
            <button
              type="button"
              onClick={() => {
                touched.current = true;
                setAmt(maxMerge.toFixed(2));
              }}
              className="num text-ink-2 underline decoration-[color:var(--line-2)] underline-offset-[3px] hover:text-ink"
            >
              Max {usd(maxMerge, 2)}
            </button>
          )}
        </div>
        <NumberInput
          id="split-amt"
          value={amt}
          onChange={(x) => {
            touched.current = true;
            setAmt(x);
          }}
          suffix={mode === "split" ? "USDC" : isReality ? "USDC" : "pairs"}
          label="Amount"
          onEnter={go}
        />
      </div>
      {!isReality && (
        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 text-xs">
          <div className="rounded-[8px] bg-yes-tint px-3 py-2">
            <div className="text-yes">{mode === "split" ? "You get" : "You give"}</div>
            <div className="num mt-0.5 text-sm font-medium text-ink">{usd(v, 2)} YES$</div>
          </div>
          <span className="text-ink-3">and</span>
          <div className="rounded-[8px] bg-no-tint px-3 py-2">
            <div className="text-no-ink">{mode === "split" ? "You get" : "You give"}</div>
            <div className="num mt-0.5 text-sm font-medium text-ink">{usd(v, 2)} NO$</div>
          </div>
        </div>
      )}
      <p className="text-xs leading-[18px] text-ink-2">
        {resolvedEv
          ? `${WNAME[winner]} happened, so each ${WNAME[winner]}$ is worth one dollar. Withdraw them as USDC, or let them land in Reality.`
          : isReality
            ? "Margin for plain perps. Withdraw what your positions do not use at any time."
            : mode === "split"
              ? "Each dollar becomes one YES$ and one NO$. Only one world will happen, so the same dollar is margin in both worlds at once."
              : "One YES$ plus one NO$ always make one dollar. Merge them back into USDC at any time, free."}
      </p>
      <StickyCta>
      {!account.address ? (
        <Button size="lg" onClick={() => window.dispatchEvent(new Event("ifonly:open-wallet"))}>
          Connect to {isReality ? "deposit" : "split"}
        </Button>
      ) : (
        <FundingGate usdNeeded={mode === "split" && v > 0 ? v : 0} needsAccount={mode === "split" && !acct}>
          <Button size="lg" disabled={!v || over || !!staleSym} loading={busy === mode} onClick={go}>
            {mode === "merge" && !(v > 0)
              ? maxMerge < 0.01
                ? isReality
                  ? "Nothing to withdraw"
                  : "Nothing to merge"
                : "Enter an amount"
              : `${isReality ? (mode === "split" ? "Deposit" : "Withdraw") : mode === "split" ? "Split" : "Merge"} ${mode === "merge" ? usd(v, 2) : `$${v.toLocaleString("en-US")}`}`}
          </Button>
        </FundingGate>
      )}
      {over && v > 0 && mode === "merge" && <p className="text-xs text-ink-2">{mergeWhy}</p>}
      {staleSym && !over && (
        <p className="text-xs leading-[18px] text-ink-2" role="status">
          {staleSym} price is updating. With positions open here, {isReality ? "withdrawing" : "merging"} waits for a fresh price. Try again shortly.
        </p>
      )}
      </StickyCta>
      {acct && !isReality && <p className="num text-xs text-ink-3">Total split in this event: {usd(ev.totalSplit, 0)}</p>}
    </div>
  );
}

function OddsForm({ view, acct, world, onWorld }: TicketProps) {
  const { snapshot, now } = useData();
  const { run, busy, account } = useTrader();
  const [amt, setAmt] = useState("50");
  const ev = view.event;
  const pool = ev.pool;
  const dir = world === 0 ? "noToYes" : "yesToNo";
  const payW: World = world === 0 ? 1 : 0;
  const v = Number(amt) || 0;
  const cfg = snapshot?.config;
  const cutoff = swapCutoff(ev, cfg?.swapCutoffMin);
  // v3: the swap fee rises over the pool's life (Config::swap_fee_at); quote with the fee the program charges now
  const feeNow = pool ? swapFeeAt(cfg, pool.t0, ev.resolveTs, now) : (cfg?.swapFeeBps ?? 30);
  const feeLast = pool ? swapFeeAt(cfg, pool.t0, ev.resolveTs, cutoff) : feeNow;
  const q = useMemo(() => {
    if (!pool || !view.L || v <= 0) return null;
    return quoteSwap(pool.x, pool.y, view.L, dir, v, feeNow);
  }, [pool, view.L, v, dir, feeNow]);
  const have = acct?.bal[payW] ?? 0;
  const over = v > have + 1e-9;
  const { usdc } = useUserState();
  const [betMode, setBetMode] = useState(false);
  // One-click bet: you pay USDC. It splits $v into v YES$ and v NO$ and swaps the v of the other side, so you end
  // with v + out shares that pay $1 each if your world happens. Every number below comes from the same quote `q`.
  const bm = over || betMode;
  const shares = q ? (bm ? v + q.out : q.out) : 0;
  // a YES$ is worth p today and a NO$ 1 − p, at the pool's odds
  const pNow = q?.pBefore ?? view.pAmm ?? 0.5;
  const bq = buyOddsQuote(pNow, world, v, q?.out ?? 0);
  const payValue = bm ? v : bq.payValue;
  const getValue = shares * (world === 0 ? bq.priceYes : bq.priceNo);
  const closed = Math.max(now, snapshot?.now ?? 0) >= cutoff;
  const bet = () =>
    q &&
    run(
      { kind: "bet", eventId: ev.id, dir, usd: v, minOut: q.out * 0.99 },
      {
        pending: `Betting $${v.toLocaleString("en-US")} on ${WNAME[world]}…`,
        done: `Bet $${v.toLocaleString("en-US")} on ${WNAME[world]}`,
        describe: (evs: ProgramEvent[]) => {
          const sw = evs.find((e) => e.name === "Swapped");
          if (!sw) return null;
          const out = Number(String(sw.data.amountOut ?? 0)) / 1e6;
          return `You now hold ${usd(v + out, 2)} more ${WNAME[world]}$: they pay ${usd(v + out, 2)} if ${WNAME[world]} happens.`;
        },
      },
    );
  const feePct = (bps: number) => `${(bps / 100).toFixed(2)}%`;

  return (
    <div className="flex flex-col gap-4">
      <Segmented<World>
        label="Bet on"
        size="sm"
        value={world}
        onChange={onWorld}
        options={[
          { value: 0, label: "Bet on YES", tone: "yes" },
          { value: 1, label: "Bet on NO", tone: "no" },
        ]}
      />
      <div className="grid grid-cols-2 gap-2" aria-label="Prices now">
        {([0, 1] as World[]).map((w) => {
          const price = w === 0 ? pNow : 1 - pNow;
          return (
            <div key={w} className={`rounded-[8px] px-3 py-2 ${w === 0 ? "bg-yes-tint" : "bg-no-tint"} ${w === world ? "" : "opacity-70"}`}>
              <div className={`text-xs ${w === 0 ? "text-yes" : "text-no-ink"}`}>
                <Term tip={`The price of one ${WNAME[w]}$: it pays $1 if ${WNAME[w]} happens and $0 if not, so its price is the chance of ${WNAME[w]}.`}>{WNAME[w]} costs</Term>
              </div>
              <div className="num mt-0.5 text-sm font-medium text-ink">{cents(price)}</div>
            </div>
          );
        })}
      </div>
      <div>
        <div className="mb-1.5 flex items-baseline justify-between text-xs">
          <label htmlFor="odds-amt" className="text-ink-2">
            You pay
          </label>
          <span className="num text-ink-3">{bm ? `USDC ${usd(usdc, 2)}` : `Balance ${usd(have, 2)} ${WNAME[payW]}$`}</span>
        </div>
        <NumberInput id="odds-amt" value={amt} onChange={setAmt} suffix={bm ? "USDC" : `${WNAME[payW]}$`} label="You pay" />
      </div>
      <div className="border-t border-line pt-3">
        <Row
          label="You pay"
          value={
            bm ? (
              <span>{usd(v, 2)} USDC</span>
            ) : (
              <span>
                {usd(v, 2)} {WNAME[payW]}$ <span className="text-ink-3">· worth {usd(payValue, 2)} now</span>
              </span>
            )
          }
        />
        <Row
          label="You get"
          value={
            q ? (
              <span>
                {usd(shares, 2)} {WNAME[world]}$ <span className="font-normal text-ink-3">· worth {usd(getValue, 2)} now</span>
              </span>
            ) : (
              "—"
            )
          }
          strong
        />
        <Row
          label={<Term tip={`What each ${WNAME[world]}$ costs you, fee and price impact included: as if you split dollars and swapped the ${WNAME[payW]}$ half.`}>Average price</Term>}
          value={bq.avgPrice !== null ? `${cents(bq.avgPrice, 1)} per ${WNAME[world]}$` : "—"}
        />
        <Row label={<Term tip="How much worse your average rate is than the pool's current rate, because your trade moves the odds.">Price impact</Term>} value={q ? pct(Math.max(0, q.impact), 2) : "—"} />
        <Row
          label={
            <Term
              tip={`The odds pool's fee starts at ${feePct(cfg?.swapFeeBps ?? 30)} when the pool opens and rises with its life${cfg?.swapFeeMaxBps ? `, up to ${feePct(Math.max(cfg.swapFeeMaxBps, cfg.swapFeeBps))}` : ""}. This is the fee the program charges right now; the last swap before the cut-off pays ${feePct(feeLast)}.`}
            >
              Fee ({feePct(feeNow)}{feeLast > feeNow ? `, rising to ${feePct(feeLast)}` : ""})
            </Term>
          }
          value={q ? `${usd(q.fee, 2)} ${WNAME[payW]}$` : "—"}
        />
        <Row
          label="Odds of YES"
          value={
            q ? (
              <span>
                {pct(q.pBefore)} <span className="text-ink-3">to</span> <span className={world === 0 ? "text-yes" : "text-no"}>{pct(q.pAfter)}</span>
              </span>
            ) : (
              "—"
            )
          }
        />
      </div>
      {q && (
        <div className="rounded-[10px] border border-line text-xs" aria-label="What you get">
          <div className="border-b border-line px-3 py-2 text-ink-2">What you get</div>
          <div className={`flex items-baseline justify-between gap-3 px-3 py-2 ${world === 0 ? "bg-yes-tint" : "bg-no-tint"}`}>
            <span className={world === 0 ? "font-medium text-yes" : "font-medium text-no-ink"}>If {WNAME[world]} happens</span>
            <span className="num text-ink">
              you get <span className="font-medium">{usd(shares, 2)}</span>
            </span>
          </div>
          <div className="flex items-baseline justify-between gap-3 border-t border-line px-3 py-2">
            <span className="font-medium text-ink-2">If {WNAME[payW]} happens</span>
            <span className="num text-right text-ink-2">
              {bm ? <>$0. The {usd(v, 2)} USDC you paid is gone</> : <>$0. The {WNAME[payW]}$ you paid, worth {usd(payValue, 2)} now, is gone</>}
            </span>
          </div>
        </div>
      )}
      <p className="num text-xs leading-[18px] text-ink-2">
        {v > 0 && q && bm ? (
          <>
            One transaction: it splits {usd(v, 2)} USDC into {usd(v, 2)} YES$ and {usd(v, 2)} NO$, then swaps the {usd(v, 2)} {WNAME[payW]}$ for {usd(q.out, 2)} {WNAME[world]}$. You get{" "}
            {usd(shares, 2)} {WNAME[world]}$, which pay {usd(shares, 2)} if {WNAME[world]} happens and $0 if not.
          </>
        ) : v > 0 && q ? (
          <>
            Your {usd(v, 2)} {WNAME[payW]}$ are worth about {usd(payValue, 2)} at today&apos;s odds ({WNAME[payW]} at {cents(payW === 0 ? pNow : 1 - pNow)}). They buy{" "}
            {usd(q.out, 2)} {WNAME[world]}$, which pay {usd(q.out, 2)} if {WNAME[world]} happens and are also margin in the {WNAME[world]} world.
          </>
        ) : (
          <>
            You trade {WNAME[payW]}$ for {WNAME[world]}$, so this is a bet on {WNAME[world]}. The {WNAME[world]}$ you get are also margin in the {WNAME[world]} world.
          </>
        )}
      </p>
      <StickyCta>
      {!account.address ? (
        <Button size="lg" onClick={() => window.dispatchEvent(new Event("ifonly:open-wallet"))}>
          Connect to buy odds
        </Button>
      ) : bm ? (
        <FundingGate usdNeeded={v > 0 ? v : 0} needsAccount={!acct}>
          <Button
            size="lg"
            className={world === 0 ? "!bg-yes !text-[color:var(--on-yes)]" : "!bg-no !text-[color:var(--on-no)]"}
            disabled={!q || closed || !(v > 0)}
            loading={busy === "bet"}
            onClick={() => q && bet()}
          >
            Bet ${v.toLocaleString("en-US")} on {WNAME[world]}
          </Button>
          {q && !over && (
            <button type="button" onClick={() => setBetMode(false)} className="self-start text-xs text-ink-2 underline decoration-[color:var(--line-2)] underline-offset-[3px] hover:text-ink">
              Pay with your {WNAME[payW]}$ instead
            </button>
          )}
        </FundingGate>
      ) : (
        <Button
          size="lg"
          className={world === 0 ? "!bg-yes !text-[color:var(--on-yes)]" : "!bg-no !text-[color:var(--on-no)]"}
          disabled={!q || over || closed}
          loading={busy === "swap"}
          onClick={() =>
            q &&
            run(
              { kind: "swap", eventId: ev.id, dir, amountIn: v, minOut: q.out * 0.99 },
              {
                pending: `Swapping ${v} ${WNAME[payW]}$ for ${WNAME[world]}$…`,
                done: `Swapped ${v} ${WNAME[payW]}$ for ${WNAME[world]}$`,
                // what actually arrived, from the program's Swapped event (fee and output as charged)
                describe: (evs: ProgramEvent[]) => {
                  const sw = evs.find((e) => e.name === "Swapped");
                  if (!sw) return null;
                  const out = Number(String(sw.data.amountOut ?? 0)) / 1e6;
                  const fee = Number(String(sw.data.fee ?? 0)) / 1e6;
                  const bps = v > 0 ? (fee / v) * 10_000 : 0;
                  return `Received ${usd(out, 2)} ${WNAME[world]}$ (quoted ${usd(q.out, 2)}). Fee ${usd(fee, 2)} ${WNAME[payW]}$, ${(bps / 100).toFixed(2)}%.`;
                },
              },
            )
          }
        >
          Swap {v.toLocaleString("en-US")} {WNAME[payW]}$ for {WNAME[world]}$
        </Button>
      )}
      {account.address && !over && !betMode && v > 0 && (
        <button type="button" onClick={() => setBetMode(true)} className="self-start text-xs text-ink-2 underline decoration-[color:var(--line-2)] underline-offset-[3px] hover:text-ink">
          Or bet ${v.toLocaleString("en-US")} USDC on {WNAME[world]} in one step
        </button>
      )}
      </StickyCta>
      {over && v > 0 && (
        <p className="text-xs text-ink-2">
          You hold {usd(have, 2)} {WNAME[payW]}$, so this bets straight from USDC.
        </p>
      )}
      {closed ? (
        <p className="text-xs text-ink-2">
          Odds trading stopped at <When ts={cutoff} />
          {ev.kind === "oracle" ? ", in the last stretch before resolution, when the pool lags the price feed the most." : "."}
        </p>
      ) : cutoff < ev.closeTs ? (
        <p className="text-xs text-ink-3">
          Odds trading stops at <When ts={cutoff} />, before the worlds close.
        </p>
      ) : null}
    </div>
  );
}

/** 0.98 → "98¢"; below 1¢ "<1¢". */
function cents(p: number, dp = 0): string {
  const c = p * 100;
  if (c > 0 && c < 1 && dp === 0) return "<1¢";
  if (c < 100 && c > 99 && dp === 0) return ">99¢";
  return `${c.toFixed(dp)}¢`;
}

function ResolvedNote({ view, acct }: TicketProps) {
  const { run, busy } = useTrader();
  const { now } = useData();
  const ev = view.event;
  const w = (ev.outcome ?? 0) as World;
  const has = acct && !acct.landed && (acct.bal[w] > 0 || acct.pos[w].some((p) => p.size !== 0));
  // program v2: only the owner can land in the first 10 minutes after the resolve transaction; then anyone can, and the keeper does
  const ownerWindowLeft = landWindow(ev).opensToAll - now;
  return (
    <div className="flex flex-col gap-3 text-sm">
      <p className="text-ink-2">
        This event resolved <span className={w === 0 ? "text-yes" : "text-no-ink"}>{WNAME[w]}</span>. The {WNAME[w === 0 ? 1 : 0]} world is void; {WNAME[w]}$ redeem 1:1 and {WNAME[w]}-world positions land in Reality at their entry prices.
      </p>
      {has ? (
        <>
          <Button
            size="lg"
            loading={busy === "land"}
            onClick={() => run({ kind: "land", eventId: ev.id }, { pending: "Landing your position…", done: "Landed", describe: landSummary })}
          >
            Land now
          </Button>
          <p className="text-xs leading-[18px] text-ink-3">
            {ownerWindowLeft > 0
              ? `For the next ${countdown(ownerWindowLeft)} only you can land this account. After that the keeper lands it for you automatically.`
              : "The keeper lands accounts automatically. Landing now just does it straight away."}
          </p>
        </>
      ) : (
        <p className="text-xs text-ink-3">{acct?.landed ? "This account has landed: positions moved to Reality, and dollars with no positions were paid to your wallet." : "You have nothing to land in this event."}</p>
      )}
    </div>
  );
}


