// If Only keeper: oracle sampling, oracle resolution, landing crank, liquidations, rolling events,
// vault top-up / reclaim. Every step reads chain state first, so restarts are idempotent.
//
// Env: IFONLY_RPC, KEEPER_KEYPAIR, FAUCET_KEYPAIR (test-USDC mint authority, used for vault top-ups),
//      ADMIN_KEYPAIR (optional: enables vault_reclaim),
//      KEEPER_EVENTS=0 to stop creating rolling events, KEEPER_SAMPLE_MS (10000).
import { PublicKey, TransactionInstruction } from "@solana/web3.js";
import {
  TOKEN_2022_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  createMintToInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { conn, sdk, send, log, errMsg, sleep, nowS, big, keyPath, loadKey, guardProcess, USD } from "./common";
import { decodeText, oracleHistory, EventAccount, WorldAccount, RESOLVE_FALLBACK_DELAY } from "../../sdk/src/client";
import { ASSETS, PYTH_DEVNET, KIND, STATUS, CATEGORY, CMP, REALITY_ID } from "../../sdk/src/pda";
import { worldRisk } from "../../sdk/src/perp";
import { digital, YEAR_S } from "./model/math";
import { volFor } from "./model/marketData";
import * as fs from "fs";

guardProcess();
const keeper = loadKey(keyPath("KEEPER_KEYPAIR", "keys/keeper.json"));
/** Test-USDC mint authority. Separate from the keeper so the web faucet never holds a program role. */
const faucet = loadKey(keyPath("FAUCET_KEYPAIR", "keys/faucet.json"));
const adminPath = process.env.ADMIN_KEYPAIR;
const admin = adminPath && fs.existsSync(keyPath("ADMIN_KEYPAIR", adminPath)) ? loadKey(keyPath("ADMIN_KEYPAIR", adminPath)) : null;
const MEMO = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
const memoIx = (text: string) => new TransactionInstruction({ programId: MEMO, keys: [], data: Buffer.from(text) });

const SAMPLE_MS = Number(process.env.KEEPER_SAMPLE_MS ?? 10_000);
const CREATE_EVENTS = process.env.KEEPER_EVENTS !== "0";
const SAMPLE_ONLY = process.env.KEEPER_SAMPLE_ONLY === "1";

// Branch skew scales are set from live prices so that KEEPER_SKEW_USD of skew notional is a 100% premium:
// with $500k, a $10k one-sided position moves its world's premium by 2%. (Reality keeps its own deep scales.)
const SKEW_USD = Number(process.env.KEEPER_SKEW_USD ?? 500_000);
export const skewScaleFor = (price6: bigint) => BigInt(Math.round((SKEW_USD / (Number(price6) / 1e6)) * 1e6));
/** Events the apps hide (deployments/devnet.json "delisted"): never counted as an existing rolling slot. */
const DELISTED = new Set((process.env.IFONLY_DELISTED ?? "2,3,6").split(",").filter(Boolean).map(Number));

// ------------------------------------------------------------------ sampling

const oracleKeys = [0, 1, 2].map((a) => sdk.oraclePda(a));
const pythKeys = ASSETS.map((s) => PYTH_DEVNET[s].account);
let lastSampleTs = [0, 0, 0];
let spot = [0n, 0n, 0n];
let sampleFails = 0;

function pythPublishTs(data: Buffer): { price: bigint; ts: number } {
  // disc 8 + write_authority 32 + verification tag (1 = Full → 1 byte; 0 = Partial → 2 bytes)
  const tag = data[40];
  const o = 8 + 32 + (tag === 1 ? 1 : 2) + 32;
  const p = data.readBigInt64LE(o);
  const expo = data.readInt32LE(o + 16);
  const ts = Number(data.readBigInt64LE(o + 20));
  const scale = expo + 6;
  const price = scale >= 0 ? p * 10n ** BigInt(scale) : p / 10n ** BigInt(-scale);
  return { price, ts };
}

async function sampleTick() {
  const infos = await conn.getMultipleAccountsInfo([...oracleKeys, ...pythKeys], "confirmed");
  const ixs: TransactionInstruction[] = [];
  for (let a = 0; a < 3; a++) {
    const oi = infos[a];
    const pi = infos[3 + a];
    if (!oi || !pi) continue;
    const o = sdk.decodeAccount("oracle", oi.data);
    const hist = oracleHistory(o);
    lastSampleTs[a] = hist.length ? hist[hist.length - 1].ts : 0;
    spot[a] = big(o.price);
    const p = pythPublishTs(pi.data);
    // the program only accepts Full-verified updates; a Partial one would fail the whole transaction
    if (pi.data[40] === 1 && p.ts >= lastSampleTs[a] + 5) ixs.push(await sdk.sampleIx(a, o.pythAccount));
  }
  if (!ixs.length) return;
  try {
    await send([memoIx("iff:sample"), ...ixs], [keeper]);
    sampleFails = 0;
  } catch (e) {
    if (++sampleFails % 5 === 1) log("sample failed", errMsg(e));
  }
}

async function sampleLoop() {
  for (;;) {
    const t0 = Date.now();
    await sampleTick().catch((e) => log("sample tick", errMsg(e)));
    await sleep(Math.max(1000, SAMPLE_MS - (Date.now() - t0)));
  }
}

// ------------------------------------------------------------------ chain snapshot

type Ev = { id: bigint; pk: PublicKey; a: EventAccount };
let cfg: Awaited<ReturnType<typeof sdk.config>>;

async function loadEvents(): Promise<Ev[]> {
  const all = await sdk.allEvents();
  return all.map((x) => ({ id: big(x.account.id), pk: x.publicKey, a: x.account })).sort((p, q) => Number(p.id - q.id));
}

async function oraclePrices(): Promise<Map<number, bigint>> {
  const infos = await conn.getMultipleAccountsInfo(oracleKeys, "confirmed");
  const m = new Map<number, bigint>();
  infos.forEach((i, a) => i && m.set(a, big(sdk.decodeAccount("oracle", i.data).price)));
  return m;
}

const pricesFor = (e: EventAccount, pm: Map<number, bigint>) => Array.from({ length: 3 }, (_, m) => (m < e.nMarkets ? pm.get(e.markets[m].assetId) ?? 0n : 0n));

// ------------------------------------------------------------------ resolution + landing

const resolveFailLogged = new Set<string>();

async function resolveDue(evs: Ev[]) {
  const t = nowS();
  for (const e of evs) {
    if (e.a.kind !== KIND.ORACLE || e.a.status !== STATUS.OPEN) continue;
    const rts = Number(big(e.a.resolveTs));
    // v3: without the canonical Pyth update the program resolves from history only from resolve_ts + 300 s
    // (RESOLVE_FALLBACK_DELAY), from the earliest sample at or after resolve_ts (the sample loop takes one every ~10 s).
    if (t < rts + RESOLVE_FALLBACK_DELAY + 3) continue;
    try {
      // No canonical Pyth update passed (Hermes needs an API key): the deterministic history fallback.
      const sig = await send([await sdk.resolveOracleIx(e.id, undefined, e.a)], [keeper]);
      log(`resolved event ${e.id} "${decodeText(e.a.question)}"`, sig.slice(0, 12));
    } catch (err) {
      const k = `${e.id}`;
      if (!resolveFailLogged.has(k) || t % 600 < 30) log(`resolve ${e.id} failed`, errMsg(err));
      resolveFailLogged.add(k);
    }
  }
}

/** Only the owner may land during the first 10 minutes after resolution (program LAND_OWNER_WINDOW). */
const LAND_OWNER_WINDOW = 600;

async function landResolved(evs: Ev[]) {
  const reality = evs.find((x) => x.id === REALITY_ID)?.a;
  for (const e of evs) {
    if (e.a.status !== STATUS.RESOLVED || e.a.kind === KIND.REALITY || e.id === REALITY_ID) continue;
    if (nowS() < Number(big(e.a.resolvedTs)) + LAND_OWNER_WINDOW + 5) continue;
    const accts = await sdk.accountsForEvent(e.id);
    // idle accounts (never funded) do not count toward n_open, so they never need landing
    const open = accts.filter((x) => !x.account.landed && !(x.account as any).idle);
    let landed = 0;
    // up to 2 lands per transaction (each may init a Reality account)
    for (let i = 0; i < open.length; i += 2) {
      const batch = open.slice(i, i + 2);
      try {
        const ixs = await Promise.all(batch.map((x) => sdk.landIx(keeper.publicKey, e.id, x.account.owner, reality)));
        await send(ixs, [keeper], { cu: 400_000 });
        landed += batch.length;
      } catch (err) {
        // fall back to one at a time
        for (const x of batch) {
          try {
            await send([await sdk.landIx(keeper.publicKey, e.id, x.account.owner, reality)], [keeper], { cu: 300_000 });
            landed++;
          } catch (err2) {
            log(`land ${e.id}/${x.account.owner.toBase58().slice(0, 6)} failed`, errMsg(err2));
          }
        }
      }
    }
    if (landed) log(`landed ${landed}/${open.length} accounts of event ${e.id}`);
    const fresh = await sdk.event(e.id);
    if (fresh.status === STATUS.RESOLVED && fresh.nOpen === 0) {
      try {
        const sig = await send([await sdk.landVaultIx(e.id)], [keeper], { cu: 300_000 });
        log(`land_vault event ${e.id}`, sig.slice(0, 12));
      } catch (err) {
        log(`land_vault ${e.id} failed`, errMsg(err));
      }
    }
  }
}

// ------------------------------------------------------------------ liquidations

async function liquidations(evs: Ev[]) {
  const pm = await oraclePrices();
  const all = await sdk.program.account.worldAccount.all();
  const byId = new Map(evs.map((e) => [e.id, e]));
  for (const x of all) {
    const acct = x.account as WorldAccount;
    if (acct.landed) continue;
    const e = byId.get(big(acct.eventId));
    if (!e) continue;
    const ea = e.a;
    let worlds: number[];
    if (ea.kind === KIND.REALITY) worlds = [0];
    else if (ea.status === STATUS.OPEN) worlds = [0, 1];
    else if (ea.status === STATUS.RESOLVED) worlds = [ea.outcome];
    else continue;
    const prices = pricesFor(ea, pm);
    for (const w of worlds) {
      const r = worldRisk(ea as any, acct as any, w, prices, cfg as any);
      if (!r.liquidatable) continue;
      if (acct.owner.equals(keeper.publicKey)) continue;
      try {
        const sig = await send([await sdk.liquidateIx(keeper.publicKey, e.id, acct.owner, w as 0 | 1, ea)], [keeper], { cu: 400_000 });
        log(`liquidated ${acct.owner.toBase58().slice(0, 6)} event ${e.id} world ${w} (equity ${Number(r.equity) / 1e6} < mm ${Number(r.mm) / 1e6})`, sig.slice(0, 12));
      } catch (err) {
        log(`liquidate ${e.id}/${acct.owner.toBase58().slice(0, 6)} failed`, errMsg(err));
      }
    }
  }
}

// ------------------------------------------------------------------ rolling events

type Plan = {
  key: string;
  resolveTs: number;
  closeTs: number;
  createBy: number; // create only while now < createBy
  createFrom: number; // and now >= createFrom
  condAsset: number;
  markets: number[];
  alloc: bigint;
  l0: bigint;
  label: string;
};

const SYM = ["SOL", "BTC", "ETH"];
const hhmm = (ts: number) => new Date(ts * 1000).toISOString().slice(11, 16);
const WEEKDAY = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "14:00 UTC on Tuesday Dec 8": every event question names the time, the weekday and the date in UTC. */
export const whenUtc = (ts: number) => {
  const d = new Date(ts * 1000);
  return `${hhmm(ts)} UTC on ${WEEKDAY[d.getUTCDay()]} ${MONTH[d.getUTCMonth()]} ${d.getUTCDate()}`;
};

function roundThreshold(asset: number, p: bigint): bigint {
  // SOL to $0.10, BTC to $10, ETH to $1 (6dp)
  const step = asset === 0 ? 100_000n : asset === 1 ? 10_000_000n : 1_000_000n;
  return ((p + step / 2n) / step) * step;
}
function fmtUsd(v: bigint): string {
  const n = Number(v) / 1e6;
  return n >= 1000 ? `$${n.toLocaleString("en-US", { maximumFractionDigits: 0 })}` : `$${n.toFixed(2)}`;
}

const FLASH_EVERY = Number(process.env.KEEPER_FLASH_EVERY_MIN ?? 20) * 60;
const FLASH_LEN = Number(process.env.KEEPER_FLASH_LEN_MIN ?? 15) * 60;
// Pool and vault allocation per rolling event. A pm-AMM pool's loss to arbitrage scales with its depth L0, and a
// 15-minute event trades a few hundred dollars, so flash and hourly pools are sized to that demand.
const FLASH_ALLOC = BigInt(process.env.KEEPER_FLASH_ALLOC_USDC ?? 750) * USD;
const HOURLY_ALLOC = BigInt(process.env.KEEPER_HOURLY_ALLOC_USDC ?? 2_500) * USD;
const DAILY_ALLOC = BigInt(process.env.KEEPER_DAILY_ALLOC_USDC ?? 50_000) * USD;
/** Free USDC the vault keeps after any allocation, as a share of its book value (LPs can always withdraw this much). */
const VAULT_FREE_FLOOR_BPS = BigInt(process.env.KEEPER_VAULT_FREE_FLOOR_BPS ?? 1_000);

function plans(t: number): Plan[] {
  const out: Plan[] = [];
  // Flash: resolve at slot + FLASH_LEN, created in the slot's first 6 minutes.
  const slot = Math.floor(t / FLASH_EVERY) * FLASH_EVERY;
  for (const s of [slot, slot + FLASH_EVERY]) {
    const idx = Math.floor(s / FLASH_EVERY);
    const cond = idx % 3; // rotate SOL, BTC, ETH
    // cross-asset only: the condition asset is never a branch market (a same-asset branch is a free option)
    const markets = [0, 1, 2].filter((a) => a !== cond);
    out.push({
      key: `flash`,
      resolveTs: s + FLASH_LEN,
      closeTs: s + FLASH_LEN - 60,
      createFrom: s - 30,
      createBy: s + 6 * 60,
      condAsset: cond,
      markets,
      alloc: FLASH_ALLOC,
      l0: FLASH_ALLOC / 2n,
      label: "flash",
    });
  }
  // Hourly: resolve at the top of the next hour, created in the first 15 minutes of the hour.
  const hour = Math.floor(t / 3600) * 3600;
  {
    const idx = Math.floor(hour / 3600);
    const kind = idx % 2;
    // even hours: condition on BTC, trade SOL + ETH; odd: condition on ETH, trade SOL + BTC
    const cond = kind === 0 ? 1 : 2;
    const markets = kind === 0 ? [0, 2] : [0, 1];
    out.push({
      key: "hourly",
      resolveTs: hour + 3600,
      closeTs: hour + 3600 - 120,
      createFrom: hour - 30,
      createBy: hour + 15 * 60,
      condAsset: cond,
      markets,
      alloc: HOURLY_ALLOC,
      l0: HOURLY_ALLOC / 2n,
      label: "hourly",
    });
  }
  // Daily: SOL at 00:00 UTC tomorrow, traded on BTC and ETH.
  const day = Math.floor(t / 86400) * 86400;
  const dres = day + 86400 + (t - day > 12 * 3600 ? 86400 : 0);
  out.push({
    key: "daily",
    resolveTs: dres,
    closeTs: dres - 600,
    createFrom: 0,
    createBy: dres - 4 * 3600,
    condAsset: 0,
    markets: [1, 2],
    alloc: DAILY_ALLOC,
    l0: DAILY_ALLOC / 2n,
    label: "daily",
  });
  return out;
}

/**
 * Makes sure the vault can fund `alloc` and still keep its free floor: max(KEEPER_VAULT_FREE_FLOOR_BPS, the program's
 * v3 config.minFreeBps) of book value (free + allocated + pending pnl) stays free after the allocation.
 */
async function ensureVaultFree(alloc: bigint) {
  const v = await sdk.vault();
  const free = big(v.freeUsdc);
  const book = free + big(v.allocated) + big((v as any).pendingPnl ?? 0);
  const bps = BigInt(Math.max(Number(VAULT_FREE_FLOOR_BPS), Number((cfg as any)?.minFreeBps ?? 0)));
  // the floor applies to the book after the top-up too, so solve free' − alloc ≥ bps·(book + top-up)
  const floorNow = (book * bps) / 10_000n;
  const need = alloc + floorNow;
  if (free >= need) return;
  // Top up with freshly minted test USDC (the faucet key is the mint authority, the keeper pays and deposits):
  // keeps rolling events funded without the admin key on this machine.
  const short = need - free;
  // top-up t: free + t − alloc ≥ bps·(book + t)  ⇒  t ≥ (bps·book + alloc − free)/(1 − bps)
  const amount = ((short * 10_000n) / (10_000n - bps) / USD + 20_000n) * USD;
  const c = cfg;
  const ata = getAssociatedTokenAddressSync(c.usdcMint, keeper.publicKey, true, c.tokenProgram);
  await send(
    [
      createAssociatedTokenAccountIdempotentInstruction(keeper.publicKey, ata, keeper.publicKey, c.usdcMint, c.tokenProgram),
      createMintToInstruction(c.usdcMint, ata, faucet.publicKey, amount, [], c.tokenProgram),
      await sdk.vaultDepositIx(keeper.publicKey, amount, ata),
    ],
    [keeper, faucet],
    { cu: 300_000 },
  );
  log(`vault top-up ${Number(amount) / 1e6} USDC (free was ${Number(free) / 1e6}, floor ${Number(bps) / 100}% of book ${Number(book) / 1e6})`);
}

async function createRolling(evs: Ev[]) {
  const t = nowS();
  const mine = evs.filter((e) => e.a.kind === KIND.ORACLE && !DELISTED.has(Number(e.id)));
  for (const p of plans(t)) {
    if (t < p.createFrom || t >= p.createBy) continue;
    if (p.closeTs <= t + 60) continue;
    const exists = mine.some((e) => Number(big(e.a.resolveTs)) === p.resolveTs && e.a.condAsset === p.condAsset);
    if (exists) continue;
    const px = spot[p.condAsset];
    if (px <= 0n || p.markets.some((a) => spot[a] <= 0n)) continue;
    const thr = roundThreshold(p.condAsset, px);
    const question = `Will ${SYM[p.condAsset]} be at or above ${fmtUsd(thr)} at ${whenUtc(p.resolveTs)}?`;
    try {
      // seed the pool at the model's fair odds for the rounded threshold (src/model), not at 50%
      const vw = await volFor(p.resolveTs - t);
      const fair = digital(Number(px) / 1e6, Number(thr) / 1e6, vw.vol[p.condAsset], (p.resolveTs - t) / YEAR_S, 0).p;
      // v2: keeper events must start within 25%–75% (thresholds are ~spot, so fair odds are near 50% at birth anyway)
      const p0 = Math.round(Math.min(0.75, Math.max(0.25, fair)) * 1e6);
      await ensureVaultFree(p.alloc);
      const { ix, eventId } = await sdk.createEventIx(keeper.publicKey, {
        question,
        category: CATEGORY.CRYPTO,
        sourceUrl: `https://pyth.network/price-feeds/crypto-${SYM[p.condAsset].toLowerCase()}-usd`,
        kind: KIND.ORACLE,
        condAsset: p.condAsset,
        condCmp: CMP.GTE,
        condThreshold: thr,
        closeTs: p.closeTs,
        resolveTs: p.resolveTs,
        markets: p.markets.map((a) => ({ assetId: a, skewScale: skewScaleFor(spot[a]) })),
        alloc: p.alloc,
        p0,
        l0: p.l0,
      });
      const sig = await send([ix], [keeper], { cu: 400_000 });
      log(`created ${p.label} event ${eventId}: ${question} p0 ${(p0 / 1e6).toFixed(4)} (σ ${vw.vol[p.condAsset].toFixed(3)} ${vw.interval})`, sig.slice(0, 12));
      evs.push({ id: eventId, pk: sdk.eventPda(eventId), a: await sdk.event(eventId) });
    } catch (err) {
      log(`create ${p.label} failed`, errMsg(err));
    }
  }
}

// ------------------------------------------------------------------ reclaim (needs admin key)

const REALITY_KEEP = BigInt(process.env.KEEPER_REALITY_KEEP_USDC ?? 400_000) * USD;
let lastReclaim = 0;
async function reclaim(evs: Ev[]) {
  if (!admin || Date.now() - lastReclaim < 10 * 60_000) return;
  lastReclaim = Date.now();
  const r = evs.find((e) => e.id === REALITY_ID);
  if (!r) return;
  const bal = big(r.a.vaultBal[0]);
  const amount = bal - REALITY_KEEP;
  if (amount < 10_000n * USD) return;
  try {
    const sig = await send([await sdk.vaultReclaimIx(admin.publicKey, REALITY_ID, amount, r.a)], [admin], { cu: 300_000 });
    log(`vault_reclaim ${Number(amount) / 1e6} USDC from Reality`, sig.slice(0, 12));
  } catch (err) {
    log("vault_reclaim failed", errMsg(err));
  }
}

// ------------------------------------------------------------------ main

async function mainLoop() {
  let lastLiq = 0;
  for (;;) {
    const t0 = Date.now();
    try {
      cfg = await sdk.config(true);
      const evs = await loadEvents();
      await resolveDue(evs);
      await landResolved(evs);
      if (CREATE_EVENTS) await createRolling(evs);
      await reclaim(evs);
      if (Date.now() - lastLiq > 15_000) {
        lastLiq = Date.now();
        await liquidations(evs);
      }
    } catch (e) {
      log("main tick", errMsg(e));
    }
    if (Date.now() - t0 > 90_000) log(`slow tick ${Math.round((Date.now() - t0) / 1000)}s`);
    await sleep(Math.max(2000, 15_000 - (Date.now() - t0)));
  }
}

async function main() {
  const bal = await conn.getBalance(keeper.publicKey);
  log(`keeper ${keeper.publicKey.toBase58()} ${bal / 1e9} SOL, mint authority ${faucet.publicKey.toBase58()}, admin ${admin ? "loaded" : "absent"}, rpc ${new URL(conn.rpcEndpoint).host}`);
  await sdk.loadOracles();
  setInterval(async () => {
    const b = await conn.getBalance(keeper.publicKey).catch(() => -1);
    log(`heartbeat keeper ${b / 1e9} SOL, last samples ${lastSampleTs.map((x) => nowS() - x).join("/")}s ago`);
  }, 10 * 60_000);
  sampleLoop();
  if (!SAMPLE_ONLY) mainLoop();
}

main();
