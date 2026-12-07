// If Only bots: market makers and personas that trade the live devnet program. They are bots, and the
// indexer labels their addresses as bots (iff_bots). One process, one transaction every BOT_MIN_S..BOT_MAX_S
// seconds across all bots, to keep devnet SOL use low.
//
// Env: BOTS_DIR (keys/bots), KEEPER_KEYPAIR (pays for top-ups), FAUCET_KEYPAIR (test-USDC mint authority),
//      BOT_MIN_S (20), BOT_MAX_S (60), BOT_FLASH_N (2), BOT_HOURLY_N (2), BOT_DAILY_N (4), BOT_OTHER_N (3).
import * as fs from "fs";
import * as path from "path";
import { Keypair, PublicKey, TransactionInstruction } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, createMintToInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { conn, sdk, send, log, errMsg, sleep, nowS, big, keyPath, loadKey, guardProcess, USD } from "./common";
import { computeBudgetIx, EventAccount, WorldAccount, decodeText } from "../../sdk/src/client";
import { KIND, STATUS, REALITY_ID } from "../../sdk/src/pda";
import { quoteFill, worldRisk } from "../../sdk/src/perp";
import { quoteSwap, poolPrice, cdf, liquidityAt } from "../../sdk/src/pmamm";
import { PERSONAS, Persona } from "./personas";

guardProcess();

const BOTS_DIR = keyPath("BOTS_DIR", "keys/bots");
const keeper = loadKey(keyPath("KEEPER_KEYPAIR", "keys/keeper.json"));
const faucet = loadKey(keyPath("FAUCET_KEYPAIR", "keys/faucet.json"));
const MIN_S = Number(process.env.BOT_MIN_S ?? 20);
const MAX_S = Number(process.env.BOT_MAX_S ?? 60);
const N_FLASH = Number(process.env.BOT_FLASH_N ?? 2);
const N_HOURLY = Number(process.env.BOT_HOURLY_N ?? 2);
const N_DAILY = Number(process.env.BOT_DAILY_N ?? 4);
const N_OTHER = Number(process.env.BOT_OTHER_N ?? 3);
const MIN_SOL = 0.006 * 1e9;
const USDC_FLOOR = 3_000n * USD;
const USDC_TOPUP = 25_000n * USD;

type Bot = { kp: Keypair; p: Persona; idx: number };
/** Events the apps hide (deployments/devnet.json "delisted"): bots never touch them. */
const DELISTED = new Set((process.env.IFONLY_DELISTED ?? "2,3,6").split(",").filter(Boolean).map(Number));
const bots: Bot[] = [];

const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T>(xs: T[]): T => xs[Math.floor(Math.random() * xs.length)];
const hash = (s: string) => {
  let h = 2166136261;
  for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
};
const sizeOf = (usd: number, price: bigint) => BigInt(Math.max(1, Math.round((usd / (Number(price) / 1e6)) * 1e6)));
const abs = (v: bigint) => (v < 0n ? -v : v);

// ------------------------------------------------------------------ state

type Ev = { id: bigint; a: EventAccount };
let cfg: any;
let evs: Ev[] = [];
let prices = new Map<number, bigint>();
let acctCache = new Map<string, WorldAccount | null>();
const beliefs = new Map<string, number>(); // `${bot}:${event}` → belief P(YES)
const spotHist: { t: number; p: bigint[] }[] = [];

async function refresh() {
  cfg = await sdk.config(true);
  evs = (await sdk.allEvents()).map((x) => ({ id: big(x.account.id), a: x.account }));
  const os = await sdk.allOracles();
  for (const o of os) prices.set(o.account.assetId, big(o.account.price));
  spotHist.push({ t: nowS(), p: [0, 1, 2].map((a) => prices.get(a) ?? 0n) });
  while (spotHist.length > 60) spotHist.shift();
  acctCache.clear();
}

const evPrices = (e: EventAccount) => Array.from({ length: 3 }, (_, m) => (m < e.nMarkets ? prices.get(e.markets[m].assetId) ?? 0n : 0n));

