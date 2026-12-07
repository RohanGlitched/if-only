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
//   personas      noisy swaps around p_fair, trades toward the model premia, reduces, merges, Reality scalps.
//
// Two loops run beside the step loop:
//   arbitrage     every BOT_ARB_S seconds the arbitrage bot closes the largest gap between a branch premium and its
//                 model target on any open event: flagships first, then by gap × time left. It trades the whole gap
//                 (up to BOT_ARB_MAX_USD per trade, inside the premium cap) and splits more test USDC into the event
//                 when it needs margin, so books converge within minutes instead of hours.
//   profit sweep  every BOT_SWEEP_S seconds the house bots' net profit on landed events (cash basis: merged out +
//                 landed into Reality − split in, from the indexer's per-event activity) goes back to the World Vault
//                 with vault_donate (program v4: no shares minted, so every LP's share price rises), and each sweep is
//                 recorded in Firestore iff_sweeps. The house's pool arbitrage is paid by the vault's LPs, so the house
//                 returns it. The vault shares the bots got from earlier vault_deposit sweeps are withdrawn and donated
//                 too. Before v4 the profit is held as owed.
//   flash loop    every BOT_FLASH_S seconds (5) the flash events (15-minute oracle events) get their own fair keeping
//                 and a model doc written whenever p_fair or the pool moves, up to their resolve time.
//
// Program v4 (IFONLY_V4=1): the pool is re-centred toward p_fair by the keeper with reprice_pool, inside the vault's
// books, instead of fair-value swaps by a house bot, so the rebalancing value stays with the LPs. Branch trades use
// trade_v2 with a worst price BOT_WORST_BPS (20) from the quoted fill.
//
// Env: BOTS_DIR (keys/bots), KEEPER_KEYPAIR (pays for top-ups), FAUCET_KEYPAIR (test-USDC mint authority),
//      BOT_MIN_S (20), BOT_MAX_S (60), BOT_FLASH_N (2), BOT_HOURLY_N (2), BOT_DAILY_N (4), BOT_OTHER_N (3),
//      BOT_FAIR_BAND (0.006), BOT_FAIR_URGENT (0.04), BOT_FAIR_MAX_USD (60000), BOT_MODEL_WRITE_S (60),
//      BOT_MODEL_DRY=1 (no Firestore writes), BOT_MODEL_ONCE=1 (print the models and exit),
//      BOT_ARB_S (10), BOT_ARB_BAND (0.0015), BOT_ARB_MAX_USD (40000), BOT_SWEEP_S (3600), BOT_SWEEP_DRY=1,
//      BOT_FLASH_S (5), BOT_WORST_BPS (20), BOT_REPRICE_BAND (0.003), BOT_REPRICE_BAND_FLASH (0.002),
//      BOT_REPRICE_NO_PAUSE_S (300), BOT_REPRICE_MAX_60S (0.05), BOT_REPRICE_MIN_MOVE (0.001), IFONLY_SITE, IFONLY_V4=1.
import * as fs from "fs";
import * as path from "path";
import { Keypair, PublicKey, TransactionInstruction } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, createMintToInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { conn, sdk, send, log, errMsg, sleep, nowS, big, keyPath, loadKey, guardProcess, USD } from "./common";
import { applyFill, worstPrice } from "../../sdk/src/perp";
import { computeBudgetIx, decodeText, EventAccount, WorldAccount } from "../../sdk/src/client";
import { KIND, STATUS, REALITY_ID } from "../../sdk/src/pda";
import { quoteFill, worldRisk } from "../../sdk/src/perp";
import * as pm from "../../sdk/src/pmamm";
import { quoteSwap, poolPrice, liquidityAt, decay, invCdf, g, h, price, swapFeeAt } from "../../sdk/src/pmamm";
import { PERSONAS, Persona } from "./personas";
import { modelFor, ModelDoc, P_MIN, P_MAX } from "./model/engine";
import { commit, getDoc } from "./firestore";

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
const ARB_S = Number(process.env.BOT_ARB_S ?? 10);
/** Premium gap (fraction of spot) below which the arbitrage bot leaves a branch alone: 15 bp. */
const ARB_BAND = Number(process.env.BOT_ARB_BAND ?? 0.0015);
const ARB_MAX_USD = Number(process.env.BOT_ARB_MAX_USD ?? 40_000);
/** No arbitrage on an event within this long of its close (the fill may not land in time). */
const ARB_MIN_LEFT_S = 120;
const SWEEP_S = Number(process.env.BOT_SWEEP_S ?? 3600);
const SWEEP_DRY = process.env.BOT_SWEEP_DRY === "1";
const FLASH_S = Number(process.env.BOT_FLASH_S ?? 5);
/** trade_v2 worst price: this many bps beyond the quoted fill (the oracle can move between quote and landing). */
const WORST_BPS = Number(process.env.BOT_WORST_BPS ?? 20);
/** Program v4 is live (reprice_pool, vault_donate, prev_publish_time samples). */
const V4 = process.env.IFONLY_V4 === "1" && typeof (sdk as any).repricePoolIx === "function";
/** |p_pool − p_fair| above which the keeper re-centres a pool with reprice_pool (v4; no fee, so tighter than FAIR_BAND). */
const REPRICE_BAND = Number(process.env.BOT_REPRICE_BAND ?? 0.003);
/** Flash pools move with every tick of spot. A tight band keeps the pool on the model so the arbitrage bot finds no
 *  gap to take from the vault (R4: the house bots won what the vault lost); each reprice is a 5,000-lamport fee. */
const REPRICE_BAND_FLASH = Number(process.env.BOT_REPRICE_BAND_FLASH ?? 0.002);
/** In the last minutes before a flash pool's swap cut-off the per-event pause is dropped (the move-per-minute cap stays). */
const REPRICE_NO_PAUSE_S = Number(process.env.BOT_REPRICE_NO_PAUSE_S ?? 300);
const REPRICE_MIN_S = Number(process.env.BOT_REPRICE_MIN_S ?? 60);
const REPRICE_MIN_S_FLASH = Number(process.env.BOT_REPRICE_MIN_S_FLASH ?? 20);
const lastReprice = new Map<string, number>();
/**
 * Operator rules for reprice_pool (R4 G2; the program only bounds one call to config.repriceMaxBps, so these live
 * here and in DESIGN-NOTES.md):
 * - the total pool move per event is at most BOT_REPRICE_MAX_60S (5 points of probability) in any 60 seconds;
 * - a move smaller than BOT_REPRICE_MIN_MOVE (0.1 point) is not sent;
 * - no reprice while the event's account was written in the last REPRICE_QUIET_SLOTS slots by anyone else (a swap or
 *   a trade), and every reprice is checked afterwards for another transaction in its slot (iff_meta/reprice_audit).
 */
