// If Only bots: market makers and personas that trade the live devnet program. They are bots, and the
// indexer labels their addresses as bots (iff_bots). One process, one transaction every BOT_MIN_S..BOT_MAX_S
// seconds across all bots, to keep devnet SOL use low.
//
// Every price they quote toward comes from the fair-value engine (src/model): p_fair for the pool and the model's
// C_yes / C_no for the branch premia. The model, its inputs and the bots' targets are published per event at
// Firestore iff_model/{eventId} (served at /api/indexer/model?event=ID).
//
// Each step does one of:
//   fair keeper   if a pool is off p_fair by more than the fee band, the closest-to-resolution / most mispriced
//                 one is swapped exactly to p_fair (splitting more USDC in the same transaction if needed);
//   premia keeper the arbitrage bot moves the branch skew furthest from the model target most of the way there;
//   personas      noisy swaps around p_fair, trades toward the model premia, reduces, merges, Reality scalps.
//
// Env: BOTS_DIR (keys/bots), KEEPER_KEYPAIR (pays for top-ups), FAUCET_KEYPAIR (test-USDC mint authority),
//      BOT_MIN_S (20), BOT_MAX_S (60), BOT_FLASH_N (2), BOT_HOURLY_N (2), BOT_DAILY_N (4), BOT_OTHER_N (3),
//      BOT_FAIR_BAND (0.006), BOT_FAIR_URGENT (0.04), BOT_FAIR_MAX_USD (60000), BOT_MODEL_WRITE_S (60),
//      BOT_MODEL_DRY=1 (no Firestore writes), BOT_MODEL_ONCE=1 (print the models and exit).
import * as fs from "fs";
import * as path from "path";
import { Keypair, PublicKey, TransactionInstruction } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, createMintToInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { conn, sdk, send, log, errMsg, sleep, nowS, big, keyPath, loadKey, guardProcess, USD } from "./common";
import { computeBudgetIx, EventAccount, WorldAccount } from "../../sdk/src/client";
import { KIND, STATUS, REALITY_ID } from "../../sdk/src/pda";
import { quoteFill, worldRisk } from "../../sdk/src/perp";
import * as pm from "../../sdk/src/pmamm";
import { quoteSwap, poolPrice, liquidityAt, decay, invCdf, g, h, price } from "../../sdk/src/pmamm";
import { PERSONAS, Persona } from "./personas";
import { modelFor, ModelDoc, P_MIN, P_MAX } from "./model/engine";
import { commit } from "./firestore";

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
/** |p_pool − p_fair| above which the fair keeper trades (the 30 bps swap fee makes smaller gaps not worth a transaction). */
const FAIR_BAND = Number(process.env.BOT_FAIR_BAND ?? 0.006);
/** Largest single fair-keeper swap, USD of the paid conditional dollar. */
const FAIR_MAX_USD = Number(process.env.BOT_FAIR_MAX_USD ?? 60_000);
/** Gap that takes every step until closed; smaller gaps get every other step (plus 40% of the rest), leaving room for quotes. */
const FAIR_URGENT = Number(process.env.BOT_FAIR_URGENT ?? 0.04);
const MODEL_WRITE_S = Number(process.env.BOT_MODEL_WRITE_S ?? 60);
const MODEL_DRY = process.env.BOT_MODEL_DRY === "1";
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
  let x = 2166136261;
  for (const c of s) x = Math.imul(x ^ c.charCodeAt(0), 16777619);
  return x >>> 0;
};
const sizeOf = (usd: number, px: bigint) => BigInt(Math.max(1, Math.round((usd / (Number(px) / 1e6)) * 1e6)));
const abs = (v: bigint) => (v < 0n ? -v : v);
const clampP = (p: number) => Math.min(P_MAX, Math.max(P_MIN, p));

// ------------------------------------------------------------------ state