async function acct(eventId: bigint, owner: PublicKey) {
  const k = `${eventId}:${owner.toBase58()}`;
  if (!acctCache.has(k)) acctCache.set(k, await sdk.worldAccount(eventId, owner));
  return acctCache.get(k)!;
}

/** Which bots trade an event: a stable subset sized by the event's horizon (rent is not refundable). */
function participants(e: Ev): Bot[] {
  if (e.id === REALITY_ID) return bots;
  const span = Number(big(e.a.resolveTs)) - Number(big(e.a.createdTs));
  const n = span <= 30 * 60 ? N_FLASH : span <= 3 * 3600 ? N_HOURLY : span <= 2 * 86400 && e.a.creator.equals(keeper.publicKey) ? N_DAILY : N_OTHER;
  const order = [...bots].sort((a, b) => hash(`${e.id}:${a.idx}`) - hash(`${e.id}:${b.idx}`));
  // the arbitrageur joins every event it can, so p_perp tracks p_amm
  // (on flash events only every other one, because each world account costs ~0.0027 SOL of rent)
  const arbBot = bots.find((b) => b.p.style === "arb");
  const arb = arbBot && (span > 30 * 60 || Number(e.id) % 2 === 0) ? arbBot : undefined;
  const chosen = order.filter((b) => b !== arb).slice(0, Math.max(0, n - (arb ? 1 : 0)));
  return arb && n > 0 ? [arb, ...chosen] : chosen;
}

// ------------------------------------------------------------------ beliefs

const VOL = [0.75, 0.5, 0.65]; // annualised, SOL BTC ETH

/** Fair P(YES) for an oracle event from spot, threshold and time left (lognormal, zero drift). */
function fairOracle(e: EventAccount): number {
  const S = Number(prices.get(e.condAsset) ?? 0n);
  const K = Number(big(e.condThreshold));
  if (!S || !K) return 0.5;
  const tau = Math.max(30, Number(big(e.resolveTs)) - nowS()) / (365 * 86400);
  const z = Math.log(S / K) / (VOL[e.condAsset] * Math.sqrt(tau));
  const p = cdf(z);
  return e.condCmp === 0 ? p : 1 - p;
}

function belief(b: Bot, e: Ev): number {
  const k = `${b.idx}:${e.id}`;
  let prev = beliefs.get(k);
  const pool = poolPrice(e.a as any);
  if (prev === undefined) prev = e.a.kind === KIND.ORACLE ? fairOracle(e.a) : pool;
  let target: number;
  if (e.a.kind === KIND.ORACLE) {
    const fair = fairOracle(e.a);
    // momentum bots lean with the last few minutes of the condition asset; contrarians lean against it
    const h = spotHist.length > 6 ? spotHist[spotHist.length - 7] : spotHist[0];
    const now = spotHist[spotHist.length - 1];
    const mom = h && now && h.p[e.a.condAsset] > 0n ? Number(now.p[e.a.condAsset] - h.p[e.a.condAsset]) / Number(h.p[e.a.condAsset]) : 0;
    const lean = b.p.style === "trend" ? mom * 40 : b.p.style === "value" ? -mom * 30 : 0;
    target = fair + b.p.bias + lean;
  } else {
    // manual (macro) events: persona prior, slowly mean-reverting, plus noise
    target = 0.5 + b.p.bias * 2;
  }
  const next = Math.min(0.97, Math.max(0.03, prev + 0.35 * (target - prev) + rnd(-0.025, 0.025)));
  beliefs.set(k, next);
  return next;
}

// ------------------------------------------------------------------ funding

