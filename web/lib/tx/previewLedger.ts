/**
 * DEV-ONLY preview ledger: applies the program's rules locally so the terminal can be exercised
 * against the preview simulator. Used only when the data mode is "mock". Never touches a chain.
 */
import { fillPrice, IM_BPS, LAND_FEE_BPS, TAKER_FEE_BPS, breaksPremiumCap } from "@/lib/math/perp";
import { quoteSwap, swapFeeAt } from "@/lib/math/pmamm";
import type { Snapshot } from "@/lib/data/source";
import type { EventAccount, Pos, World, WorldAccount } from "@/lib/data/types";
import { deriveAccount, deriveEvent } from "@/lib/data/derive";

export interface PreviewLedger {
  usdc: number;
  accounts: Record<string, WorldAccount>;
}

const key = (owner: string) => `ifonly.preview.ledger.${owner}`;

export function loadLedger(owner: string): PreviewLedger {
  try {
    const raw = localStorage.getItem(key(owner));
    if (raw) return JSON.parse(raw) as PreviewLedger;
  } catch {}
  return { usdc: 0, accounts: {} };
}

export function saveLedger(owner: string, l: PreviewLedger) {
  localStorage.setItem(key(owner), JSON.stringify(l));
  window.dispatchEvent(new CustomEvent("ifonly:ledger", { detail: owner }));
}

function emptyAccount(owner: string, ev: EventAccount): WorldAccount {
  const n = Math.max(1, ev.markets.length);
  return {
    address: `preview-${ev.id}-${owner.slice(0, 6)}`,
    owner,
    eventId: ev.id,
    bal: [0, 0],
    pos: [Array.from({ length: n }, () => ({ size: 0, entry: 0 })), Array.from({ length: n }, () => ({ size: 0, entry: 0 }))],
    landed: false,
    realizedPnl: [0, 0],
    feesPaid: 0,
  };
}

export class LedgerError extends Error {}

