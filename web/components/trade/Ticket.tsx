"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { EventView, AccountView } from "@/lib/data/derive";
import type { World, WorldAccount } from "@/lib/data/types";
import { useData } from "@/components/data/DataProvider";
import { useTrader, useUserState } from "@/lib/tx/useTrader";
import { useActiveAccount } from "@/components/wallet/WalletProviders";
import { Button, Num, Segmented, Term, Kbd } from "@/components/ui/primitives";
import { fillPrice, previewTrade, TAKER_FEE_BPS, MAX_PREMIUM_BPS } from "@/lib/math/perp";
import { quoteSwap } from "@/lib/math/pmamm";
import { odds, pct, qty, signedUsd, usd } from "@/lib/format";
import { flySplit } from "./fly";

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
  const open = ev.status === "open";
  const tone = world === 0 ? "yes" : "no";
  const p = view.pAmm ?? 0.5;

  return (
    <div
      className={`relative flex flex-col rounded-[14px] border bg-surface transition-colors duration-300 ${
        isReality ? "border-line" : world === 0 ? "border-[color:color-mix(in_srgb,var(--yes)_45%,var(--line))]" : "border-[color:color-mix(in_srgb,var(--no)_45%,var(--line))]"
      }`}
    >
      {!isReality && (
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute inset-x-0 top-0 h-28 rounded-t-[14px] transition-colors duration-300 ${world === 0 ? "bg-yes-tint" : "bg-no-tint"}`}
          style={{ maskImage: "linear-gradient(to bottom, black, transparent)", WebkitMaskImage: "linear-gradient(to bottom, black, transparent)" }}
        />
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
                  className={`flex h-12 items-center justify-between rounded-[10px] border px-3.5 text-sm font-medium transition-colors disabled:opacity-40 ${
                    on
                      ? w === 0
                        ? "border-yes bg-yes text-[color:var(--on-yes)]"
                        : "border-no bg-no text-[color:var(--on-no)]"
                      : "border-line bg-surface text-ink-2 hover:text-ink"
                  }`}
                >
                  <span>{WNAME[w]} world</span>
                  <span className="num opacity-80">{open ? odds(pr) : ev.outcome === w ? "Won" : "Void"}</span>
                </button>
              );
            })}
          </div>
        )}

        <Balances {...props} />

        {!isReality && open && (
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
          {tab === "trade" && (open || isReality) && <TradeForm {...props} tone={tone} />}
          {tab === "split" && <SplitForm {...props} />}
          {tab === "odds" && open && !isReality && <OddsForm {...props} />}
          {!open && !isReality && <ResolvedNote {...props} />}
        </div>
      </div>
    </div>
  );
}

function Balances({ view, acct, av, world }: TicketProps) {
  const { usdc } = useUserState();
  const ev = view.event;
  const isReality = ev.kind === "reality";
  const { run, busy } = useTrader();
  const account = useActiveAccount();
  return (
    <div className="mt-4 grid grid-cols-3 gap-2 text-xs">
      <div className="min-w-0">
        <div className="text-ink-2">USDC</div>
        <div className="num mt-0.5 truncate text-sm font-medium text-ink">{account.address ? usd(usdc, 2) : "—"}</div>
      </div>
      {isReality ? (
        <>
          <div className="min-w-0">
            <div className="text-ink-2">Margin</div>
            <div className="num mt-0.5 truncate text-sm font-medium text-ink">{acct ? usd(acct.bal[0], 2) : "—"}</div>
          </div>
          <div className="min-w-0">
            <div className="text-ink-2">Equity</div>
            <div className="num mt-0.5 truncate text-sm font-medium text-ink">{av ? usd(av.equity[0], 2) : "—"}</div>
          </div>
        </>
      ) : (
        ([0, 1] as World[]).map((w) => (
          <div key={w} className="min-w-0" data-balance={w}>
            <div className={w === world ? (w === 0 ? "text-yes" : "text-no") : "text-ink-2"}>
              <Term tip={w === 0 ? "YES dollars: worth $1 if YES happens, $0 if not. They are your margin in the YES world." : "NO dollars: worth $1 if NO happens, $0 if not. They are your margin in the NO world."}>
                {WNAME[w]}$
              </Term>
            </div>
            <div className="num mt-0.5 truncate rounded-[4px] text-sm font-medium text-ink" data-fly-target={w}>
              {acct ? usd(acct.bal[w], 2) : "—"}
            </div>
          </div>
        ))
      )}
      {account.address && usdc < 1 && (
        <div className="col-span-3 mt-1 flex items-center justify-between rounded-[8px] bg-raised px-3 py-2 text-xs text-ink-2">
          <span>You have no practice USDC yet.</span>
          <button
            type="button"
            className="font-medium text-ink hover:underline"
            disabled={busy === "faucet"}
            onClick={() => run({ kind: "faucet" }, { pending: "Sending 1,000 practice USDC…", done: "Added 1,000 practice USDC" })}
          >
            Get 1,000
          </button>
        </div>
      )}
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

  const needSplit = !acct || (av?.free[w] ?? 0) < margin;
  const notional = Math.abs(size) * (preview?.fill ?? markW);
  const tooSmall = margin <= 0;
  const disabledReason = !account.address
    ? null
    : tooSmall
      ? "Enter the margin to use."
      : preview?.capBreak
        ? "That size would push this world's price more than 15% from spot. Lower the size or leverage."
        : null;

  const submit = () => {
    if (!preview || disabledReason || needSplit) return;
    const verb = side === "long" ? "long" : "short";
    run(
      { kind: "trade", eventId: ev.id, world: w, marketIdx, size, maxSlippageBps: 75 },
      {
        pending: isReality ? `Opening ${verb} ${qty(Math.abs(size))} ${mv?.symbol}…` : `Opening ${verb} in the ${WNAME[w]} world…`,
        done: isReality ? `Opened ${verb} ${qty(Math.abs(size))} ${mv?.symbol}` : `Opened ${verb} ${qty(Math.abs(size))} ${mv?.symbol} in the ${WNAME[w]} world`,
      },
    );
  };

  const splitAmt = Math.max(10, Math.ceil(margin - (av?.free[w] ?? 0)));

  return (
    <div className="flex flex-col gap-4">
      {ev.markets.length > 1 && (
        <div role="radiogroup" aria-label="Market" className="flex flex-wrap gap-1.5">
          {view.markets.map((mm, i) => (
            <button
              key={mm.symbol}
              type="button"
              role="radio"
              aria-checked={i === marketIdx}
              onClick={() => onMarket(i)}
              className={`num flex h-8 items-center gap-2 rounded-full border px-3 text-xs transition-colors ${
                i === marketIdx ? "border-line-2 bg-raised text-ink" : "border-line text-ink-2 hover:text-ink"
              }`}
            >
              <span className="font-medium">{mm.symbol}</span>
              <span className="text-ink-2">{usd(mm.worlds[w].mark)}</span>
            </button>
          ))}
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
        <Row label="Notional" value={usd(notional, 2)} />
        <Row label={<Term tip="The average price you get. Larger trades move this world's price more.">Entry price</Term>} value={preview ? usd(preview.fill) : "—"} />
        <Row label="Price impact" value={preview ? pct(Math.abs(preview.impact), 3) : "—"} />
        <Row label={`Fee (${TAKER_FEE_BPS / 100}%)`} value={preview ? usd(preview.fee, 2) : "—"} />
        <Row
          label={<Term tip="If this world's price reaches this level, the position is closed to protect the vault. It uses your whole balance in this world.">Liquidation price</Term>}
          value={preview?.liqPrice ? <span className="text-down">{usd(preview.liqPrice)}</span> : "—"}
        />
      </div>

      {!isReality && preview && (
        <OutcomePreview view={view} world={w} side={side} size={size} entry={preview.fill} liq={preview.liqPrice} symbol={mv?.symbol ?? ""} acct={acct} />
      )}

      {!account.address ? (
        <Button size="lg" onClick={() => window.dispatchEvent(new Event("ifonly:open-wallet"))}>
          Connect to trade
        </Button>
      ) : needSplit && !tooSmall ? (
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
      <p className="hidden text-xs text-ink-3 lg:flex lg:flex-wrap lg:items-center lg:gap-1.5">
        {!isReality && (
          <>
            <Kbd>Y</Kbd>
            <Kbd>N</Kbd> world,
          </>
        )}
        <Kbd>L</Kbd>
        <Kbd>S</Kbd> side, <Kbd>M</Kbd> margin, <Kbd>Enter</Kbd> to open
      </p>
    </div>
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
  liq: number | null;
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
                  {liq ? (
                    <>
                      , liquidated at <span className="text-down">{usd(liq)}</span>.
                    </>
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
  const isReality = ev.kind === "reality" || ev.status !== "open";
  const [mode, setMode] = useState<"split" | "merge">("split");
  const [amt, setAmt] = useState("100");
  const src = useRef<HTMLDivElement>(null);
  const v = Number(amt) || 0;
  const maxMerge = av ? Math.max(0, isReality ? av.free[(ev.outcome ?? 0) as World] : Math.min(av.free[0], av.free[1])) : 0;
  const over = mode === "split" ? v > usdc + 1e-9 : v > maxMerge + 1e-9;

  const go = async () => {
    if (!v || over) return;
    const label = `$${v.toLocaleString("en-US")}`;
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
      <Segmented<"split" | "merge">
        label="Split or merge"
        size="sm"
        value={mode}
        onChange={setMode}
        options={isReality ? [{ value: "split", label: "Deposit" }, { value: "merge", label: "Withdraw" }] : [{ value: "split", label: "Split" }, { value: "merge", label: "Merge" }]}
      />
      <div ref={src}>
        <div className="mb-1.5 flex items-baseline justify-between text-xs">
          <label htmlFor="split-amt" className="text-ink-2">
            Amount
          </label>
          <span className="num text-ink-3">{mode === "split" ? `USDC ${usd(usdc, 2)}` : `Can ${isReality ? "withdraw" : "merge"} ${usd(maxMerge, 2)}`}</span>
        </div>
        <NumberInput id="split-amt" value={amt} onChange={setAmt} suffix={mode === "split" ? "USDC" : isReality ? "USDC" : "pairs"} label="Amount" onEnter={go} />
      </div>
      {!isReality && (
        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 text-xs">
          <div className="rounded-[8px] bg-yes-tint px-3 py-2">
            <div className="text-yes">{mode === "split" ? "You get" : "You give"}</div>
            <div className="num mt-0.5 text-sm font-medium text-ink">{usd(v, 2)} YES$</div>
          </div>
          <span className="text-ink-3">and</span>
          <div className="rounded-[8px] bg-no-tint px-3 py-2">
            <div className="text-no">{mode === "split" ? "You get" : "You give"}</div>
            <div className="num mt-0.5 text-sm font-medium text-ink">{usd(v, 2)} NO$</div>
          </div>
        </div>
      )}
      <p className="text-xs leading-[18px] text-ink-2">
        {isReality
          ? "Margin for plain perps. Withdraw what your positions do not use at any time."
          : mode === "split"
            ? "Each dollar becomes one YES$ and one NO$. Only one world will happen, so the same dollar is margin in both worlds at once."
            : "One YES$ plus one NO$ always make one dollar. Merge them back into USDC at any time, free."}
      </p>
      {!account.address ? (
        <Button size="lg" onClick={() => window.dispatchEvent(new Event("ifonly:open-wallet"))}>
          Connect to {isReality ? "deposit" : "split"}
        </Button>
      ) : (
        <Button size="lg" disabled={!v || over} loading={busy === mode} onClick={go}>
          {isReality ? (mode === "split" ? "Deposit" : "Withdraw") : mode === "split" ? "Split" : "Merge"} ${v.toLocaleString("en-US")}
        </Button>
      )}
      {over && v > 0 && (
        <p className="text-xs text-ink-2">
          {mode === "split" ? "That is more USDC than you hold. Get practice USDC from the wallet menu." : "That is more than you can free up. Positions keep their margin."}
        </p>
      )}
      {acct && !isReality && (
        <p className="num text-xs text-ink-3">
          Total split in this event: {usd(ev.totalSplit, 0)}
        </p>
      )}
    </div>
  );
}

function OddsForm({ view, acct, world, onWorld }: TicketProps) {
  const { snapshot } = useData();
  const { run, busy, account } = useTrader();
  const [amt, setAmt] = useState("50");
  const ev = view.event;
  const pool = ev.pool;
  const dir = world === 0 ? "noToYes" : "yesToNo";
  const payW: World = world === 0 ? 1 : 0;
  const v = Number(amt) || 0;
  const q = useMemo(() => {
    if (!pool || !view.L || v <= 0) return null;
    return quoteSwap(pool.x, pool.y, view.L, dir, v, snapshot?.config.swapFeeBps ?? 30);
  }, [pool, view.L, v, dir, snapshot?.config.swapFeeBps]);
  const have = acct?.bal[payW] ?? 0;
  const over = v > have + 1e-9;
  const closed = (snapshot?.now ?? 0) >= ev.closeTs;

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
      <div>
        <div className="mb-1.5 flex items-baseline justify-between text-xs">
          <label htmlFor="odds-amt" className="text-ink-2">
            You pay
          </label>
          <span className="num text-ink-3">
            {WNAME[payW]}$ {usd(have, 2)}
          </span>
        </div>
        <NumberInput id="odds-amt" value={amt} onChange={setAmt} suffix={`${WNAME[payW]}$`} label="You pay" />
      </div>
      <div className="border-t border-line pt-3">
        <Row label="You receive" value={q ? `${usd(q.out, 2)} ${WNAME[world]}$` : "—"} strong />
        <Row label="Rate" value={q ? `${q.avgPrice.toFixed(4)} ${WNAME[world]}$ per ${WNAME[payW]}$` : "—"} />
        <Row label={<Term tip="How much worse your average rate is than the pool's current rate, because your trade moves the odds.">Price impact</Term>} value={q ? pct(Math.max(0, q.impact), 2) : "—"} />
        <Row label="Fee (0.30%)" value={q ? `${usd(q.fee, 2)} ${WNAME[payW]}$` : "—"} />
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
      <p className="text-xs leading-[18px] text-ink-2">
        Selling {WNAME[payW]}$ for {WNAME[world]}$ is a bet on {WNAME[world]}. The {WNAME[world]}$ you receive is also margin in the {WNAME[world]} world, so one dollar buys about {view.pAmm ? (1 / (world === 0 ? view.pAmm : 1 - view.pAmm)).toFixed(2) : "—"} dollars of margin there.
      </p>
      {!account.address ? (
        <Button size="lg" onClick={() => window.dispatchEvent(new Event("ifonly:open-wallet"))}>
          Connect to buy odds
        </Button>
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
              { pending: `Swapping ${v} ${WNAME[payW]}$ for ${WNAME[world]}$…`, done: `Swapped ${v} ${WNAME[payW]}$ for ${usd(q.out, 2).replace("$", "")} ${WNAME[world]}$` },
            )
          }
        >
          Swap {v.toLocaleString("en-US")} {WNAME[payW]}$ for {WNAME[world]}$
        </Button>
      )}
      {over && v > 0 && <p className="text-xs text-ink-2">You hold {usd(have, 2)} {WNAME[payW]}$. Split dollars first to get more.</p>}
      {closed && <p className="text-xs text-ink-2">Odds trading closed 15 minutes before resolution.</p>}
    </div>
  );
}

function ResolvedNote({ view, acct }: TicketProps) {
  const { run, busy } = useTrader();
  const ev = view.event;
  const w = (ev.outcome ?? 0) as World;
  const has = acct && !acct.landed && (acct.bal[w] > 0 || acct.pos[w].some((p) => p.size !== 0));
  return (
    <div className="flex flex-col gap-3 text-sm">
      <p className="text-ink-2">
        This event resolved <span className={w === 0 ? "text-yes" : "text-no"}>{WNAME[w]}</span>. The {WNAME[w === 0 ? 1 : 0]} world is void; {WNAME[w]}$ redeem 1:1 and {WNAME[w]}-world positions land in Reality at their entry prices.
      </p>
      {has ? (
        <Button
          size="lg"
          loading={busy === "land"}
          onClick={() => run({ kind: "land", eventId: ev.id }, { pending: "Landing your position…", done: "Landed in Reality" })}
        >
          Land position
        </Button>
      ) : (
        <p className="text-xs text-ink-3">{acct?.landed ? "Your positions here have landed in Reality." : "You have nothing to land in this event."}</p>
      )}
    </div>
  );
}