async function ensureUsdc(b: Bot, need = 0n) {
  const ata = getAssociatedTokenAddressSync(cfg.usdcMint, b.kp.publicKey, true, cfg.tokenProgram);
  const bal = await conn.getTokenAccountBalance(ata).then((r) => BigInt(r.value.amount)).catch(() => -1n);
  if (bal >= USDC_FLOOR + need) return ata;
  await send(
    [
      createAssociatedTokenAccountIdempotentInstruction(keeper.publicKey, ata, b.kp.publicKey, cfg.usdcMint, cfg.tokenProgram),
      createMintToInstruction(cfg.usdcMint, ata, faucet.publicKey, USDC_TOPUP, [], cfg.tokenProgram),
    ],
    [keeper, faucet],
  );
  log(`${b.p.name}: minted ${Number(USDC_TOPUP) / 1e6} test USDC`);
  return ata;
}

// ------------------------------------------------------------------ actions

type Act = { ixs: TransactionInstruction[]; what: string; cu?: number };

async function joinEvent(b: Bot, e: Ev): Promise<Act> {
  // long-horizon events (macro, daily) get bigger deposits so the bots can hold a visible fork
  const span = Number(big(e.a.resolveTs)) - nowS();
  const mult = e.id === REALITY_ID ? 2 : span > 6 * 3600 ? 3 : span > 30 * 60 ? 1.5 : 1;
  const dep = BigInt(Math.round(rnd(b.p.deposit[0], b.p.deposit[1]) * mult)) * USD;
  const ata = await ensureUsdc(b, dep);
  const ixs = [await sdk.openAccountIx(b.kp.publicKey, e.id), await sdk.splitIx(b.kp.publicKey, e.id, dep, ata)];
  return { ixs, what: `join #${e.id} deposit $${Number(dep) / 1e6}` };
}

/** Swap toward the bot's belief. */
async function swapAct(b: Bot, e: Ev, a: WorldAccount): Promise<Act | null> {
  if (e.id === REALITY_ID || e.a.status !== STATUS.OPEN) return null;
  const p = poolPrice(e.a as any);
  const bel = belief(b, e);
  const diff = bel - p;
  if (Math.abs(diff) < (b.p.style === "mm" ? 0.004 : 0.015)) return null;
  const dir: 0 | 1 = diff > 0 ? 0 : 1; // 0: pay NO$, get YES$
  const inW = dir === 0 ? 1 : 0;
  const risk = worldRisk(e.a as any, a as any, inW, evPrices(e.a), cfg);
  const free = Number(risk.free) / 1e6;
  // size against the pool's current depth L_t (it shrinks toward resolution), moving part of the way to the belief
  const lT = liquidityAt(e.a.poolL0, Number(big(e.a.poolT0)), Number(big(e.a.resolveTs)), nowS()) / 1e6;
  let usd = Math.min(free * 0.5, Math.abs(diff) * lT * rnd(0.15, 0.4) * b.p.aggression);
  // market makers fade: small trades in both directions
  if (b.p.style === "mm") usd = Math.min(usd, rnd(15, 80));
  if (usd < 5) return null;
  const amountIn = BigInt(Math.round(usd * 1e6));
  const q = quoteSwap(e.a as any, dir, amountIn, cfg.swapFeeBps, nowS());
  if (!q || q.amountOut <= 0n) return null;
  const minOut = (q.amountOut * 98n) / 100n;
  return {
    ixs: [await sdk.swapIx(b.kp.publicKey, e.id, dir, amountIn, minOut, e.a)],
    cu: 400_000,
    what: `swap #${e.id} $${usd.toFixed(0)} → ${dir === 0 ? "YES" : "NO"} (p ${p.toFixed(3)} → ${q.pYesAfter.toFixed(3)}, belief ${bel.toFixed(3)})`,
  };
}

/**
 * Consensus event impact: target branch premia per world, π_yes = s·k·(1−p), π_no = −s·k·p.
 * Then p_perp = −π_no/(π_yes − π_no) = p and p·π_yes + (1−p)·π_no = 0 (the spot stays a fair average),
 * while C_yes − C_no = s·k·S is the event's impact on the asset.
 */