const REPRICE_MAX_60S = Number(process.env.BOT_REPRICE_MAX_60S ?? 0.05);
const REPRICE_MIN_MOVE = Number(process.env.BOT_REPRICE_MIN_MOVE ?? 0.001);
const REPRICE_QUIET_SLOTS = 2;
const repriceMoves = new Map<string, { t: number; d: number }[]>();
const ourSigs = new Set<string>();
type RepriceAudit = { reprices: number; deferred: number; capped: number; skippedNoop: number; sharedSlot: { eventId: number; slot: number; sig: string; other: string; at: number }[] };
const audit: RepriceAudit = { reprices: 0, deferred: 0, capped: 0, skippedNoop: 0, sharedSlot: [] };
let auditDirty = false;
let auditAt = 0;

/** True when someone other than the keeper wrote the event in the last few slots (so a reprice now could share it). */
async function eventBusy(id: bigint): Promise<boolean> {
  const [sigs, slot] = await Promise.all([conn.getSignaturesForAddress(sdk.eventPda(id), { limit: 6 }, "confirmed"), conn.getSlot("confirmed")]);
  return sigs.some((x) => !ourSigs.has(x.signature) && x.slot >= slot - REPRICE_QUIET_SLOTS);
}

/** After a reprice: any other transaction on the event in the same slot is recorded (should never happen). */
async function auditSlot(id: bigint, sig: string) {
  const tx = await conn.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 }).catch(() => null);
  if (!tx) return;
  const sigs = await conn.getSignaturesForAddress(sdk.eventPda(id), { limit: 20 }, "confirmed").catch(() => []);
  for (const x of sigs) {
    if (x.slot === tx.slot && x.signature !== sig && !ourSigs.has(x.signature)) {
      audit.sharedSlot = [{ eventId: Number(id), slot: tx.slot, sig, other: x.signature, at: nowS() }, ...audit.sharedSlot].slice(0, 50);
      log(`reprice #${id} shared slot ${tx.slot} with ${x.signature.slice(0, 10)}`);
    }
  }
}

async function flushAudit() {
  if (!auditDirty || nowS() - auditAt < 300) return;
  auditDirty = false;
  auditAt = nowS();
  await commit([
    {
      col: "iff_meta",
      id: "reprice_audit",
      data: {
        json: JSON.stringify({
          ...audit,
          rules: { maxMovePer60s: REPRICE_MAX_60S, minMove: REPRICE_MIN_MOVE, quietSlots: REPRICE_QUIET_SLOTS },
          note: "Counts since the bots service started. sharedSlot lists any reprice that landed in a slot with another transaction on the same event.",
        }),
        reprices: audit.reprices,
        sharedSlot: audit.sharedSlot.length,
        updatedAt: nowS(),
      },
    },
  ]).catch((err) => log("reprice audit", errMsg(err)));
}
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
/** When swaps stop: the SDK's swapCutoff (last quarter of an oracle pool's life, v3 config.swapCutoffMin), else close_ts. */
const swapStop = (e: EventAccount): number => ((pm as any).swapCutoff ? (pm as any).swapCutoff(e, Number(cfg?.swapCutoffMin ?? 0)) : Number(big(e.closeTs)));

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

/** Flash events: oracle events that live at most 30 minutes; the flash loop keeps them (fair value and model docs). */
const isFlash = (e: Ev) => e.id !== REALITY_ID && e.a.kind === KIND.ORACLE && Number(big(e.a.resolveTs)) - Number(big(e.a.createdTs)) <= 30 * 60;

// ------------------------------------------------------------------ model

let lastWrite = 0;
async function updateModels(live: Ev[], write = true) {
  const ids = new Set<number>();
  for (const e of live) {
    if (e.id === REALITY_ID) continue;
    const id = Number(e.id);
    ids.add(id);
    try {
      const d = await modelFor(id, e.a, prices, Number(cfg.maxPremiumBps), Number(cfg.swapCutoffMin ?? 0));
      if (d) models.set(id, d);
      else models.delete(id);
    } catch (err) {
      const k = `${id}:${errMsg(err)}`;
      if (!modelErrLogged.has(k)) log(`model #${id} unavailable`, errMsg(err));
      modelErrLogged.add(k);
    }
  }
  if (!write) return;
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
    for (const d of docs) flashWritten.set(d.eventId, { pFair: d.outputs.pFair, pAmm: d.live.pAmm, open: d.swaps_open, t: d.updatedAt });
  } catch (err) {
    log("model write failed", errMsg(err));
  }
}

/** Last model doc written per flash event (what the flash loop compares against). */
const flashWritten = new Map<number, { pFair: number; pAmm: number; open: boolean; t: number }>();

/** Writes the model docs of flash events whose odds, pool or swap state moved since the last write (or every 30 s). */
async function writeFlashModels(ids: number[]) {
  if (MODEL_DRY) return;
  const docs = ids
    .map((id) => models.get(id))
    .filter((d): d is ModelDoc => !!d)
    .filter((d) => {
      const w = flashWritten.get(d.eventId);
      return !w || Math.abs(w.pFair - d.outputs.pFair) >= 0.001 || Math.abs(w.pAmm - d.live.pAmm) >= 0.001 || w.open !== d.swaps_open || d.updatedAt - w.t >= 30;
    });
  if (!docs.length) return;
  try {
    await commit(docs.map((d) => ({ col: "iff_model", id: String(d.eventId), data: { json: JSON.stringify(d), kind: d.kind, pFair: d.outputs.pFair, updatedAt: d.updatedAt } })));
    for (const d of docs) flashWritten.set(d.eventId, { pFair: d.outputs.pFair, pAmm: d.live.pAmm, open: d.swaps_open, t: d.updatedAt });
  } catch (err) {
    log("flash model write failed", errMsg(err));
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
  const feeBps = swapFeeAt(cfg, e as any, t);
  const fee = feeBps / 1e4;
  let amountIn = BigInt(Math.floor(net / (1 - fee)));
  let q = quoteSwap(e as any, dir, amountIn, feeBps, t);
  // stay on the near side of the target if rounding overshoots
  for (let i = 0; i < 4 && q && (dir === 0 ? q.pYesAfter > target + 1e-4 : q.pYesAfter < target - 1e-4); i++) {
    amountIn = (amountIn * 98n) / 100n;
    q = quoteSwap(e as any, dir, amountIn, feeBps, t);
  }
  if (!q) return null;
  return { dir, amountIn, pBefore: p, pAfter: q.pYesAfter, out: q.amountOut };
}

/** The fair keeper: one exact swap to p_fair on the pool that needs it most, by a participating bot. */
async function fairKeeperAct(live: Ev[], extra?: Bot): Promise<{ b: Bot; act: Act; e: Ev } | null> {
  const t = nowS();
  const cands: { e: Ev; gap: number; score: number }[] = [];
  for (const e of live) {
    if (e.id === REALITY_ID || e.a.status !== STATUS.OPEN || t >= swapStop(e.a) - 15 || isStale(e)) continue;
    if (V4 && !repriceOff.has(String(e.id))) continue; // v4: the keeper re-centres the pool (repriceOnce)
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
      const qq = quoteSwap(e.a as any, plan.dir, amountIn, swapFeeAt(cfg, e.a as any, t), t);
      return qq ? { pAfter: qq.pYesAfter, out: qq.amountOut } : { pAfter: plan.pBefore, out: 0n };
    })() };
    if (q.out <= 0n) continue;
    const inW = plan.dir === 0 ? 1 : 0;
    // prefer the arbitrageur, then the market maker, then anyone in the event with an account and SOL
    const ps0 = participants(e);
    if (extra && !ps0.includes(extra)) ps0.push(extra);
    const ps = ps0.sort((a, b) => (a.p.style === "arb" ? -2 : a.p.style === "mm" ? -1 : 0) - (b.p.style === "arb" ? -2 : b.p.style === "mm" ? -1 : 0));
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