type Ev = { id: bigint; a: EventAccount };
let cfg: any;
let evs: Ev[] = [];
let prices = new Map<number, bigint>();
let acctCache = new Map<string, WorldAccount | null>();
const beliefs = new Map<string, number>(); // `${bot}:${event}` → belief P(YES)
const spotHist: { t: number; p: bigint[] }[] = [];
const models = new Map<number, ModelDoc>();
const pythAge = new Map<number, number>();
/** Flagship events (deployments/devnet.json "flagship", IFONLY_FLAGSHIP): the arbitrage bot works their premia first. */
const FLAGSHIP_ORDER = (process.env.IFONLY_FLAGSHIP ?? "").split(",").filter(Boolean).map(Number);
const FLAGSHIP = new Set(FLAGSHIP_ORDER);
const riskStaleS = () => (Number(cfg?.maxStalenessRisk ?? 0) || 120) - 10;
/** True if adding risk in asset `a` would fail on staleness right now (devnet ETH often lags 120–170 s). */
const assetStale = (a: number) => (pythAge.get(a) ?? 0) > riskStaleS();
/** A swap or merge out of world w is risk-increasing for every market the account holds a position in. */
const worldBlocked = (e: EventAccount, a: WorldAccount, w: number) =>
  Array.from({ length: e.nMarkets }, (_, m) => m).some((m) => big(a.pos[w][m].size) !== 0n && assetStale(e.markets[m].assetId));
const modelErrLogged = new Set<string>();

async function refresh() {
  cfg = await sdk.config(true);
  evs = (await sdk.allEvents()).map((x) => ({ id: big(x.account.id), a: x.account }));
  const os = await sdk.allOracles();
  for (const o of os) prices.set(o.account.assetId, big(o.account.price));
  // age of each Pyth feed the oracles point at: risk-increasing actions need it under max_staleness_risk (v2, 120 s default)
  const infos = await conn.getMultipleAccountsInfo(os.map((o) => o.account.pythAccount as PublicKey), "confirmed").catch(() => []);
  infos.forEach((info, i) => {
    if (!info) return;
    const d = info.data;
    const off = 8 + 32 + (d[40] === 1 ? 1 : 2) + 32 + 20;
    if (d.length >= off + 8) pythAge.set(os[i].account.assetId, nowS() - Number(d.readBigInt64LE(off)));
  });
  spotHist.push({ t: nowS(), p: [0, 1, 2].map((a) => prices.get(a) ?? 0n) });
  while (spotHist.length > 60) spotHist.shift();
  acctCache.clear();
}

const evPrices = (e: EventAccount) => Array.from({ length: 3 }, (_, m) => (m < e.nMarkets ? prices.get(e.markets[m].assetId) ?? 0n : 0n));
/** When swaps stop: the SDK's swapCutoff once the program has it (last quarter of an oracle pool's life), else close_ts. */
const swapStop = (e: EventAccount): number => ((pm as any).swapCutoff ? (pm as any).swapCutoff(e) : Number(big(e.closeTs)));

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
  // the arbitrageur joins every event it can (on flash events only every other one, each world account is ~0.0027 SOL of rent)
  const arbBot = bots.find((b) => b.p.style === "arb");
  const arb = arbBot && (span > 30 * 60 || Number(e.id) % 2 === 0) ? arbBot : undefined;
  const chosen = order.filter((b) => b !== arb).slice(0, Math.max(0, n - (arb ? 1 : 0)));
  return arb && n > 0 ? [arb, ...chosen] : chosen;
}

// ------------------------------------------------------------------ model

let lastWrite = 0;
async function updateModels(live: Ev[]) {
  const ids = new Set<number>();
  for (const e of live) {
    if (e.id === REALITY_ID) continue;
    const id = Number(e.id);
    ids.add(id);
    try {
      const d = await modelFor(id, e.a, prices, Number(cfg.maxPremiumBps));
      if (d) models.set(id, d);
      else models.delete(id);
    } catch (err) {
      const k = `${id}:${errMsg(err)}`;
      if (!modelErrLogged.has(k)) log(`model #${id} unavailable`, errMsg(err));
      modelErrLogged.add(k);
    }
  }
  for (const id of [...models.keys()]) if (!ids.has(id)) models.delete(id);
  if (nowS() - lastWrite < MODEL_WRITE_S || !models.size) return;
  lastWrite = nowS();
  // refresh the live fields from chain right before writing
  const docs = [...models.values()];
  const summary = docs.map((d) => ({
    eventId: d.eventId,
    question: d.question,
    kind: d.kind,
    model: d.model,
    pFair: d.outputs.pFair,
    pAmm: d.live.pAmm,
    gapPts: d.live.gapPts,
    pPerp: d.live.pPerp,
    headline: d.outputs.headline,
    updatedAt: d.updatedAt,
  }));
  for (const d of docs) {
    const head = d.outputs.headline;
    log(`model #${d.eventId} ${d.kind} p_fair ${d.outputs.pFair.toFixed(4)} pool ${d.live.pAmm.toFixed(4)}${head ? ` ${head.asset} impact ${head.impactPct.toFixed(3)}%` : ""}`);
  }
  if (MODEL_DRY) return;
  try {
    await commit([
      ...docs.map((d) => ({ col: "iff_model", id: String(d.eventId), data: { json: JSON.stringify(d), kind: d.kind, pFair: d.outputs.pFair, updatedAt: d.updatedAt } })),
      { col: "iff_model", id: "all", data: { json: JSON.stringify({ rows: summary }), n: summary.length, updatedAt: nowS() } },
    ]);
  } catch (err) {
    log("model write failed", errMsg(err));
  }
}