function impactOf(e: Ev, m: number): { s: number; k: number } {
  const asset = e.a.markets[m].assetId;
  if (e.a.kind === KIND.ORACLE) {
    const span = Number(big(e.a.resolveTs)) - Number(big(e.a.createdTs));
    const k = span <= 30 * 60 ? 0.025 : span <= 3 * 3600 ? 0.035 : 0.05;
    const s = e.a.condCmp === 0 ? 1 : -1;
    return { s, k: asset === e.a.condAsset ? k : k * 0.6 };
  }
  const q = decodeText(e.a.question).toLowerCase();
  // a hike or hot inflation print is priced as bad for crypto; anything else as good
  const s = /raise|hike|cpi|inflation|rise/.test(q) ? -1 : 1;
  const k = asset === 1 ? 0.04 : asset === 0 ? 0.055 : 0.05;
  return { s, k };
}

function targetSkew(e: Ev, w: number, m: number, p: number): number {
  const { s, k } = impactOf(e, m);
  const pi = w === 0 ? s * k * (1 - p) : -s * k * p;
  return pi * Number(big(e.a.markets[m].skewScale));
}

async function tradeAct(b: Bot, e: Ev, a: WorldAccount, mode: "open" | "arb" | "reduce"): Promise<Act | null> {
  const isReal = e.id === REALITY_ID;
  const t = nowS();
  if (!isReal && (e.a.status !== STATUS.OPEN || t > Number(big(e.a.closeTs)) - 20)) return null;
  const px = evPrices(e.a);
  let w: 0 | 1 = 0;
  let m = 0;
  let q = 0n;
  const p = isReal ? 1 : poolPrice(e.a as any);

  if (mode === "arb") {
    if (isReal) return null;
    // fix the ratio of the two worlds' premia on the headline market (and sometimes the others)
    m = Math.random() < 0.7 ? 0 : Math.floor(Math.random() * e.a.nMarkets);
    const { s } = impactOf(e, m);
    const ss = Number(big(e.a.markets[m].skewScale));
    const sy = Number(big(e.a.markets[m].worlds[0].skew));
    const sn = Number(big(e.a.markets[m].worlds[1].skew));
    const mag = Math.max(Math.abs(sy) + Math.abs(sn), Math.abs(targetSkew(e, 0, m, p)) + Math.abs(targetSkew(e, 1, m, p)) * 0.5);
    const dy = s * mag * (1 - p) - sy;
    const dn = -s * mag * p - sn;
    w = Math.abs(dy) > Math.abs(dn) ? 0 : 1;
    const d = w === 0 ? dy : dn;
    const cap = Number(sizeOf(rnd(1500, 5000) * b.p.aggression, px[m]));
    q = BigInt(Math.round(Math.sign(d) * Math.min(Math.abs(d) * 0.7, cap)));
    if (Math.abs(Number(q)) < ss * 0.0005) return null;
  } else if (mode === "reduce") {
    const open: [0 | 1, number][] = [];
    for (const ww of isReal ? [0] : [0, 1]) for (let mm = 0; mm < e.a.nMarkets; mm++) if (big(a.pos[ww][mm].size) !== 0n) open.push([ww as 0 | 1, mm]);
    if (!open.length) return null;
    [w, m] = pick(open);
    const size = big(a.pos[w][m].size);
    const frac = isReal && Math.random() < 0.5 ? 1 : rnd(0.2, 0.6);
    q = -BigInt(Math.round(Number(size) * frac));
    if (q === 0n) return null;
  } else if (isReal) {
    m = Math.floor(Math.random() * e.a.nMarkets);
    const r = worldRisk(e.a as any, a as any, 0, px, cfg);
    const eq = Number(r.equity) / 1e6;
    if (eq <= 10) return null;
    const dirn = Math.random() < 0.5 + b.p.bias ? 1 : -1;
    q = BigInt(dirn) * sizeOf(eq * rnd(b.p.leverage[0], b.p.leverage[1]) * rnd(0.2, 0.5), px[m]);
  } else {
    // push the world premia toward the consensus impact; pick the (world, market) furthest from target
    const opts: { w: 0 | 1; m: number; gap: number }[] = [];
    for (const ww of [0, 1] as const)
      for (let mm = 0; mm < e.a.nMarkets; mm++) {
        const tgt = targetSkew(e, ww, mm, p) * rnd(0.85, 1.15);
        const gap = tgt - Number(big(e.a.markets[mm].worlds[ww].skew));
        opts.push({ w: ww, m: mm, gap: gap / Number(big(e.a.markets[mm].skewScale)) });
      }
    opts.sort((x, y) => Math.abs(y.gap) - Math.abs(x.gap));
    const o = Math.random() < 0.75 ? opts[0] : pick(opts);
    w = o.w;
    m = o.m;
    const ss = Number(big(e.a.markets[m].skewScale));
    let units = o.gap * ss * rnd(0.5, 0.9);
    // near target: market makers and contrarians still trade small two-sided size for volume
    if (Math.abs(o.gap) < 0.002) {
      if (b.p.style !== "mm" && b.p.style !== "value" && Math.random() < 0.6) return null;
      units = (Math.random() < 0.5 ? 1 : -1) * Number(sizeOf(rnd(300, 1500), px[m]));
    }
    const r = worldRisk(e.a as any, a as any, w, px, cfg);
    const eq = Number(r.equity) / 1e6;
    if (eq <= 10) return null;
    const maxUnits = Number(sizeOf(Math.min(12_000, eq * 2.5), px[m]));
    units = Math.sign(units) * Math.min(Math.abs(units), maxUnits);
    q = BigInt(Math.round(units));
    const cur = big(a.pos[w][m].size);
    const postNotional = Number(r.notional) / 1e6 + (Math.abs(Number(q)) / 1e6) * (Number(px[m]) / 1e6);
    if (postNotional > eq * 6 && !(abs(cur + q) < abs(cur))) return null;
  }
  if (abs(q) < 1000n) return null;
  const fq = quoteFill(e.a as any, w, m, q, px[m], cfg);
  if (fq.overCap) return null;
  const sym = ["SOL", "BTC", "ETH"][e.a.markets[m].assetId];
  return {
    ixs: [await sdk.tradeIx(b.kp.publicKey, e.id, { world: w, marketIdx: m, sizeDelta: q, maxSlippageBps: fq.slippageBps + 40 }, e.a)],
    cu: 300_000,
    what: `${mode} #${e.id} ${isReal ? "Reality" : w === 0 ? "YES" : "NO"} ${q > 0n ? "long" : "short"} ${(Math.abs(Number(q)) / 1e6).toFixed(sym === "BTC" ? 4 : 2)} ${sym} @ ${(Number(fq.fill) / 1e6).toFixed(2)} (prem ${(fq.premiumAfter * 100).toFixed(2)}%)`,
  };
}