function fakeSig(): string {
  const chars = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  let s = "";
  for (let i = 0; i < 64; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return s;
}

function getEvent(snap: Snapshot, id: number): EventAccount {
  const ev = snap.events.find((e) => e.id === id);
  if (!ev) throw new LedgerError("That event does not exist.");
  return ev;
}

export function previewFaucet(owner: string, amount = 1000) {
  const l = loadLedger(owner);
  l.usdc += amount;
  saveLedger(owner, l);
  return { sig: fakeSig() };
}

export function previewSplit(owner: string, snap: Snapshot, eventId: number, usd: number) {
  const ev = getEvent(snap, eventId);
  const l = loadLedger(owner);
  if (usd <= 0) throw new LedgerError("Enter an amount above zero.");
  if (l.usdc + 1e-9 < usd) throw new LedgerError(`You have ${l.usdc.toFixed(2)} USDC. Get practice USDC from the faucet first.`);
  const a = l.accounts[eventId] ?? emptyAccount(owner, ev);
  l.usdc -= usd;
  if (ev.kind === "reality" || ev.status !== "open") a.bal[ev.outcome ?? 0] += usd;
  else {
    a.bal[0] += usd;
    a.bal[1] += usd;
  }
  l.accounts[eventId] = a;
  saveLedger(owner, l);
  return { sig: fakeSig() };
}

export function previewMerge(owner: string, snap: Snapshot, eventId: number, usd: number) {
  const ev = getEvent(snap, eventId);
  const l = loadLedger(owner);
  const a = l.accounts[eventId];
  if (!a) throw new LedgerError("You have no balance in this event yet.");
  const v = deriveEvent(ev, snap.oracles, snap.now);
  const av = deriveAccount(a, v);
  if (ev.kind === "reality" || ev.status !== "open") {
    const w = (ev.outcome ?? 0) as World;
    if (av.free[w] + 1e-9 < usd) throw new LedgerError("That would leave too little margin for your open positions.");
    a.bal[w] -= usd;
  } else {
    const max = Math.min(av.free[0], av.free[1]);
    if (max + 1e-9 < usd) throw new LedgerError(`You can merge up to $${Math.max(0, max).toFixed(2)}: you need one YES$ and one NO$ for each dollar, and open positions keep their margin.`);
    a.bal[0] -= usd;
    a.bal[1] -= usd;
  }
  l.usdc += usd;
  saveLedger(owner, l);
  return { sig: fakeSig() };
}

export function previewSwap(owner: string, snap: Snapshot, eventId: number, dir: "noToYes" | "yesToNo", amountIn: number) {
  const ev = getEvent(snap, eventId);
  if (!ev.pool || ev.status !== "open") throw new LedgerError("Odds trading has closed for this event.");
  if (snap.now >= ev.closeTs) throw new LedgerError("Trading in this event has closed.");
  const l = loadLedger(owner);
  const a = l.accounts[eventId];
  const wIn: World = dir === "noToYes" ? 1 : 0;
  if (!a || a.bal[wIn] + 1e-9 < amountIn) throw new LedgerError(`You need ${amountIn.toFixed(2)} ${wIn === 0 ? "YES$" : "NO$"}. Split dollars first.`);
  const v = deriveEvent(ev, snap.oracles, snap.now);
  const q = quoteSwap(ev.pool.x, ev.pool.y, v.L ?? ev.pool.l0, dir, amountIn, swapFeeAt(snap.config, ev.pool.t0, ev.resolveTs, snap.now));
  a.bal[wIn] -= amountIn;
  a.bal[wIn === 0 ? 1 : 0] += q.out;
  a.feesPaid += q.fee;
  const av = deriveAccount(a, v);
  if (av.equity[wIn] + 1e-9 < av.im[wIn]) throw new LedgerError("That swap would leave your positions in that world under-margined.");
  saveLedger(owner, l);
  return { sig: fakeSig(), out: q.out };
}

export function previewTrade(owner: string, snap: Snapshot, eventId: number, world: World, marketIdx: number, sizeDelta: number) {
  const ev = getEvent(snap, eventId);
  const v = deriveEvent(ev, snap.oracles, snap.now);
  if (!v.tradable) throw new LedgerError("Trading in this event's worlds has closed.");
  if (ev.kind === "reality" && world !== 0) throw new LedgerError("Reality has one world.");
  const m = ev.markets[marketIdx];
  const mv = v.markets[marketIdx];
  if (!m || !mv) throw new LedgerError("That market does not exist.");
  const skew = m.worlds[world].skew;
  if (breaksPremiumCap(skew, m.skewScale, sizeDelta)) throw new LedgerError("That size would push this world's price more than 15% from spot. Try a smaller size.");
  const fill = fillPrice(mv.spot, skew, m.skewScale, sizeDelta);
  const l = loadLedger(owner);
  const a = l.accounts[eventId] ?? emptyAccount(owner, ev);
  while (a.pos[world].length < ev.markets.length) a.pos[world].push({ size: 0, entry: 0 });
  const p: Pos = a.pos[world][marketIdx];
  const fee = (Math.abs(sizeDelta) * fill * TAKER_FEE_BPS) / 10_000;
  let realized = 0;
  const reducing = p.size !== 0 && Math.sign(p.size) !== Math.sign(sizeDelta);
  if (p.size === 0 || Math.sign(p.size) === Math.sign(sizeDelta)) {
    const ns = p.size + sizeDelta;
    p.entry = (p.size * p.entry + sizeDelta * fill) / ns;
    p.size = ns;
  } else {
    const closing = Math.min(Math.abs(sizeDelta), Math.abs(p.size)) * Math.sign(p.size);
    realized = closing * (fill - p.entry);
    const rest = sizeDelta + closing;
    p.size -= closing;
    if (Math.abs(p.size) < 1e-12) {
      p.size = 0;
      p.entry = 0;
    }
    if (Math.abs(rest) > 1e-12) {
      p.size = rest;
      p.entry = fill;
    }
  }
  a.bal[world] += realized - fee;
  a.realizedPnl[world] += realized;
  a.feesPaid += fee;
  const av = deriveAccount(a, v, IM_BPS);
  if (!reducing && av.equity[world] + 1e-9 < av.im[world]) {
    throw new LedgerError(
      `Not enough ${world === 0 ? "YES$" : "NO$"} margin. You need ${av.im[world].toFixed(2)} and have ${av.equity[world].toFixed(2)}. Split more dollars or lower the size.`,
    );
  }
  l.accounts[eventId] = a;
  saveLedger(owner, l);
  return { sig: fakeSig(), fill, fee, realized };
}

export function previewLand(owner: string, snap: Snapshot, eventId: number) {
  const ev = getEvent(snap, eventId);
  if (ev.status === "open") throw new LedgerError("This event has not resolved yet.");
  const l = loadLedger(owner);
  const a = l.accounts[eventId];
  if (!a || a.landed) throw new LedgerError("Nothing to land in this event.");
  const w = (ev.outcome ?? 0) as World;
  const reality = snap.events.find((e) => e.id === 0)!;
  const r = l.accounts[0] ?? emptyAccount(owner, reality);
  const fee = (a.bal[w] * LAND_FEE_BPS) / 10_000;
  r.bal[0] += a.bal[w] - fee;
  ev.markets.forEach((m, i) => {
    const p = a.pos[w][i];
    if (!p || p.size === 0) return;
    const ri = reality.markets.findIndex((rm) => rm.assetId === m.assetId);
    if (ri < 0) return;
    const rp = r.pos[0][ri];
    if (rp.size === 0 || Math.sign(rp.size) === Math.sign(p.size)) {
      const ns = rp.size + p.size;
      rp.entry = (rp.size * rp.entry + p.size * p.entry) / ns;
      rp.size = ns;
    } else {
      // net against an opposite Reality position at weighted entries
      const ns = rp.size + p.size;
      rp.entry = Math.abs(p.size) > Math.abs(rp.size) ? p.entry : rp.entry;
      rp.size = ns;
    }
  });
  a.bal = [0, 0];
  a.pos = [a.pos[0].map(() => ({ size: 0, entry: 0 })), a.pos[1].map(() => ({ size: 0, entry: 0 }))];
  a.landed = true;
  l.accounts[0] = r;
  l.accounts[eventId] = a;
  saveLedger(owner, l);
  return { sig: fakeSig() };
}