// ------------------------------------------------------------------ beliefs

/** A persona's view of P(YES): p_fair plus its own lean and noise, slowly updated. Null without a model. */
function belief(b: Bot, e: Ev): number | null {
  const md = models.get(Number(e.id));
  if (!md) return null;
  const fair = clampP(md.outputs.pFair);
  const k = `${b.idx}:${e.id}`;
  const prev = beliefs.get(k) ?? fair;
  let lean: number;
  if (e.a.kind === KIND.ORACLE) {
    // momentum bots lean with the last few minutes of the condition asset; contrarians lean against it
    const hh = spotHist.length > 6 ? spotHist[spotHist.length - 7] : spotHist[0];
    const now = spotHist[spotHist.length - 1];
    const mom = hh && now && hh.p[e.a.condAsset] > 0n ? Number(now.p[e.a.condAsset] - hh.p[e.a.condAsset]) / Number(hh.p[e.a.condAsset]) : 0;
    lean = b.p.bias + (b.p.style === "trend" ? mom * 40 : b.p.style === "value" ? -mom * 30 : 0);
  } else {
    // macro: personas disagree a little with the reference odds, never by much
    lean = b.p.bias * 0.3;
  }
  // leans shrink near certainty so nobody pushes a 99% event to 90%
  lean *= Math.min(1, 4 * fair * (1 - fair) + 0.1);
  const target = clampP(fair + lean);
  const next = clampP(prev + 0.35 * (target - prev) + rnd(-0.012, 0.012) * Math.min(1, 4 * fair * (1 - fair) + 0.1));
  beliefs.set(k, next);
  return next;
}

// ------------------------------------------------------------------ funding