async function mergeAct(b: Bot, e: Ev, a: WorldAccount): Promise<Act | null> {
  const px = evPrices(e.a);
  const worlds = e.id === REALITY_ID ? [0] : e.a.status === STATUS.OPEN ? [0, 1] : [];
  if (!worlds.length) return null;
  let free = Infinity;
  for (const w of worlds) free = Math.min(free, Number(worldRisk(e.a as any, a as any, w, px, cfg).free) / 1e6, Number(big(a.bal[w])) / 1e6);
  if (!(free > 50)) return null;
  const usd = Math.floor(free * rnd(0.15, 0.4));
  if (usd < 20) return null;
  const ata = getAssociatedTokenAddressSync(cfg.usdcMint, b.kp.publicKey, true, cfg.tokenProgram);
  return { ixs: [await sdk.mergeIx(b.kp.publicKey, e.id, BigInt(usd) * USD, { ownerUsdc: ata, event: e.a })], cu: 300_000, what: `merge #${e.id} $${usd}` };
}

// ------------------------------------------------------------------ scheduler

async function step() {
  await refresh();
  const t = nowS();
  const live = evs.filter((e) => !DELISTED.has(Number(e.id)) && (e.id === REALITY_ID || (e.a.status === STATUS.OPEN && t < Number(big(e.a.closeTs)) - 20)));
  // weight: flash/hourly events get attention so their odds move; Reality gets a steady share
  const cands: { b: Bot; e: Ev; w: number }[] = [];
  for (const e of live) {
    const span = Number(big(e.a.resolveTs)) - t;
    const w = e.id === REALITY_ID ? 0.5 : span < 1800 ? 3 : span < 4 * 3600 ? 2 : 1.6;
    for (const b of participants(e)) {
      if (b.p.style === "scalper" && e.id !== REALITY_ID && Math.random() < 0.7) continue;
      cands.push({ b, e, w: w * (b.p.style === "scalper" && e.id === REALITY_ID ? 3 : 1) });
    }
  }
  const sol = new Map<string, number>();
  for (let tries = 0; tries < 6 && cands.length; tries++) {
    const tot = cands.reduce((s, c) => s + c.w, 0);
    let r = Math.random() * tot;
    const c = cands.find((x) => (r -= x.w) <= 0) ?? cands[0];
    const { b, e } = c;
    const k = b.kp.publicKey.toBase58();
    if (!sol.has(k)) sol.set(k, await conn.getBalance(b.kp.publicKey));
    if (sol.get(k)! < MIN_SOL) {
      cands.splice(cands.indexOf(c), 1);
      continue;
    }
    const a = await acct(e.id, b.kp.publicKey);
    let act: Act | null = null;
    if (!a) {
      if (sol.get(k)! < MIN_SOL + 3_000_000) continue; // world account rent
      act = await joinEvent(b, e);
    } else {
      const left = Number(big(e.a.closeTs)) - t;
      const roll = Math.random();
      const reduceP = e.id === REALITY_ID ? 0.35 : b.p.style === "lander" ? 0.05 : left < 180 ? 0.4 : 0.12;
      if (b.p.style === "arb") act = (await tradeAct(b, e, a, "arb")) ?? (await swapAct(b, e, a));
      else if (roll < reduceP) act = await tradeAct(b, e, a, "reduce");
      else if (roll < reduceP + 0.04) act = await mergeAct(b, e, a);
      else if (roll < reduceP + 0.04 + b.p.swapShare) act = (await swapAct(b, e, a)) ?? (await tradeAct(b, e, a, "open"));
      else act = (await tradeAct(b, e, a, "open")) ?? (await swapAct(b, e, a));
      // top up a thin Reality balance
      if (!act && e.id === REALITY_ID && Number(big(a.bal[0])) < 500e6) {
        const ata = await ensureUsdc(b, 2_000n * USD);
        act = { ixs: [await sdk.splitIx(b.kp.publicKey, e.id, 2_000n * USD, ata)], what: "deposit Reality $2000" };
      }
    }
    if (!act) continue;
    try {
      const ixs = act.cu ? [computeBudgetIx(act.cu), ...act.ixs] : act.ixs;
      const sig = await send(ixs, [b.kp]);
      log(`${b.p.name}: ${act.what}`, sig.slice(0, 10));
    } catch (err) {
      log(`${b.p.name}: ${act.what} failed`, errMsg(err));
    }
    return;
  }
}

async function main() {
  const files = fs.existsSync(BOTS_DIR) ? fs.readdirSync(BOTS_DIR).filter((f) => /^bot-\d+\.json$/.test(f)).sort() : [];
  files.forEach((f, i) => bots.push({ kp: loadKey(path.join(BOTS_DIR, f)), p: PERSONAS[i % PERSONAS.length], idx: i }));
  if (!bots.length) throw new Error(`no bot keys in ${BOTS_DIR}`);
  log(`${bots.length} bots: ${bots.map((b) => `${b.p.name}=${b.kp.publicKey.toBase58().slice(0, 6)}`).join(", ")}`);
  await sdk.loadOracles();
  for (;;) {
    await step().catch((e) => log("step", errMsg(e)));
    await sleep(rnd(MIN_S, MAX_S) * 1000);
  }
}

main();