/** Events where reprice_pool was refused (e.g. creator-funded): the fair keeper swaps them instead. */
const repriceOff = new Set<string>();

/**
 * v4: re-centres the pools that are off p_fair by more than REPRICE_BAND with the keeper's reprice_pool (inside the
 * vault's books, at most config.repriceMaxBps per call), most mispriced first. Returns how many it moved.
 */
async function repriceOnce(live: Ev[], max = 3): Promise<number> {
  if (!V4) return 0;
  const t = nowS();
  const cands: { e: Ev; target: number; gap: number }[] = [];
  for (const e of live) {
    if (e.id === REALITY_ID || e.a.status !== STATUS.OPEN || t >= swapStop(e.a) - 5 || repriceOff.has(String(e.id))) continue;
    const md = models.get(Number(e.id));
    if (!md) continue;
    const gap = md.target.pPool - poolPrice(e.a as any);
    const flash = isFlash(e);
    // a gap past 4 points is fixed at once; smaller ones wait out the per-event pause
    const since = t - (lastReprice.get(String(e.id)) ?? 0);
    if (Math.abs(gap) < (flash ? REPRICE_BAND_FLASH : REPRICE_BAND)) continue;
    const endgame = flash && swapStop(e.a) - t <= REPRICE_NO_PAUSE_S;
    if (Math.abs(gap) < 0.04 && !endgame && since < (flash ? REPRICE_MIN_S_FLASH : REPRICE_MIN_S)) continue;
    cands.push({ e, target: md.target.pPool, gap });
  }
  cands.sort((a, b) => Math.abs(b.gap) - Math.abs(a.gap));
  let n = 0;
  for (const c of cands.slice(0, max)) {
    const k = String(c.e.id);
    const p = poolPrice(c.e.a as any);
    // at most REPRICE_MAX_60S of total move per event in any 60 s
    const moves = (repriceMoves.get(k) ?? []).filter((m) => m.t > t - 60);
    const room = Math.max(0, REPRICE_MAX_60S - moves.reduce((a, m) => a + m.d, 0));
    let target = c.target;
    if (Math.abs(target - p) > room) {
      target = p + Math.sign(target - p) * room;
      audit.capped++;
      auditDirty = true;
    }
    const bps = Math.max(100, Math.min(9900, Math.round(target * 1e4)));
    const move = Math.abs(bps / 1e4 - p);
    if (move < REPRICE_MIN_MOVE || bps === Math.round(p * 1e4)) {
      audit.skippedNoop++;
      auditDirty = true;
      continue;
    }
    try {
      // never in a slot with someone else's swap or trade on this event: wait for a quiet moment (next loop)
      if (await eventBusy(c.e.id)) {
        audit.deferred++;
        auditDirty = true;
        continue;
      }
      const sig = await send([await (sdk as any).repricePoolIx(keeper.publicKey, c.e.id, bps)], [keeper], { cu: 300_000 });
      ourSigs.add(sig);
      if (ourSigs.size > 2000) ourSigs.delete(ourSigs.values().next().value as string);
      n++;
      audit.reprices++;
      auditDirty = true;
      repriceMoves.set(k, [...moves, { t: nowS(), d: move }]);
      lastReprice.set(k, nowS());
      log(`reprice #${c.e.id} ${p.toFixed(4)} → ${(bps / 1e4).toFixed(4)} (p_fair ${c.target.toFixed(4)}${target !== c.target ? ", capped" : ""})`, sig.slice(0, 10));
      auditSlot(c.e.id, sig).catch(() => {});
    } catch (err) {
      const m = errMsg(err);
      log(`reprice #${c.e.id} failed`, m);
      if (/creator|NotVault|not vault|Unauthorized|InstructionFallbackNotFound|Fallback functions are not supported/i.test(m)) repriceOff.add(String(c.e.id));
    }
  }
  await flushAudit();
  return n;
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
  const q = quoteSwap(e.a as any, dir, amountIn, swapFeeAt(cfg, e.a as any, nowS()), nowS());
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

/** trade_v2 bounded by a worst price WORST_BPS beyond the quoted fill (the sandwich-safe path; legacy trade is retired). */
async function tradeIxFor(b: Bot, e: Ev, w: 0 | 1, m: number, q: bigint, fill: bigint) {
  return sdk.tradeV2Ix(b.kp.publicKey, e.id, { world: w, marketIdx: m, sizeDelta: q, worstPrice: worstPrice(fill, q, WORST_BPS) }, e.a);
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
    ixs: [await tradeIxFor(b, e, w, m, q, fq.fill)],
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

// ------------------------------------------------------------------ house profit sweep

type SweepRow = { t: number; bot: string; name: string; usd: number; events: number[]; sig: string | null; method: string; withdrawSig?: string; shares?: number; sharePriceBefore?: number; sharePriceAfter?: number };
type EventNet = { eventId: number; question: string; landedAt: number | null; complete: boolean; byBot: Record<string, number>; houseNet: number };
type SweepState = {
  done: number[];
  events: EventNet[];
  rows: SweepRow[];
  totalUsd: number;
  pendingUsd: Record<string, number>;
  /** when the events booked before the cash-landing fix were re-booked (iff_meta/cash_land_fix), and what changed */
  rebookedAt?: number;
  rebook?: { eventId: number; before: number; after: number }[];
};

const BOT_BY_ADDR = () => new Map(bots.map((b) => [b.kp.publicKey.toBase58(), b]));

/**
 * The house bots' cash result on a landed event, from the indexer's per-event activity (iff_activity/event_{id}):
 * merged out + landed (into Reality, or paid out in a v4 cash landing; net of the landing fee) − split in. Positions carried into Reality are
 * counted at their landed balance only. Returns null while the activity is not available.
 */
async function houseNetOf(id: number): Promise<EventNet | null> {
  const doc = await getDoc("iff_activity", `event_${id}`);
  if (!doc?.json) return null;
  const rows: any[] = JSON.parse(doc.json).rows ?? [];
  // the doc keeps the newest 200 rows, and events created before the indexer started have no early rows: only an
  // event whose create row is present has its whole history (splits included), so only those are booked
  const complete = rows.some((r) => r.kind === "create");
  const byAddr = BOT_BY_ADDR();
  const byBot: Record<string, number> = {};
  let landedAt: number | null = null;
  for (const r of rows) {
    if (r.kind === "land") landedAt = Math.max(landedAt ?? 0, Number(r.t) || 0);
    const b = byAddr.get(r.owner);
    if (!b) continue;
    const k = b.kp.publicKey.toBase58();
    const size = Number(r.size) || 0;
    if (r.kind === "split") byBot[k] = (byBot[k] ?? 0) - size;
    else if (r.kind === "merge") byBot[k] = (byBot[k] ?? 0) + size;
    // a land row's size is what the account took out, already net of the landing fee (moved into Reality, or paid to
    // the owner in a v4 cash landing), so the fee is not taken off again
    else if (r.kind === "land") byBot[k] = (byBot[k] ?? 0) + size;
  }
  for (const k of Object.keys(byBot)) byBot[k] = Math.round(byBot[k] * 1e6) / 1e6;
  const houseNet = Math.round(Object.values(byBot).reduce((s, v) => s + v, 0) * 100) / 100;
  const e = evs.find((x) => Number(x.id) === id);
  return { eventId: id, question: e ? decodeText(e.a.question) : "", landedAt, complete, byBot, houseNet };
}

async function loadSweepState(): Promise<SweepState> {
  const d = await getDoc("iff_sweeps", "state");
  const st = d?.json ? (JSON.parse(d.json) as SweepState) : null;
  return st ?? { done: [], events: [], rows: [], totalUsd: 0, pendingUsd: {} };
}

/** Vault book value (free + allocated + pending pnl, as the program's book_value) and share price. */
async function vaultNow() {
  const v: any = await sdk.vault();
  const book = Math.max(0, Number(big(v.freeUsdc)) + Number(big(v.allocated)) + Number(big(v.pendingPnl ?? 0))) / 1e6;
  const shares = Number(big(v.totalShares)) / 1e6;
  return { book, shares, sharePrice: shares > 0 ? book / shares : 1, free: Number(big(v.freeUsdc)) / 1e6, pnlRealized: Number(big(v.pnlRealized)) / 1e6, raw: v };
}

/**
 * Pays `usd` from bot `b` into the World Vault: v4 vault_donate (no shares minted, the LPs' share price rises).
 * If its wallet is short, it first merges the difference out of its Reality account, where landed profit sits.
 * Never mints for a sweep. Before v4 nothing is paid (the profit stays owed until vault_donate exists).
 */
async function payToVault(b: Bot, usd: number): Promise<string | null> {
  if (!V4) return null;
  const amount = BigInt(Math.floor(usd * 1e6));
  if (amount < 1_000_000n) return null;
  const ata = getAssociatedTokenAddressSync(cfg.usdcMint, b.kp.publicKey, true, cfg.tokenProgram);
  const bal = await conn.getTokenAccountBalance(ata).then((r) => BigInt(r.value.amount)).catch(() => 0n);
  const ixs: TransactionInstruction[] = [];
  if (bal < amount) {
    const short = amount - bal;
    const ra = await sdk.worldAccount(REALITY_ID, b.kp.publicKey);
    const reality = evs.find((e) => e.id === REALITY_ID);
    if (!ra || !reality) throw new Error(`wallet $${Number(bal) / 1e6} short of $${usd} and no Reality balance`);
    const r = worldRisk(reality.a as any, ra as any, 0, evPrices(reality.a), cfg);
    const can = big(ra.bal[0]) < r.free ? big(ra.bal[0]) : r.free;
    if (can < short) throw new Error(`wallet $${Number(bal) / 1e6} + Reality free $${Number(can) / 1e6} short of $${usd}`);
    ixs.push(await sdk.mergeIx(b.kp.publicKey, REALITY_ID, short, { ownerUsdc: ata, event: reality.a }));
  }
  ixs.push(await (sdk as any).vaultDonateIx(b.kp.publicKey, amount, ata));
  return send([computeBudgetIx(400_000), ...ixs], [b.kp]);
}

/**
 * v4: the vault shares a bot got from earlier vault_deposit sweeps go back to the LPs: withdraw them, then donate
 * the USDC that came out. Returns the row to record, or null when the bot holds no shares (or they are locked).
 */
async function returnShares(b: Bot): Promise<SweepRow | null> {
  if (!V4) return null;
  const lp: any = await sdk.lp(b.kp.publicKey);
  const shares = lp ? big(lp.shares) : 0n;
  if (shares <= 0n) return null;
  if (nowS() < Number(big(lp.lastDepositTs)) + 3600) return null; // LP_LOCK
  const ata = getAssociatedTokenAddressSync(cfg.usdcMint, b.kp.publicKey, true, cfg.tokenProgram);
  const bal0 = await conn.getTokenAccountBalance(ata).then((r) => BigInt(r.value.amount)).catch(() => 0n);
  const before = await vaultNow();
  const w = await send([computeBudgetIx(300_000), await sdk.vaultWithdrawIx(b.kp.publicKey, shares, ata)], [b.kp]);
  const bal1 = await conn.getTokenAccountBalance(ata).then((r) => BigInt(r.value.amount)).catch(() => 0n);
  const out = bal1 - bal0;
  if (out <= 0n) return null;
  const sig = await send([computeBudgetIx(300_000), await (sdk as any).vaultDonateIx(b.kp.publicKey, out, ata)], [b.kp]);
  const after = await vaultNow();
  const usd = Number(out) / 1e6;
  log(`sweep: ${b.p.name} withdrew ${Number(shares) / 1e6} vault shares ($${usd.toFixed(2)}) and donated them back (share price ${before.sharePrice.toFixed(6)} → ${after.sharePrice.toFixed(6)})`, sig.slice(0, 10));
  return { t: nowS(), bot: b.kp.publicKey.toBase58(), name: b.p.name, usd, events: [], sig, method: "vault_withdraw+vault_donate", withdrawSig: w, shares: Number(shares) / 1e6, sharePriceBefore: before.sharePrice, sharePriceAfter: after.sharePrice } as SweepRow;
}

// ------------------------------------------------------------------ vault share price and house net (iff_stats/vault)

type SpPoint = { t: number; sharePrice: number; book: number; shares: number; donatedUsd: number };
let spHist: SpPoint[] | null = null;
let donatedTotal = 0;
let lastVaultStat = 0;

/** Every 10 minutes (and after each sweep): the LP share price series, house net and donations for /vault. */
async function vaultStats(st?: SweepState, force = false) {
  if (!force && nowS() - lastVaultStat < 600) return;
  lastVaultStat = nowS();
  try {
    if (spHist === null) {
      const d = await getDoc("iff_stats", "vault").catch(() => null);
      const j = d?.json ? JSON.parse(d.json) : null;
      spHist = j?.sharePriceHistory ?? [];
      donatedTotal = j?.donatedUsd ?? 0;
    }
    const s = st ?? (await loadSweepState());
    const v = await vaultNow();
    donatedTotal = Math.round(s.rows.filter((r) => /donate/.test(r.method)).reduce((a, r) => a + r.usd, 0) * 100) / 100;
    spHist!.push({ t: nowS(), sharePrice: Math.round(v.sharePrice * 1e8) / 1e8, book: Math.round(v.book * 100) / 100, shares: Math.round(v.shares * 100) / 100, donatedUsd: donatedTotal });
    spHist = spHist!.slice(-2000);
    const houseNet = Math.round(s.events.filter((n) => n.complete).reduce((a, n) => a + n.houseNet, 0) * 100) / 100;
    const perThousand = await vaultPerThousand().catch((err) => {
      log("vault per $1k", errMsg(err));
      return null;
    });
    const body = {
      perThousand,
      sharePrice: v.sharePrice,
      bookUsd: Math.round(v.book * 100) / 100,
      totalShares: Math.round(v.shares * 100) / 100,
      pnlRealizedUsd: v.pnlRealized,
      houseBotsNetOnLandedUsd: houseNet,
      depositedBySweepsUsd: Math.round(s.rows.filter((r) => r.method === "vault_deposit").reduce((a, r) => a + r.usd, 0) * 100) / 100,
      donatedUsd: donatedTotal,
      owedUsd: Math.round(Object.values(s.pendingUsd ?? {}).filter((x) => x > 0).reduce((a, x) => a + x, 0) * 100) / 100,
      v4: V4,
      method: V4
        ? "House bots return their net profit on landed events with vault_donate (no shares minted), and the vault shares earlier vault_deposit sweeps gave them are withdrawn and donated back, so the LP share price carries the house net. Pools are re-centred to the model by the keeper's reprice_pool, inside the vault's books."
        : "Before program v4 the house bots' profit is held as owed; v4 returns it with vault_donate.",
      sharePriceHistory: spHist,
      updatedAt: nowS(),
    };
    if (!SWEEP_DRY) await commit([{ col: "iff_stats", id: "vault", data: { json: JSON.stringify(body), sharePrice: body.sharePrice, donatedUsd: body.donatedUsd, houseBotsNetOnLandedUsd: houseNet, updatedAt: body.updatedAt } }]);
  } catch (err) {
    log("vault stats", errMsg(err));
  }
}

/**
 * Once, after the indexer's cash-landing backfill (iff_meta/cash_land_fix): events already swept were booked with v4
 * cash landings counted as $0, so the bots' result there read as a loss and netted against their later gains, and
 * the donations to the vault came out short. Re-reads every booked event, adds the difference per bot to what it
 * owes (the sweep then donates it), and returns the corrected events so their iff_sweeps/event_{id} docs are rewritten.
 */
async function rebookAfterCashFix(st: SweepState): Promise<EventNet[]> {
  if (st.rebookedAt) return [];
  const fix = await getDoc("iff_meta", "cash_land_fix").catch(() => null);
  const at = Number(fix?.at ?? 0);
  // the indexer flushes the corrected activity docs within seconds; give it two minutes
  if (!fix?.done || !at || nowS() - at < 120) return [];
  const out: EventNet[] = [];
  const notes: { eventId: number; before: number; after: number }[] = [];
  st.pendingUsd = { ...(st.pendingUsd ?? {}) };
  for (let i = 0; i < st.events.length; i++) {
    const old = st.events[i];
    if (!old.complete) continue;
    const now = await houseNetOf(old.eventId);
    if (!now || !now.complete) continue;
    let moved = false;
    for (const k of new Set([...Object.keys(old.byBot), ...Object.keys(now.byBot)])) {
      const d = (now.byBot[k] ?? 0) - (old.byBot[k] ?? 0);
      if (Math.abs(d) < 0.005) continue;
      st.pendingUsd[k] = Math.round(((st.pendingUsd[k] ?? 0) + d) * 1e6) / 1e6;
      moved = true;
    }
    if (!moved) continue;
    notes.push({ eventId: old.eventId, before: old.houseNet, after: now.houseNet });
    st.events[i] = { ...now, landedAt: now.landedAt ?? old.landedAt };
    out.push(st.events[i]);
  }
  st.rebookedAt = nowS();
  st.rebook = notes;
  const delta = notes.reduce((a, n) => a + (n.after - n.before), 0);
  log(`rebook after the cash-landing fix: ${notes.length} events changed, house net ${delta >= 0 ? "+" : ""}$${delta.toFixed(2)} (owed to the vault now $${Object.values(st.pendingUsd).filter((x) => x > 0).reduce((a, x) => a + x, 0).toFixed(2)})`);
  return out;
}

/** The program v4 upgrade (slot 530,465,618): events created after it are "post-v4". */
const V4_SLOT = 530_465_618;
let v4Ts: number | null = null;
const SITE = process.env.IFONLY_SITE ?? "https://ifonlymarkets.xyz";

/**
 * Vault result per $1,000 allocated, for landed keeper events before and after program v4 (re-pricing in the vault's
 * books, vault_donate), from the site's own per-event vault breakdown (/api/vault/breakdown: what land_vault returned
 * minus the allocation, and the house bots' result there).
 */
async function vaultPerThousand() {
  v4Ts ??= await conn.getBlockTime(V4_SLOT);
  if (!v4Ts) return null;
  const r = await fetch(`${SITE}/api/vault/breakdown`, { signal: AbortSignal.timeout(20_000) });
  if (!r.ok) return null;
  const rows = ((await r.json()) as { rows?: any[] }).rows ?? [];
  const created = new Map(evs.map((e) => [Number(e.id), Number(big(e.a.createdTs))]));
  const era = (pre: boolean) => {
    const xs = rows.filter((x) => Number(x.allocated) > 0 && Number.isFinite(Number(x.vaultResult)) && created.has(Number(x.eventId)) && (created.get(Number(x.eventId))! < v4Ts!) === pre);
    const alloc = xs.reduce((a, x) => a + Number(x.allocated), 0);
    const vault = xs.reduce((a, x) => a + Number(x.vaultResult), 0);
    const bots = xs.reduce((a, x) => a + (Number(x.houseBotsResult) || 0), 0);
    const per = (v: number) => (alloc > 0 ? Math.round((v / alloc) * 1000 * 100) / 100 : null);
    const byType: Record<string, { events: number; allocatedUsd: number; vaultPer1k: number | null }> = {};
    for (const t of [...new Set(xs.map((x) => String(x.type)))]) {
      const ys = xs.filter((x) => String(x.type) === t);
      const al = ys.reduce((a, x) => a + Number(x.allocated), 0);
      byType[t] = { events: ys.length, allocatedUsd: Math.round(al * 100) / 100, vaultPer1k: al > 0 ? Math.round((ys.reduce((a, x) => a + Number(x.vaultResult), 0) / al) * 1000 * 100) / 100 : null };
    }
    return {
      events: xs.length,
      allocatedUsd: Math.round(alloc * 100) / 100,
      vaultResultUsd: Math.round(vault * 100) / 100,
      houseBotsResultUsd: Math.round(bots * 100) / 100,
      vaultPer1k: per(vault),
      houseNetPer1k: per(vault + bots),
      byType,
    };
  };
  return {
    v4UpgradeTs: v4Ts,
    preV4: era(true),
    postV4: era(false),
    method: "Landed keeper events in the vault breakdown, split by creation before or after the program v4 upgrade (slot 530,465,618). vaultPer1k = (returned by land_vault − allocated) per $1,000 allocated; houseNetPer1k adds the house bots' result on the same events (which they return with vault_donate).",
  };
}

let sweepBusy = false;
async function sweepOnce() {
  if (sweepBusy || !cfg) return;
  sweepBusy = true;
  try {
    const st = await loadSweepState();
    const rebooked = await rebookAfterCashFix(st);
    const done = new Set(st.done);
    const landed = evs.filter((e) => e.id !== REALITY_ID && e.a.status === STATUS.LANDED && !done.has(Number(e.id)) && !DELISTED.has(Number(e.id)));
    const fresh: EventNet[] = [];
    for (const e of landed) {
      const n = await houseNetOf(Number(e.id));
      if (!n) continue; // not indexed yet: next time
      fresh.push(n);
    }
    // per bot: everything owed (earlier unpaid remainder + the new events' net; losses net against gains)
    const owed: Record<string, number> = { ...(st.pendingUsd ?? {}) };
    for (const n of fresh) if (n.complete) for (const [k, v] of Object.entries(n.byBot)) owed[k] = (owed[k] ?? 0) + v;
    const byAddr = BOT_BY_ADDR();
    const rows: SweepRow[] = [];
    const evIds = fresh.filter((n) => n.complete).map((n) => n.eventId);
    for (const [k, v] of Object.entries(owed)) {
      const b = byAddr.get(k);
      if (!b || v < 1) continue;
      const usd = Math.floor(v * 100) / 100;
      if (SWEEP_DRY) {
        log(`sweep (dry): ${b.p.name} would return $${usd.toFixed(2)} to the vault`);
        continue;
      }
      try {
        if ((await conn.getBalance(b.kp.publicKey)) < MIN_SOL) throw new Error("bot is low on SOL");
        const before = await vaultNow();
        const sig = await payToVault(b, usd);
        if (!sig) continue;
        const after = await vaultNow();
        owed[k] = Math.round((v - usd) * 1e6) / 1e6;
        rows.push({ t: nowS(), bot: k, name: b.p.name, usd, events: evIds, sig, method: "vault_donate", sharePriceBefore: before.sharePrice, sharePriceAfter: after.sharePrice });
        log(`sweep: ${b.p.name} donated $${usd.toFixed(2)} of house profit to the World Vault (events ${evIds.join(",")}), share price ${before.sharePrice.toFixed(6)} → ${after.sharePrice.toFixed(6)}`, sig.slice(0, 10));
      } catch (err) {
        log(`sweep ${b.p.name} $${usd.toFixed(2)} failed (kept as owed)`, errMsg(err));
      }
    }
    // v4: the shares earlier vault_deposit sweeps minted to the bots go back to the LPs
    if (!SWEEP_DRY && V4) {
      for (const b of bots) {
        try {
          if ((await conn.getBalance(b.kp.publicKey)) < MIN_SOL) continue;
          const r = await returnShares(b);
          if (r) rows.push(r);
        } catch (err) {
          log(`sweep: ${b.p.name} share return failed`, errMsg(err));
        }
      }
    }
    if (SWEEP_DRY) return;
    // a negative balance owed (the bot lost) stays and nets against its next gains
    for (const n of fresh) done.add(n.eventId);
    const next: SweepState = {
      done: [...done].sort((a, b) => a - b),
      events: [...st.events, ...fresh].slice(-500),
      rows: [...st.rows, ...rows].slice(-500),
      totalUsd: Math.round((st.totalUsd + rows.reduce((s, r) => s + r.usd, 0)) * 100) / 100,
      pendingUsd: owed,
      rebookedAt: st.rebookedAt,
      rebook: st.rebook,
    };
    const houseNetTotal = Math.round(next.events.filter((n) => n.complete).reduce((s, n) => s + n.houseNet, 0) * 100) / 100;
    const summary = {
      title: "House market-maker profit returned to the World Vault",
      method:
        "Each hour the house bots' cash result on every landed event (merged out + landed into Reality − split in, from the indexer) is netted per bot; a bot with a net gain pays it into the World Vault with vault_donate (program v4, no shares minted, so the LPs' share price rises). Sweeps before v4 used vault_deposit, which minted shares to the bots; those shares are withdrawn and donated back. Pool arbitrage by the house is paid by the vault's LPs, so the house returns it.",
      donatedUsd: Math.round(next.rows.filter((r) => /donate/.test(r.method)).reduce((a, r) => a + r.usd, 0) * 100) / 100,
      depositedUsd: Math.round(next.rows.filter((r) => r.method === "vault_deposit").reduce((a, r) => a + r.usd, 0) * 100) / 100,
      totalUsd: next.totalUsd,
      houseNetOnLandedUsd: houseNetTotal,
      sweeps: next.rows.length,
      lastSweepAt: next.rows.length ? next.rows[next.rows.length - 1].t : null,
      owedUsd: Object.fromEntries(Object.entries(owed).map(([k, v]) => [k, Math.round(v * 100) / 100])),
      rows: next.rows.slice(-100),
      events: next.events.slice(-100).map((n) => ({ eventId: n.eventId, question: n.question, houseNet: n.houseNet, complete: n.complete, landedAt: n.landedAt })),
      updatedAt: nowS(),
    };
    await commit([
      { col: "iff_sweeps", id: "state", data: { json: JSON.stringify(next), updatedAt: nowS() } },
      { col: "iff_sweeps", id: "all", data: { json: JSON.stringify(summary), totalUsd: summary.totalUsd, sweeps: summary.sweeps, updatedAt: nowS() } },
      ...rows.map((r) => ({ col: "iff_sweeps", id: `sweep_${r.t}_${r.bot.slice(0, 8)}_${r.method.slice(0, 12)}`, data: { kind: "sweep", t: r.t, bot: r.bot, name: r.name, usd: r.usd, sig: r.sig, method: r.method, events: r.events, sharePriceBefore: r.sharePriceBefore ?? null, sharePriceAfter: r.sharePriceAfter ?? null } })),
      // one document per landed event: the house bots' cash result there (what the vault page reconciles against)
      ...[...fresh, ...rebooked]
        .filter((n) => n.complete)
        .map((n) => ({
          col: "iff_sweeps",
          id: `event_${n.eventId}`,
          data: { kind: "event", eventId: n.eventId, housePnl: n.houseNet, question: n.question, landedAt: n.landedAt, byBot: n.byBot, json: JSON.stringify({ eventId: n.eventId, housePnl: n.houseNet, byBot: n.byBot }) },
        })),
    ]);
    await vaultStats(next, true);
    if (fresh.length) log(`sweep: ${fresh.length} landed events booked (house net $${fresh.reduce((s, n) => s + n.houseNet, 0).toFixed(2)}), $${rows.reduce((s, r) => s + r.usd, 0).toFixed(2)} returned, total $${next.totalUsd.toFixed(2)}`);
  } catch (err) {
    log("sweep", errMsg(err));
  } finally {
    sweepBusy = false;
  }
}

async function sweepLoop() {
  await sleep(60_000);
  for (;;) {
    await sweepOnce();
    await sleep(SWEEP_S * 1000);
  }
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

/** Live premium of world w, market m (fraction of spot) from the chain skew. */
const livePremium = (e: EventAccount, w: number, m: number) => Number(big(e.markets[m].worlds[w].skew)) / Number(big(e.markets[m].skewScale));

type ArbCand = { e: Ev; w: 0 | 1; m: number; gap: number; target: number; prem: number; score: number; flagship: boolean };

/**
 * Every branch on every open event whose live premium is more than ARB_BAND off the model target: flagships
 * first (largest gap first), then the rest by gap × time left (capped at a week).
 */
function arbCandidates(live: Ev[]): ArbCand[] {
  const t = nowS();
  const out: ArbCand[] = [];
  for (const e of live) {
    if (e.id === REALITY_ID || e.a.status !== STATUS.OPEN || isStale(e)) continue;
    const left = Number(big(e.a.closeTs)) - t;
    if (left < ARB_MIN_LEFT_S) continue;
    const md = models.get(Number(e.id));
    if (!md) continue;
    const flagship = FLAGSHIP.has(Number(e.id));
    for (let m = 0; m < e.a.nMarkets; m++) {
      const mk = md.outputs.markets[m];
      if (!mk) continue;
      for (const w of [0, 1] as const) {
        const target = mk.targetPremium[w];
        const prem = livePremium(e.a, w, m);
        const gap = target - prem;
        if (Math.abs(gap) < ARB_BAND) continue;
        const score = Math.abs(gap) * Math.min(left, 7 * 86400);
        out.push({ e, w, m, gap, target, prem, score, flagship });
      }
    }
  }
  return out.sort((a, b) => Number(b.flagship) - Number(a.flagship) || (a.flagship ? Math.abs(b.gap) - Math.abs(a.gap) : b.score - a.score));
}

/**
 * The arbitrage bot's trade for one candidate: the whole gap (capped at ARB_MAX_USD and the premium cap), with a
 * split of fresh test USDC first when the post-trade world would be short of margin.
 */
async function arbTradeAct(b: Bot, c: ArbCand, a: WorldAccount): Promise<Act | null> {
  const e = c.e;
  const px = evPrices(e.a);
  const { w, m } = c;
  const ss = Number(big(e.a.markets[m].skewScale));
  const S = Number(px[m]) / 1e6;
  if (!(S > 0)) return null;
  let units = c.gap * ss * 0.97;
  const maxUnits = Number(sizeOf(ARB_MAX_USD, px[m]));
  units = Math.sign(units) * Math.min(Math.abs(units), maxUnits);
  let q = BigInt(Math.round(units));
  if (abs(q) < 1000n) return null;
  // stay inside the premium cap: shrink until the fill is allowed
  let fq = quoteFill(e.a as any, w, m, q, px[m], cfg);
  for (let i = 0; i < 6 && fq.overCap; i++) {
    q = (q * 2n) / 3n;
    fq = quoteFill(e.a as any, w, m, q, px[m], cfg);
  }
  if (fq.overCap || abs(q) < 1000n) return null;
  const cur = big(a.pos[w][m].size);
  const reducing = cur !== 0n && cur > 0n !== q > 0n && abs(q) <= abs(cur);
  if (!reducing && assetStale(e.a.markets[m].assetId)) return null;
  const ixs: TransactionInstruction[] = [];
  let what = "";
  if (!reducing) {
    // simulate the fill on a copy of the account and top up margin if needed
    const sim: any = {
      bal: a.bal.map((x: any) => big(x)),
      pos: a.pos.map((row: any) => row.map((p: any) => ({ size: big(p.size), entry: big(p.entry) }))),
    };
    const r0 = applyFill(sim.pos[w][m], q, fq.fill);
    sim.pos[w][m] = r0.pos;
    sim.bal[w] = sim.bal[w] + r0.realized - fq.fee;
    const after = worldRisk(e.a as any, sim, w, px, cfg);
    // keep a cushion of 30% of the world's notional beyond initial margin (the bot holds this inventory for hours)
    const want = after.free - (after.notional * 3n) / 10n;
    if (want < 0n) {
      const need = (-want / USD + 50n) * USD;
      const ata = await ensureUsdc(b, need);
      ixs.push(await sdk.splitIx(b.kp.publicKey, e.id, need, ata));
      what = ` (split $${Number(need) / 1e6} first)`;
    }
  }
  const sym = ["SOL", "BTC", "ETH"][e.a.markets[m].assetId];
  ixs.push(await tradeIxFor(b, e, w, m, q, fq.fill));
  return {
    ixs,
    cu: 500_000,
    what: `arb #${e.id}${c.flagship ? " (flagship)" : ""} ${w === 0 ? "YES" : "NO"} ${q > 0n ? "long" : "short"} ${(Math.abs(Number(q)) / 1e6).toFixed(sym === "BTC" ? 4 : 2)} ${sym} @ ${(Number(fq.fill) / 1e6).toFixed(2)}: prem ${(c.prem * 100).toFixed(3)}% → ${(fq.premiumAfter * 100).toFixed(3)}% (target ${(c.target * 100).toFixed(3)}%)${what}`,
  };
}

/** The arbitrage bot's next move: join or trade the highest-priority gap it can act on. */
async function arbAct(live: Ev[]): Promise<{ b: Bot; act: Act; e: Ev } | null> {
  const arb = bots.find((b) => b.p.style === "arb");
  if (!arb) return null;
  const sol = await conn.getBalance(arb.kp.publicKey);
  if (sol < MIN_SOL) return null;
  for (const c of arbCandidates(live).slice(0, 8)) {
    const a = await acct(c.e.id, arb.kp.publicKey);
    if (!a) {
      // flash events live 15 minutes: their premia are small and the rent is better spent elsewhere
      const span = Number(big(c.e.a.resolveTs)) - Number(big(c.e.a.createdTs));
      if (span <= 30 * 60 || sol < MIN_SOL + 3_000_000) continue;
      return { b: arb, act: await joinEvent(arb, c.e), e: c.e };
    }
    const act = await arbTradeAct(arb, c, a);
    if (act) return { b: arb, act, e: c.e };
  }
  return null;
}

let arbLastLog = 0;
async function arbLoop() {
  await sleep(5_000);
  for (;;) {
    const t0 = Date.now();
    try {
      if (!cfg) await refresh();
      else {
        // fresh skews and prices for the arbitrage bot (the step loop keeps its own cadence)
        evs = (await sdk.allEvents()).map((x) => ({ id: big(x.account.id), a: x.account }));
        for (const o of await sdk.allOracles()) prices.set(o.account.assetId, big(o.account.price));
        acctCache.clear();
      }
      const t = nowS();
      const live = evs.filter((e) => !DELISTED.has(Number(e.id)) && e.id !== REALITY_ID && e.a.status === STATUS.OPEN && t < Number(big(e.a.closeTs)) - 20);
      await updateModels(live, false);
      const r = await arbAct(live);
      if (r) await run(r.b, r.act, r.e);
      else if (t - arbLastLog > 600) {
        arbLastLog = t;
        log("arb: every open branch is within the band of its model target (or not tradable right now)");
      }
    } catch (err) {
      log("arb", errMsg(err));
    }
    await sleep(Math.max(2_000, ARB_S * 1000 - (Date.now() - t0)));
  }
}

/**
 * Flash events every FLASH_S seconds: fresh event and oracle accounts, the model, a model doc whenever it moved, and
 * the pool kept at p_fair (v4 reprice_pool; before it, one exact fair-value swap by a house bot).
 */
let flashBusy = false;
async function flashTick() {
  if (flashBusy || !cfg) return;
  flashBusy = true;
  try {
    const t = nowS();
    const ids = evs.filter((e) => isFlash(e) && !DELISTED.has(Number(e.id)) && e.a.status === STATUS.OPEN && t < Number(big(e.a.resolveTs)) + 5).map((e) => e.id);
    if (!ids.length) return;
    const [accs, oinfos] = await Promise.all([
      sdk.program.account.event.fetchMultiple(ids.map((id) => sdk.eventPda(id))),
      conn.getMultipleAccountsInfo([0, 1, 2].map((a) => sdk.oraclePda(a)), "confirmed"),
    ]);
    oinfos.forEach((info, a) => info && prices.set(a, big(sdk.decodeAccount("oracle", info.data).price)));
    const fl: Ev[] = [];
    accs.forEach((a, i) => a && fl.push({ id: ids[i], a: a as EventAccount }));
    for (const e of fl) {
      const k = evs.findIndex((x) => x.id === e.id);
      if (k >= 0) evs[k] = e;
      try {
        const d = await modelFor(Number(e.id), e.a, prices, Number(cfg.maxPremiumBps), Number(cfg.swapCutoffMin ?? 0));
        if (d) models.set(Number(e.id), d);
      } catch {}
    }
    await writeFlashModels(fl.map((e) => Number(e.id)));
    const open = fl.filter((e) => e.a.status === STATUS.OPEN && nowS() < swapStop(e.a) - 5);
    if (!open.length) return;
    if (V4) {
      await repriceOnce(open);
      return;
    }
    acctCache.clear();
    // the market maker joins every flash event at once (rent comes back on close), so a pool is never left unkept
    const mm = bots.find((b) => b.p.style === "mm");
    if (mm) {
      for (const e of open) {
        if (await acct(e.id, mm.kp.publicKey)) continue;
        if ((await conn.getBalance(mm.kp.publicKey)) < MIN_SOL + 3_000_000) break;
        await run(mm, await joinEvent(mm, e), e);
        acctCache.clear();
        break;
      }
    }
    const fk = await fairKeeperAct(open, mm);
    if (fk) await run(fk.b, fk.act, fk.e);
  } catch (err) {
    log("flash", errMsg(err));
  } finally {
    flashBusy = false;
  }
}

async function flashLoop() {
  await sleep(8_000);
  for (;;) {
    const t0 = Date.now();
    await flashTick();
    await sleep(Math.max(1_000, FLASH_S * 1000 - (Date.now() - t0)));
  }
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

  await vaultStats();
  // 1. fair keeper: pools off p_fair come first (alternating with other work when the gap is small). Flash events
  // are kept by the flash loop; with v4 the keeper re-centres pools with reprice_pool and no bot swaps for it.
  const slow = live.filter((e) => !isFlash(e));
  if (V4) await repriceOnce(slow);
  {
    const urgent = slow.some((e) => {
      const md = models.get(Number(e.id));
      return md && Math.abs(md.target.pPool - poolPrice(e.a as any)) > FAIR_URGENT;
    });
    if (urgent || !lastWasFair || Math.random() < 0.4) {
      const fk = await fairKeeperAct(slow);
      if (fk) {
        lastWasFair = true;
        return run(fk.b, fk.act, fk.e);
      }
    }
    lastWasFair = false;
  }

  // 2. branch premia: the arbitrage loop (arbLoop) closes model gaps on every open event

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
      if (b.p.style === "arb") continue; // the arbitrage bot trades from arbLoop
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
      if (roll < reduceP) act = await tradeAct(b, e, a, "reduce");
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
  if (process.env.BOT_SWEEP_ONCE === "1") {
    // book and pay the sweep once, then exit: BOT_SWEEP_ONCE=1 [BOT_SWEEP_DRY=1] node dist/bots.js
    await refresh();
    await sweepOnce();
    process.exit(0);
  }
  log(`program v4 ${V4 ? "on: reprice_pool, vault_donate" : "off: fair-value swaps, sweeps held as owed"}; flash loop every ${FLASH_S}s; trade_v2 worst price ${WORST_BPS} bp`);
  log(`arbitrage loop every ${ARB_S}s (band ${ARB_BAND * 1e4} bp, up to $${ARB_MAX_USD} a trade); profit sweep every ${SWEEP_S}s${SWEEP_DRY ? " (dry)" : ""}`);
  arbLoop();
  sweepLoop();
  flashLoop();
  for (;;) {
    await step().catch((e) => log("step", errMsg(e)));
    await sleep(rnd(MIN_S, MAX_S) * 1000);
  }
}

main();