async function ensureUsdc(b: Bot, need = 0n) {
  const ata = getAssociatedTokenAddressSync(cfg.usdcMint, b.kp.publicKey, true, cfg.tokenProgram);
  const bal = await conn.getTokenAccountBalance(ata).then((r) => BigInt(r.value.amount)).catch(() => -1n);
  if (bal >= USDC_FLOOR + need) return ata;
  const amount = need + USDC_FLOOR > USDC_TOPUP ? ((need + USDC_FLOOR + 5_000n * USD) / USD) * USD : USDC_TOPUP;
  await send(
    [
      createAssociatedTokenAccountIdempotentInstruction(keeper.publicKey, ata, b.kp.publicKey, cfg.usdcMint, cfg.tokenProgram),
      createMintToInstruction(cfg.usdcMint, ata, faucet.publicKey, amount, [], cfg.tokenProgram),
    ],
    [keeper, faucet],
  );
  log(`${b.p.name}: minted ${Number(amount) / 1e6} test USDC`);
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

/**
 * Exact swap that moves the pool to `target`: with decayed reserves (x YES$, y NO$) at depth L and u* = Φ⁻¹(target),
 * buying YES$ needs L·g(u*) − y NO$ in, selling needs L·h(u*) − x YES$ in (before the fee).
 */
function swapTo(e: EventAccount, target: number, t: number): { dir: 0 | 1; amountIn: bigint; pBefore: number; pAfter: number; out: bigint } | null {
  const x = big(e.poolX), y = big(e.poolY);
  if (x === 0n || y === 0n) return null;
  const lT = liquidityAt(e.poolL0, Number(big(e.poolT0)), Number(big(e.resolveTs)), t);
  const d = decay(x, y, e.poolLLast, lT);
  const p = price(d.x, d.y, d.l);
  const u = invCdf(target);
  const dir: 0 | 1 = target > p ? 0 : 1;
  const net = dir === 0 ? d.l * g(u) - Number(d.y) : d.l * h(u) - Number(d.x);
  if (!(net > 0)) return null;
  const fee = Number(cfg.swapFeeBps) / 1e4;
  let amountIn = BigInt(Math.floor(net / (1 - fee)));
  let q = quoteSwap(e as any, dir, amountIn, cfg.swapFeeBps, t);
  // stay on the near side of the target if rounding overshoots
  for (let i = 0; i < 4 && q && (dir === 0 ? q.pYesAfter > target + 1e-4 : q.pYesAfter < target - 1e-4); i++) {
    amountIn = (amountIn * 98n) / 100n;
    q = quoteSwap(e as any, dir, amountIn, cfg.swapFeeBps, t);
  }
  if (!q) return null;
  return { dir, amountIn, pBefore: p, pAfter: q.pYesAfter, out: q.amountOut };
}

/** The fair keeper: one exact swap to p_fair on the pool that needs it most, by a participating bot. */
async function fairKeeperAct(live: Ev[]): Promise<{ b: Bot; act: Act; e: Ev } | null> {
  const t = nowS();
  const cands: { e: Ev; gap: number; score: number }[] = [];
  for (const e of live) {
    if (e.id === REALITY_ID || e.a.status !== STATUS.OPEN || t >= swapStop(e.a) - 15 || isStale(e)) continue;
    const md = models.get(Number(e.id));
    if (!md) continue;
    const gap = md.target.pPool - poolPrice(e.a as any);
    if (Math.abs(gap) < FAIR_BAND) continue;
    // swaps stop at the cutoff (last quarter of an oracle pool's life), so urgency runs on the time left before it
    const tau = Math.max(60, swapStop(e.a) - t);
    cands.push({ e, gap, score: Math.abs(gap) * Math.sqrt(3600 / tau) });
  }
  cands.sort((p, q) => q.score - p.score);
  for (const c of cands.slice(0, 3)) {
    const { e } = c;
    const md = models.get(Number(e.id))!;
    const plan = swapTo(e.a, md.target.pPool, t);
    if (!plan || plan.amountIn < 5_000_000n) continue;
    const amountIn = plan.amountIn > BigInt(FAIR_MAX_USD) * USD ? BigInt(FAIR_MAX_USD) * USD : plan.amountIn;
    const q = amountIn === plan.amountIn ? plan : { ...plan, ...(() => {
      const qq = quoteSwap(e.a as any, plan.dir, amountIn, cfg.swapFeeBps, t);
      return qq ? { pAfter: qq.pYesAfter, out: qq.amountOut } : { pAfter: plan.pBefore, out: 0n };
    })() };
    if (q.out <= 0n) continue;
    const inW = plan.dir === 0 ? 1 : 0;
    // prefer the arbitrageur, then the market maker, then anyone in the event with an account and SOL
    const ps = participants(e).sort((a, b) => (a.p.style === "arb" ? -2 : a.p.style === "mm" ? -1 : 0) - (b.p.style === "arb" ? -2 : b.p.style === "mm" ? -1 : 0));
    for (const b of ps) {
      if ((await conn.getBalance(b.kp.publicKey)) < MIN_SOL) continue;
      const a = await acct(e.id, b.kp.publicKey);
      if (!a || worldBlocked(e.a, a, inW)) continue;
      const risk = worldRisk(e.a as any, a as any, inW, evPrices(e.a), cfg);
      const have = big(a.bal[inW]) < risk.free ? big(a.bal[inW]) : risk.free;
      const ixs: TransactionInstruction[] = [];
      let what = "";
      if (have < amountIn) {
        const need = ((amountIn - (have > 0n ? have : 0n)) * 105n) / 100n / USD * USD + 10n * USD;
        const ata = await ensureUsdc(b, need);
        ixs.push(await sdk.splitIx(b.kp.publicKey, e.id, need, ata));
        what = ` (split $${Number(need) / 1e6} first)`;
      }
      const minOut = (q.out * 99n) / 100n;
      ixs.push(await sdk.swapIx(b.kp.publicKey, e.id, plan.dir, amountIn, minOut, e.a));
      return {
        b,
        e,
        act: {
          ixs,
          cu: 500_000,
          what: `fair #${e.id} $${(Number(amountIn) / 1e6).toFixed(0)} ${plan.dir === 0 ? "NO$→YES$" : "YES$→NO$"} p ${plan.pBefore.toFixed(4)} → ${q.pAfter.toFixed(4)} (p_fair ${md.outputs.pFair.toFixed(4)})${what}`,
        },
      };
    }
  }
  return null;
}

/** Persona swap toward its belief (p_fair ± its lean); moves part of the way. */
async function swapAct(b: Bot, e: Ev, a: WorldAccount): Promise<Act | null> {
  if (e.id === REALITY_ID || e.a.status !== STATUS.OPEN || nowS() >= swapStop(e.a) - 15) return null;
  const p = poolPrice(e.a as any);
  const bel = belief(b, e);
  if (bel === null) return null;
  const diff = bel - p;
  if (Math.abs(diff) < (b.p.style === "mm" ? 0.003 : 0.008)) return null;
  const dir: 0 | 1 = diff > 0 ? 0 : 1; // 0: pay NO$, get YES$
  const inW = dir === 0 ? 1 : 0;
  if (worldBlocked(e.a, a, inW)) return null;
  const risk = worldRisk(e.a as any, a as any, inW, evPrices(e.a), cfg);
  const free = Math.min(Number(risk.free), Number(big(a.bal[inW]))) / 1e6;
  const full = swapTo(e.a, bel, nowS());
  if (!full) return null;
  let usd = Math.min(free * 0.5, (Number(full.amountIn) / 1e6) * rnd(0.15, 0.5) * b.p.aggression);
  // market makers fade: small trades in both directions
  if (b.p.style === "mm") usd = Math.min(usd, rnd(15, 120));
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

/** Model target skew of world w, market m (asset units, 6dp), or null without a model. */
function targetSkew(e: Ev, w: number, m: number): number | null {
  const md = models.get(Number(e.id));
  const mk = md?.outputs.markets[m];
  return mk ? mk.targetSkew[w] : null;
}

async function tradeAct(b: Bot, e: Ev, a: WorldAccount, mode: "open" | "arb" | "reduce"): Promise<Act | null> {
  const isReal = e.id === REALITY_ID;
  const t = nowS();
  if (!isReal && (e.a.status !== STATUS.OPEN || t > Number(big(e.a.closeTs)) - 20)) return null;
  const px = evPrices(e.a);
  let w: 0 | 1 = 0;
  let m = 0;
  let q = 0n;

  if (mode === "reduce") {
    const open: [0 | 1, number][] = [];
    for (const ww of isReal ? [0] : [0, 1]) for (let mm = 0; mm < e.a.nMarkets; mm++) if (big(a.pos[ww][mm].size) !== 0n) open.push([ww as 0 | 1, mm]);
    if (!open.length) return null;
    [w, m] = pick(open);
    const size = big(a.pos[w][m].size);
    const frac = isReal && Math.random() < 0.5 ? 1 : rnd(0.2, 0.6);
    q = -BigInt(Math.round(Number(size) * frac));
    if (q === 0n) return null;
  } else if (isReal) {
    if (mode === "arb") return null;
    m = Math.floor(Math.random() * e.a.nMarkets);
    const r = worldRisk(e.a as any, a as any, 0, px, cfg);
    const eq = Number(r.equity) / 1e6;
    if (eq <= 10) return null;
    const dirn = Math.random() < 0.5 + b.p.bias ? 1 : -1;
    q = BigInt(dirn) * sizeOf(eq * rnd(b.p.leverage[0], b.p.leverage[1]) * rnd(0.2, 0.5), px[m]);
  } else {
    // move a branch skew toward the model's C_yes / C_no: the arbitrageur takes the biggest gap most of the way,
    // personas pick one of the bigger gaps with ±15% noise on the target
    const opts: { w: 0 | 1; m: number; gap: number }[] = [];
    for (const ww of [0, 1] as const)
      for (let mm = 0; mm < e.a.nMarkets; mm++) {
        const tgt0 = targetSkew(e, ww, mm);
        if (tgt0 === null) continue;
        const tgt = mode === "arb" ? tgt0 : tgt0 * rnd(0.85, 1.15);
        const gap = tgt - Number(big(e.a.markets[mm].worlds[ww].skew));
        opts.push({ w: ww, m: mm, gap: gap / Number(big(e.a.markets[mm].skewScale)) });
      }
    if (!opts.length) return null;
    opts.sort((x, y) => Math.abs(y.gap) - Math.abs(x.gap));
    const o = mode === "arb" || Math.random() < 0.75 ? opts[0] : pick(opts);
    w = o.w;
    m = o.m;
    const ss = Number(big(e.a.markets[m].skewScale));
    let units = o.gap * ss * (mode === "arb" ? rnd(0.7, 0.95) : rnd(0.5, 0.9));
    // near target: market makers and contrarians still trade small two-sided size for volume
    if (Math.abs(o.gap) < 0.0015) {
      if (mode === "arb") return null;
      if (b.p.style !== "mm" && b.p.style !== "value" && Math.random() < 0.6) return null;
      units = (Math.random() < 0.5 ? 1 : -1) * Number(sizeOf(rnd(300, 1500), px[m]));
    }
    const r = worldRisk(e.a as any, a as any, w, px, cfg);
    const eq = Number(r.equity) / 1e6;
    if (eq <= 10) return null;
    const cap = mode === "arb" ? (FLAGSHIP.has(Number(e.id)) ? rnd(6000, 12_000) : rnd(1500, 6000)) * b.p.aggression : 12_000;
    const maxUnits = Number(sizeOf(Math.min(cap, eq * 2.5), px[m]));
    units = Math.sign(units) * Math.min(Math.abs(units), maxUnits);
    q = BigInt(Math.round(units));
    // inventory limit: no risk-increasing trade past 6x equity in a world
    const cur = big(a.pos[w][m].size);
    const postNotional = Number(r.notional) / 1e6 + (Math.abs(Number(q)) / 1e6) * (Number(px[m]) / 1e6);
    if (postNotional > eq * 6 && !(abs(cur + q) < abs(cur))) return null;
  }
  if (abs(q) < 1000n) return null;
  {
    const cur = big(a.pos[w][m].size);
    const reducing = cur !== 0n && cur > 0n !== q > 0n && abs(q) <= abs(cur);
    if (!reducing && assetStale(e.a.markets[m].assetId)) return null; // reduce-only while its feed is stale
  }
  const fq = quoteFill(e.a as any, w, m, q, px[m], cfg);
  if (fq.overCap) return null;
  const sym = ["SOL", "BTC", "ETH"][e.a.markets[m].assetId];
  return {
    ixs: [await sdk.tradeIx(b.kp.publicKey, e.id, { world: w, marketIdx: m, sizeDelta: q, maxSlippageBps: fq.slippageBps + 40 }, e.a)],
    cu: 300_000,
    what: `${mode} #${e.id} ${isReal ? "Reality" : w === 0 ? "YES" : "NO"} ${q > 0n ? "long" : "short"} ${(Math.abs(Number(q)) / 1e6).toFixed(sym === "BTC" ? 4 : 2)} ${sym} @ ${(Number(fq.fill) / 1e6).toFixed(2)} (prem ${(fq.premiumAfter * 100).toFixed(3)}%${isReal ? "" : `, target ${(((targetSkew(e, w, m) ?? 0) / Number(big(e.a.markets[m].skewScale))) * 100).toFixed(3)}%`})`,
  };
}

async function mergeAct(b: Bot, e: Ev, a: WorldAccount): Promise<Act | null> {
  const px = evPrices(e.a);
  const worlds = e.id === REALITY_ID ? [0] : e.a.status === STATUS.OPEN ? [0, 1] : [];
  if (!worlds.length || worlds.some((w) => worldBlocked(e.a, a, w))) return null;
  let free = Infinity;
  for (const w of worlds) free = Math.min(free, Number(worldRisk(e.a as any, a as any, w, px, cfg).free) / 1e6, Number(big(a.bal[w])) / 1e6);
  if (!(free > 50)) return null;
  const usd = Math.floor(free * rnd(0.15, 0.4));
  if (usd < 20) return null;
  const ata = getAssociatedTokenAddressSync(cfg.usdcMint, b.kp.publicKey, true, cfg.tokenProgram);
  return { ixs: [await sdk.mergeIx(b.kp.publicKey, e.id, BigInt(usd) * USD, { ownerUsdc: ata, event: e.a })], cu: 300_000, what: `merge #${e.id} $${usd}` };
}

// ------------------------------------------------------------------ scheduler

/** Events whose oracle was stale on the last try (devnet Pyth feeds lag by minutes at times): skipped for 60 s. */
const staleUntil = new Map<string, number>();
const isStale = (e: Ev) => (staleUntil.get(String(e.id)) ?? 0) > nowS();

async function run(b: Bot, act: Act, e?: Ev) {
  try {
    const ixs = act.cu ? [computeBudgetIx(act.cu), ...act.ixs] : act.ixs;
    const sig = await send(ixs, [b.kp]);
    log(`${b.p.name}: ${act.what}`, sig.slice(0, 10));
  } catch (err) {
    const m = errMsg(err);
    if (/StalePrice/.test(m)) {
      // expected on devnet while a feed lags: back off quietly
      if (e) staleUntil.set(String(e.id), nowS() + 60);
      log(`${b.p.name}: ${act.what.split(" (")[0]} skipped, oracle price stale`);
      return;
    }
    log(`${b.p.name}: ${act.what} failed`, m);
  }
}

let lastWasFair = false;
let flagStep = 0;

const flagshipEvents = (live: Ev[]) =>
  live
    .filter((x) => FLAGSHIP.has(Number(x.id)) && models.has(Number(x.id)) && !isStale(x))
    .sort((p, q) => FLAGSHIP_ORDER.indexOf(Number(p.id)) - FLAGSHIP_ORDER.indexOf(Number(q.id)));

/** True while a flagship branch premium is more than 1 point from the model target. */
const flagshipNeeds = (live: Ev[]) =>
  flagshipEvents(live).some((e) =>
    models.get(Number(e.id))!.outputs.markets.some((m) => [0, 1].some((w) => Math.abs(m.targetPremium[w] - m.premium[w]) > 0.01)),
  );

/** The arbitrage bot's next move on the flagship events, in listed order: join, then trade the biggest premium gap. */
async function flagshipAct(live: Ev[]): Promise<{ b: Bot; act: Act; e: Ev } | null> {
  const arb = bots.find((b) => b.p.style === "arb");
  if (!arb || (await conn.getBalance(arb.kp.publicKey)) < MIN_SOL + 3_000_000) return null;
  // joins first (listed order), then the event whose branch premia are furthest from the model
  const gapOf = (e: Ev) => Math.max(...models.get(Number(e.id))!.outputs.markets.flatMap((m) => [0, 1].map((w) => Math.abs(m.targetPremium[w] - m.premium[w]))));
  const evsF = flagshipEvents(live);
  const joined = new Map<bigint, boolean>();
  for (const e of evsF) joined.set(e.id, !!(await acct(e.id, arb.kp.publicKey)));
  evsF.sort((p, q) => Number(joined.get(p.id)) - Number(joined.get(q.id)) || gapOf(q) - gapOf(p));
  for (const e of evsF) {
    if (joined.get(e.id) && gapOf(e) < 0.004) continue;
    const a = await acct(e.id, arb.kp.publicKey);
    const act = a ? await tradeAct(arb, e, a, "arb") : await joinEvent(arb, e);
    if (act) return { b: arb, act, e };
  }
  return null;
}
let stepN = 0;
let closable: { b: Bot; id: bigint }[] = [];
let closableAt = 0;

/** Bots' own accounts in resolved or landed events that are landed, or hold nothing: close_account refunds the rent. */
async function closeAct(): Promise<{ b: Bot; act: Act } | null> {
  if (!(sdk as any).closeAccountIx) return null;
  if (nowS() - closableAt > 600 || !closable.length) {
    closableAt = nowS();
    closable = [];
    const done = evs.filter((e) => e.id !== REALITY_ID && e.a.status !== STATUS.OPEN);
    const pairs = done.flatMap((e) => bots.map((b) => ({ b, e })));
    for (let i = 0; i < pairs.length; i += 100) {
      const chunk = pairs.slice(i, i + 100);
      const infos = await conn.getMultipleAccountsInfo(chunk.map((x) => sdk.accountPda(x.e.id, x.b.kp.publicKey)), "confirmed");
      infos.forEach((info, j) => {
        if (!info) return;
        const a = sdk.decodeAccount("worldAccount", info.data) as WorldAccount;
        const e = chunk[j].e;
        const empty = [0, 1].every((w) => big(a.bal[w]) === 0n && Array.from({ length: e.a.nMarkets }, (_, m) => big(a.pos[w][m].size) === 0n).every(Boolean));
        if (a.landed || empty) closable.push({ b: chunk[j].b, id: e.id });
      });
    }
    if (closable.length) log(`housekeeping: ${closable.length} landed or empty bot accounts to close`);
  }
  const c = closable.shift();
  if (!c) return null;
  return { b: c.b, act: { ixs: [await (sdk as any).closeAccountIx(c.b.kp.publicKey, c.id)], what: `close landed account #${c.id} (rent back)` } };
}
async function step() {
  await refresh();
  const t = nowS();
  const live = evs.filter((e) => !DELISTED.has(Number(e.id)) && (e.id === REALITY_ID || (e.a.status === STATUS.OPEN && t < Number(big(e.a.closeTs)) - 20)));
  await updateModels(live);

  // 0. every other step goes to the flagship premia while any is more than 1 point off its model target
  if (++flagStep % 2 === 0 && flagshipNeeds(live)) {
    const r = await flagshipAct(live);
    if (r) return run(r.b, r.act, r.e);
  }

  // 1. fair keeper: pools off p_fair come first (alternating with other work when the gap is small)
  {
    const urgent = live.some((e) => {
      const md = models.get(Number(e.id));
      return md && Math.abs(md.target.pPool - poolPrice(e.a as any)) > FAIR_URGENT;
    });
    if (urgent || !lastWasFair || Math.random() < 0.4) {
      const fk = await fairKeeperAct(live);
      if (fk) {
        lastWasFair = true;
        return run(fk.b, fk.act, fk.e);
      }
    }
    lastWasFair = false;
  }

  // 2. the arbitrage bot works the flagship events' branch premia first, until they sit at the model targets
  if (FLAGSHIP.size && Math.random() < 0.6) {
    const r = await flagshipAct(live);
    if (r) return run(r.b, r.act, r.e);
  }

  // 3. housekeeping: close a bot's landed or empty account in a finished event (refunds ~0.0027 SOL of rent)
  if (++stepN % 6 === 0) {
    const c = await closeAct();
    if (c) return run(c.b, c.act);
  }

  // 4. everything else: a weighted pick of (bot, event)
  const cands: { b: Bot; e: Ev; w: number }[] = [];
  for (const e of live) {
    if (e.id !== REALITY_ID && !models.has(Number(e.id))) continue; // no model, no quotes
    if (isStale(e)) continue;
    const span = Number(big(e.a.resolveTs)) - t;
    const w = e.id === REALITY_ID ? 0.5 : span < 1800 ? 3 : span < 4 * 3600 ? 2 : 1.6;
    for (const b of participants(e)) {
      if (b.p.style === "scalper" && e.id !== REALITY_ID && Math.random() < 0.7) continue;
      cands.push({ b, e, w: w * (b.p.style === "scalper" && e.id === REALITY_ID ? 3 : b.p.style === "arb" ? 1.5 : 1) });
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
      if (b.p.style === "arb") act = (await tradeAct(b, e, a, "arb")) ?? (await tradeAct(b, e, a, "open"));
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
    return run(b, act, e);
  }
}

async function main() {
  const files = fs.existsSync(BOTS_DIR) ? fs.readdirSync(BOTS_DIR).filter((f) => /^bot-\d+\.json$/.test(f)).sort() : [];
  files.forEach((f, i) => bots.push({ kp: loadKey(path.join(BOTS_DIR, f)), p: PERSONAS[i % PERSONAS.length], idx: i }));
  if (!bots.length) throw new Error(`no bot keys in ${BOTS_DIR}`);
  log(`${bots.length} bots: ${bots.map((b) => `${b.p.name}=${b.kp.publicKey.toBase58().slice(0, 6)}`).join(", ")}; fair band ${FAIR_BAND}`);
  await sdk.loadOracles();
  if (process.env.BOT_MODEL_ONCE === "1") {
    // print the models and exit (no transactions): BOT_MODEL_ONCE=1 BOT_MODEL_DRY=1 node dist/bots.js
    await refresh();
    const t = nowS();
    await updateModels(evs.filter((e) => !DELISTED.has(Number(e.id)) && e.a.status === STATUS.OPEN && t < Number(big(e.a.closeTs))));
    for (const d of models.values()) console.log(JSON.stringify(d));
    process.exit(0);
  }
  for (;;) {
    await step().catch((e) => log("step", errMsg(e)));
    await sleep(rnd(MIN_S, MAX_S) * 1000);
  }
}

main();
