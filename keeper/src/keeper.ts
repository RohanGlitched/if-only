// If Only keeper: oracle sampling, oracle resolution, landing crank, liquidations, rolling events,
// vault top-up / reclaim. Every step reads chain state first, so restarts are idempotent.
//
// Env: IFONLY_RPC, KEEPER_KEYPAIR, FAUCET_KEYPAIR (test-USDC mint authority, used for vault top-ups),
//      ADMIN_KEYPAIR (optional: enables vault_reclaim),
//      KEEPER_EVENTS=0 to stop creating rolling events, KEEPER_SAMPLE_MS (30000 outside resolution windows), KEEPER_BURST_S (20),
//      KEEPER_FLASH_DAY_MIN (20), KEEPER_FLASH_NIGHT_MIN (30, 18:00-03:00 UTC), KEEPER_RUNWAY_UNTIL (2026-12-16T00:00Z),
//      KEEPER_CADENCE_LEVEL (0-3: fixes the cadence level instead of choosing it from the runway),
//      RELAYER_ADDRESS (the web relayer; its runway doc is iff_meta/relayer). The keeper sweeps the rent the relayer
//      sponsored back to it with sweep_rent (program v4), so the relayer's key never sits on this machine.
//
// Resolution timing: in the ±KEEPER_BURST_S seconds around every open oracle event's resolve_ts the sample loop
// reads the condition feed every second and stores every new Pyth update, so the oracle history holds the first
// update after resolve_ts. A fast loop then resolves as soon as the program accepts it (program v4: at once from
// that stored sample; v3: from resolve_ts + 300 s). Each resolution's path, sample and lag are written into the
// event's model doc (iff_model/{id}.resolution) and iff_resolutions/all.
import { PublicKey, TransactionInstruction } from "@solana/web3.js";
import {
  ExtensionType,
  TOKEN_2022_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  createMintToInstruction,
  getAssociatedTokenAddressSync,
  getExtensionTypes,
  unpackAccount,
} from "@solana/spl-token";
import { Transaction } from "@solana/web3.js";
import { conn, sdk, send, log, errMsg, sleep, nowS, big, keyPath, loadKey, guardProcess, USD } from "./common";
import { commit, getDoc } from "./firestore";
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
/** The web relayer (fee and rent payer for practice wallets): its balance and runway are published; no key here. */
const relayer = { publicKey: new PublicKey(process.env.RELAYER_ADDRESS ?? "BZdSF6gtBiopkracGsQdyvPsbcyQXBE9ngbi4VqM3cU4") };
const MEMO = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
const memoIx = (text: string) => new TransactionInstruction({ programId: MEMO, keys: [], data: Buffer.from(text) });

/** Outside the resolution windows (where the feed is read every second) a sample every 30 s is plenty: trades refresh
 *  the oracles they touch themselves, and liquidations accept prices up to 600 s old. */
const SAMPLE_MS = Number(process.env.KEEPER_SAMPLE_MS ?? 30_000);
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
/** Seconds either side of a resolve_ts in which the condition feed is read every second. */
const BURST_S = Number(process.env.KEEPER_BURST_S ?? 20);
/** Program SAMPLE_SPACING: v3 stores a sample only this long after the previous one. */
const SAMPLE_SPACING = 5;
/** resolve_ts and condition asset of every open oracle event (refreshed by the main loop). */
let watch: { id: bigint; ts: number; asset: number }[] = [];
/** Newest publish time sent per asset (samples sent in a burst are not awaited). */
const sentTs = [0, 0, 0];
/** Pyth updates seen around each resolve_ts: `${eventId}` → [{ ts, prev, price, stored }] */
const burstSeen = new Map<string, { ts: number; prev: number; price: number; sent: boolean }[]>();

function pythPublishTs(data: Buffer): { price: bigint; ts: number; prev: number } {
  // disc 8 + write_authority 32 + verification tag (1 = Full → 1 byte; 0 = Partial → 2 bytes)
  const tag = data[40];
  const o = 8 + 32 + (tag === 1 ? 1 : 2) + 32;
  const p = data.readBigInt64LE(o);
  const expo = data.readInt32LE(o + 16);
  const ts = Number(data.readBigInt64LE(o + 20));
  const prev = Number(data.readBigInt64LE(o + 28));
  const scale = expo + 6;
  const price = scale >= 0 ? p * 10n ** BigInt(scale) : p / 10n ** BigInt(-scale);
  return { price, ts, prev };
}

/** The resolve_ts each asset is bursting around right now, if any. */
function bursts(t: number): Map<number, { ts: number; ids: bigint[] }> {
  const m = new Map<number, { ts: number; ids: bigint[] }>();
  for (const w of watch) {
    // ±BURST_S around resolve_ts, and after it until the feed's first update at or after resolve_ts is seen
    // (devnet push feeds can go a minute without an update), up to the 300 s fallback
    const waiting = t > w.ts && t < w.ts + RESOLVE_FALLBACK_DELAY && !(burstSeen.get(String(w.id)) ?? []).some((x) => x.ts >= w.ts);
    if (Math.abs(t - w.ts) > BURST_S && !waiting) continue;
    const cur = m.get(w.asset);
    if (cur && cur.ts === w.ts) cur.ids.push(w.id);
    else if (!cur || Math.abs(t - w.ts) < Math.abs(t - cur.ts)) m.set(w.asset, { ts: w.ts, ids: [w.id] });
  }
  return m;
}

/** Signs and sends without waiting for confirmation (burst samples: the next second's read decides what to send). */
async function sendNoWait(ixs: TransactionInstruction[]) {
  const tx = new Transaction().add(...ixs);
  const { blockhash } = await conn.getLatestBlockhash("confirmed");
  tx.recentBlockhash = blockhash;
  tx.feePayer = keeper.publicKey;
  tx.sign(keeper);
  return conn.sendRawTransaction(tx.serialize(), { skipPreflight: false, preflightCommitment: "confirmed", maxRetries: 2 });
}

async function sampleTick() {
  const t = nowS();
  const burst = bursts(t);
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
    if (pi.data[40] !== 1) continue;
    const b = burst.get(a);
    if (b) {
      for (const id of b.ids) {
        const k = String(id);
        const seen = burstSeen.get(k) ?? [];
        if (!seen.some((x) => x.ts === p.ts)) seen.push({ ts: p.ts, prev: p.prev, price: Number(p.price) / 1e6, sent: false });
        burstSeen.set(k, seen);
      }
      // every new update; but none in the SAMPLE_SPACING seconds before resolve_ts, so the v3 spacing can never
      // drop the first update at or after it
      const fresh = p.ts > Math.max(lastSampleTs[a], sentTs[a]);
      const blocked = p.ts < b.ts && p.ts >= b.ts - SAMPLE_SPACING;
      if (fresh && !blocked) {
        ixs.push(await sdk.sampleIx(a, o.pythAccount));
        sentTs[a] = p.ts;
        for (const id of b.ids) for (const x of burstSeen.get(String(id)) ?? []) if (x.ts === p.ts) x.sent = true;
      }
    } else if (p.ts >= lastSampleTs[a] + 5) ixs.push(await sdk.sampleIx(a, o.pythAccount));
  }
  if (!ixs.length) return;
  try {
    if (burst.size) await sendNoWait([memoIx("iff:sample"), ...ixs]);
    else await send([memoIx("iff:sample"), ...ixs], [keeper]);
    sampleFails = 0;
  } catch (e) {
    if (++sampleFails % 5 === 1) log("sample failed", errMsg(e));
  }
}

async function sampleLoop() {
  for (;;) {
    const t0 = Date.now();
    await sampleTick().catch((e) => log("sample tick", errMsg(e)));
    // every second from BURST_S before a resolve_ts to BURST_S after it
    const t = nowS();
    const soon = watch.some((w) => w.ts - t <= BURST_S + SAMPLE_MS / 1000 && t - w.ts <= BURST_S) || bursts(t).size > 0;
    await sleep(soon ? Math.max(200, 1000 - (Date.now() - t0)) : Math.max(1000, SAMPLE_MS - (Date.now() - t0)));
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
const resolving = new Set<string>();
const resolvedDone = new Set<string>();
const resolveNext = new Map<string, number>();
let lastEvs: Ev[] = [];

/** "canonical update" (a PriceUpdateV2 passed in), "canonical sample" (v4, the stored first update after
 *  resolve_ts), "fallback sample" (the earliest stored sample at or after resolve_ts, from resolve_ts + 300 s). */
const PATHS = ["canonical update", "canonical sample", "fallback sample"] as const;

async function resolveOne(e: Ev) {
  const k = String(e.id);
  if (resolving.has(k) || resolvedDone.has(k)) return;
  const t = nowS();
  const rts = Number(big(e.a.resolveTs));
  if (t < rts || t < (resolveNext.get(k) ?? 0)) return;
  resolving.add(k);
  try {
    // Without a Hermes key no PriceUpdateV2 is passed: the program takes the stored canonical sample (v4) at once,
    // or the deterministic history fallback from resolve_ts + RESOLVE_FALLBACK_DELAY.
    const sig = await send([await sdk.resolveOracleIx(e.id, undefined, e.a)], [keeper]);
    resolvedDone.add(k);
    log(`resolved event ${e.id} "${decodeText(e.a.question)}" ${t - rts}s after its time`, sig.slice(0, 12));
    await recordResolution(e, sig).catch((err) => log(`resolution record ${e.id}`, errMsg(err)));
  } catch (err) {
    const m = errMsg(err);
    // before the fallback opens, retry every 2 s for a canonical sample (v4), then wait for resolve_ts + 300 s
    // (a bare "Simulation failed." carries no program log: inside the fallback delay it is the same wait)
    const early = /FallbackTooEarly|TooEarlyToResolve|only 300 s after|No oracle sample in the resolution window/i.test(m) || (/^Simulation failed/i.test(m) && t < rts + RESOLVE_FALLBACK_DELAY);
    resolveNext.set(k, early ? (t - rts < 60 ? t + 2 : Math.min(t + 15, rts + RESOLVE_FALLBACK_DELAY + 1)) : t + 15);
    if (!early && (!resolveFailLogged.has(k) || t % 600 < 30)) log(`resolve ${e.id} failed`, m);
    if (!early) resolveFailLogged.add(k);
    if (/EventNotOpen|not open/i.test(m)) resolvedDone.add(k);
  } finally {
    resolving.delete(k);
  }
}

async function resolveDue(evs: Ev[]) {
  for (const e of evs) {
    if (e.a.kind !== KIND.ORACLE || e.a.status !== STATUS.OPEN) continue;
    await resolveOne(e);
  }
}

/** Fast loop: every second, any open oracle event past its resolve_ts is tried (see resolveOne for the back-off). */
async function resolveLoop() {
  for (;;) {
    const t = nowS();
    const due = lastEvs.filter((e) => e.a.kind === KIND.ORACLE && e.a.status === STATUS.OPEN && t >= Number(big(e.a.resolveTs)));
    for (const e of due) await resolveOne(e).catch(() => {});
    await sleep(1000);
  }
}

/** Writes how the event resolved (path, sample, lags, the Pyth updates seen around resolve_ts) into its model doc. */
async function recordResolution(e: Ev, sig: string) {
  const rts = Number(big(e.a.resolveTs));
  const tx = await conn.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
  const evs = sdk.parseEvents(tx?.meta?.logMessages ?? []);
  const r = evs.find((x) => /^resolved$/i.test(x.name))?.data;
  if (!r) return;
  const sampleTs = Number(big(r.sampleTs));
  const at = Number(big(r.ts));
  const pathIdx = r.path === undefined || r.path === null ? (at < rts + RESOLVE_FALLBACK_DELAY ? 1 : 2) : Number(r.path);
  const price = Number(big(r.resolvedPrice)) / 1e6;
  const thr = Number(big(e.a.condThreshold)) / 1e6;
  // the oracle history around resolve_ts, as stored on chain
  const o = sdk.decodeAccount("oracle", (await conn.getAccountInfo(sdk.oraclePda(e.a.condAsset), "confirmed"))!.data);
  const hist = oracleHistory(o).filter((s) => s.ts >= rts - 60 && s.ts <= rts + 300).map((s) => ({ ts: s.ts, price: Number(s.price) / 1e6 }));
  const before = hist.filter((s) => s.ts < rts).pop() ?? null;
  const seen = (burstSeen.get(String(e.id)) ?? []).sort((a, b) => a.ts - b.ts);
  const firstAfter = seen.find((x) => x.ts >= rts) ?? null;
  const resolution = {
    path: PATHS[pathIdx] ?? "sample",
    rule:
      pathIdx === 2
        ? "earliest stored sample at or after the resolve time, accepted from resolve time + 300 s"
        : pathIdx === 1
          ? "the stored first Pyth update after the resolve time (prev_publish_time < resolve time <= publish_time)"
          : "a Pyth PriceUpdateV2 with prev_publish_time < resolve time <= publish_time",
    resolveTs: rts,
    samplePublishTs: sampleTs,
    sampleLagS: sampleTs - rts,
    resolvedAt: at,
    resolveLagS: at - rts,
    price,
    threshold: thr,
    cmp: (e.a.condCmp as number) === 1 ? "<" : ">=",
    outcome: Number(r.outcome) === 0 ? "YES" : "NO",
    sig,
    lastSampleBefore: before,
    storedAround: hist.slice(0, 20),
    firstPythUpdateAfter: firstAfter && { ts: firstAfter.ts, prevPublishTs: firstAfter.prev, price: firstAfter.price, lagS: firstAfter.ts - rts },
    pythUpdatesSeen: seen.slice(0, 40),
    burstS: BURST_S,
    note: "The keeper reads the condition feed every second from 20 s before the resolve time until 20 s after it, and on until the feed's first update at or after the resolve time, and stores each new Pyth update in the oracle history. The lag after the resolve time is the devnet feed's own update gap (sponsored push feeds update every few seconds to about a minute).",
  };
  burstSeen.delete(String(e.id));
  const id = String(e.id);
  const cur = await getDoc("iff_model", id).catch(() => null);
  const doc = cur?.json ? JSON.parse(cur.json) : { eventId: Number(e.id), question: decodeText(e.a.question) };
  doc.resolution = resolution;
  doc.status = "resolved";
  const all = await getDoc("iff_resolutions", "all").catch(() => null);
  const rows: any[] = all?.json ? JSON.parse(all.json).rows ?? [] : [];
  const row = { eventId: Number(e.id), question: decodeText(e.a.question), ...resolution, pythUpdatesSeen: undefined, storedAround: undefined };
  const next = [row, ...rows.filter((x) => x.eventId !== Number(e.id))].slice(0, 200);
  const lags = next.map((x) => x.resolveLagS).filter((v) => Number.isFinite(v));
  await commit([
    { col: "iff_model", id, data: { ...(cur ?? {}), json: JSON.stringify(doc), kind: doc.kind ?? "oracle", updatedAt: cur?.updatedAt ?? nowS(), resolvedPath: resolution.path, resolveLagS: resolution.resolveLagS } },
    { col: "iff_resolutions", id: "all", data: { json: JSON.stringify({ rows: next }), n: next.length, medianResolveLagS: lags.length ? lags.sort((a, b) => a - b)[Math.floor(lags.length / 2)] : null, updatedAt: nowS() } },
  ]);
  log(`resolution #${e.id}: ${resolution.path}, sample ${resolution.sampleLagS}s after its time, resolved ${resolution.resolveLagS}s after`);
}

/** Only the owner may land during the first 10 minutes after resolution (program LAND_OWNER_WINDOW). */
const LAND_OWNER_WINDOW = 600;

/**
 * Only a plain USDC account receives a cash landing: no extension but ImmutableOwner, and not frozen. An owner can add
 * required memos (MemoTransfer), a CPI guard and so on to their own Token-2022 account, and any of them can make the
 * program's push fail, which would block the landing and with it land_vault (R4 G1).
 */
async function plainUsdcAccount(ata: PublicKey): Promise<boolean> {
  const info = await conn.getAccountInfo(ata, "confirmed").catch(() => null);
  if (!info) return false;
  try {
    const acc = unpackAccount(ata, info, info.owner);
    if (acc.isFrozen) return false;
    return getExtensionTypes(acc.tlvData).every((t) => t === ExtensionType.ImmutableOwner);
  } catch {
    return false;
  }
}

/**
 * v4: an account with no positions in the winning world is landed in cash to the owner's USDC account (no
 * Reality account, so the keeper pays no rent for it); otherwise, or when the owner's USDC account is not a plain
 * one, or `noCash`, its balance and positions move into Reality (the path nothing the owner does can block).
 */
async function landFor(e: Ev, owner: PublicKey, reality?: EventAccount, opts: { noCash?: boolean } = {}): Promise<{ ix: TransactionInstruction; cash: boolean; skipped: boolean }> {
  let cashTo: PublicKey | undefined =
    !opts.noCash && typeof (sdk as any).cashLandTarget === "function" ? await (sdk as any).cashLandTarget(e.id, owner, e.a).catch(() => undefined) : undefined;
  let skipped = false;
  if (cashTo && !(await plainUsdcAccount(cashTo))) {
    cashTo = undefined;
    skipped = true;
  }
  const ix = cashTo ? await (sdk as any).landIx(keeper.publicKey, e.id, owner, reality, e.a, { cashTo }) : await sdk.landIx(keeper.publicKey, e.id, owner, reality);
  return { ix, cash: !!cashTo, skipped };
}

/** Network trouble, not a refusal: retried on the next tick as it is. */
const TRANSIENT = /blockhash|block height exceeded|not confirmed|timed? ?out|429|Too Many|fetch failed|ECONNRESET|ETIMEDOUT|socket|Node is behind|502|503|504/i;

/** Landings that went another way, and accounts no path could land (iff_meta/landing). */
type LandNote = { eventId: number; owner: string; at: number; what: "cash refused, landed in Reality" | "cash skipped (USDC account has extensions)" | "cannot land"; error?: string; sig?: string };
let landNotes: LandNote[] = [];
let landNotesDirty = false;
let landNotesLoaded = false;
const landFails = new Map<string, number>();
function noteLanding(n: LandNote) {
  landNotes = [n, ...landNotes.filter((x) => !(x.eventId === n.eventId && x.owner === n.owner && x.what === n.what))].slice(0, 200);
  landNotesDirty = true;
}
async function flushLandNotes() {
  if (!landNotesLoaded) {
    landNotesLoaded = true;
    const d = await getDoc("iff_meta", "landing").catch(() => null);
    const old: LandNote[] = d?.json ? JSON.parse(d.json).notes ?? [] : [];
    for (const n of old) if (!landNotes.some((x) => x.eventId === n.eventId && x.owner === n.owner && x.what === n.what)) landNotes.push(n);
    landNotes = landNotes.slice(0, 200);
  }
  if (!landNotesDirty) return;
  landNotesDirty = false;
  const stuck = landNotes.filter((n) => n.what === "cannot land").length;
  await commit([
    {
      col: "iff_meta",
      id: "landing",
      data: {
        json: JSON.stringify({
          notes: landNotes,
          rule: "A cash landing goes only to a plain USDC account (no extension but ImmutableOwner, not frozen). If it is refused anyway, the keeper lands the same account through Reality, which no owner action can block, so every event reaches land_vault. Accounts no path could land are listed as 'cannot land'.",
        }),
        n: landNotes.length,
        stuck,
        updatedAt: nowS(),
      },
    },
  ]).catch((err) => log("landing notes", errMsg(err)));
}

/** Lands one account: cash if it can, Reality if the cash landing is refused. Returns how it landed. */
async function landOne(e: Ev, owner: PublicKey, reality?: EventAccount): Promise<"cash" | "reality"> {
  const first = await landFor(e, owner, reality);
  if (first.skipped) noteLanding({ eventId: Number(e.id), owner: owner.toBase58(), at: nowS(), what: "cash skipped (USDC account has extensions)" });
  try {
    await send([first.ix], [keeper], { cu: 300_000 });
    return first.cash ? "cash" : "reality";
  } catch (err) {
    const m = errMsg(err);
    if (!first.cash || TRANSIENT.test(m)) throw err;
    // the owner's USDC account refused the push (e.g. Token-2022 required memos): land through Reality instead
    const again = await landFor(e, owner, reality, { noCash: true });
    const sig = await send([again.ix], [keeper], { cu: 300_000 });
    log(`land ${e.id}/${owner.toBase58().slice(0, 6)}: cash landing refused (${m}), landed in Reality`, sig.slice(0, 12));
    noteLanding({ eventId: Number(e.id), owner: owner.toBase58(), at: nowS(), what: "cash refused, landed in Reality", error: m, sig });
    return "reality";
  }
}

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
        const built = await Promise.all(batch.map((x) => landFor(e, x.account.owner, reality)));
        if (built.some((b) => b.skipped)) throw new Error("one at a time");
        await send(built.map((b) => b.ix), [keeper], { cu: 400_000 });
        landed += batch.length;
      } catch {
        // one at a time, each with the Reality fallback
        for (const x of batch) {
          const k = `${e.id}/${x.account.owner.toBase58()}`;
          try {
            await landOne(e, x.account.owner, reality);
            landed++;
            landFails.delete(k);
          } catch (err2) {
            const m = errMsg(err2);
            const n = (landFails.get(k) ?? 0) + 1;
            landFails.set(k, n);
            log(`land ${e.id}/${x.account.owner.toBase58().slice(0, 6)} failed (${n})`, m);
            // not network trouble, three times running: every path refused it, so it holds land_vault back
            if (n >= 3 && !TRANSIENT.test(m)) {
              if (n === 3 || n % 40 === 0) log(`CANNOT LAND ${k}: land_vault for event ${e.id} waits on it`, m);
              noteLanding({ eventId: Number(e.id), owner: x.account.owner.toBase58(), at: nowS(), what: "cannot land", error: m });
            }
          }
        }
      }
    }
    await flushLandNotes();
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
        const liq = async () => send([await sdk.liquidateIx(keeper.publicKey, e.id, acct.owner, w as 0 | 1, ea)], [keeper], { cu: 400_000 });
        // v4: a liquidation cannot share a slot with a trade in the market; try again in the next slot
        const sig = await liq().catch(async (err) => {
          if (!/LiquidationSameSlot|same slot/i.test(errMsg(err))) throw err;
          await sleep(800);
          return liq();
        });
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

const FLASH_LEN = Number(process.env.KEEPER_FLASH_LEN_MIN ?? 15) * 60;

// ------------------------------------------------------------------ cadence (SOL runway governor)
//
// Every event the keeper creates locks about 0.0036 SOL of rent for good (no close_event), which is ~90% of its burn.
// The cadence is chosen once an hour so the keeper's SOL lasts until KEEPER_RUNWAY_UNTIL (the end of judging): the
// richest level whose projected burn fits, from the measured cost per event and the measured burn of everything else.
// Every flash cadence divides the hour, so a change at the top of an hour never shifts a slot that already exists.
const FLASH_DAY_MIN = Number(process.env.KEEPER_FLASH_DAY_MIN ?? process.env.KEEPER_FLASH_EVERY_MIN ?? 20);
const FLASH_NIGHT_MIN = Number(process.env.KEEPER_FLASH_NIGHT_MIN ?? 30);
const NIGHT_FROM_H = 18;
const NIGHT_TO_H = 3;
const isNight = (t: number) => {
  const h = new Date(t * 1000).getUTCHours();
  return h >= NIGHT_FROM_H || h < NIGHT_TO_H;
};
const RUNWAY_UNTIL = Math.floor(Date.parse(process.env.KEEPER_RUNWAY_UNTIL ?? "2026-12-16T00:00:00Z") / 1000);
const KEEPER_LOW_SOL = 0.1;
type Level = { flashDay: number; flashNight: number; hourlyAtNight: boolean };
const LEVELS: Level[] = [
  { flashDay: FLASH_DAY_MIN, flashNight: FLASH_NIGHT_MIN, hourlyAtNight: true },
  { flashDay: 30, flashNight: 60, hourlyAtNight: true },
  { flashDay: 30, flashNight: 60, hourlyAtNight: false },
  { flashDay: 60, flashNight: 60, hourlyAtNight: false },
];
const NIGHT_HOURS = (24 - NIGHT_FROM_H + NIGHT_TO_H) % 24;
const eventsPerDay = (l: Level) => ((24 - NIGHT_HOURS) * 60) / l.flashDay + (NIGHT_HOURS * 60) / l.flashNight + (l.hourlyAtNight ? 24 : 24 - NIGHT_HOURS) + 1;
let level = 0;
let levelHour = -1;
/** SOL per created event (rent + fee), measured around each create; 0.0036 measured on Dec 7. */
let eventCostSol = 0.0036;
/** Creates in the last few hours, to take them out of the measured burn. */
let createdAt: number[] = [];
/** Keeper burn per hour from everything but event creation (samples, landings, reprices, Reality rent). */
let baseBurnSolH = 0.0015;
let levelWhy = "";

const flashEvery = (t: number) => 60 * (isNight(t) ? LEVELS[level].flashNight : LEVELS[level].flashDay);

/** Picks the cadence level for this hour (see above). */
function chooseLevel(t: number, sol: number) {
  const hour = Math.floor(t / 3600);
  if (hour === levelHour) return;
  levelHour = hour;
  const hoursLeft = (RUNWAY_UNTIL - t) / 3600;
  const prev = level;
  const forced = process.env.KEEPER_CADENCE_LEVEL;
  if (forced !== undefined && forced !== "" && Number(forced) >= 0 && Number(forced) < LEVELS.length) {
    level = Math.floor(Number(forced));
    levelWhy = "set by KEEPER_CADENCE_LEVEL";
  } else if (hoursLeft <= 0) {
    level = 0;
    levelWhy = "past the runway target";
  } else {
    const avail = Math.max(0, sol - KEEPER_LOW_SOL);
    const fit = LEVELS.findIndex((l) => avail / (baseBurnSolH + (eventsPerDay(l) / 24) * eventCostSol) >= hoursLeft);
    level = fit < 0 ? LEVELS.length - 1 : fit;
    const burn = baseBurnSolH + (eventsPerDay(LEVELS[level]) / 24) * eventCostSol;
    levelWhy = `${avail.toFixed(3)} SOL above the low mark, ${hoursLeft.toFixed(0)} h to go: level ${level} burns ~${burn.toFixed(4)} SOL/h (${eventsPerDay(LEVELS[level]).toFixed(0)} events/day at ${eventCostSol.toFixed(4)} SOL + ${baseBurnSolH.toFixed(4)} SOL/h), lasts ${(avail / burn).toFixed(0)} h`;
  }
  if (level !== prev || hour % 6 === 0) log(`cadence level ${level} (flash every ${LEVELS[level].flashDay} min by day, ${LEVELS[level].flashNight} at night; hourly at night ${LEVELS[level].hourlyAtNight ? "on" : "off"}): ${levelWhy}`);
}
// Pool and vault allocation per rolling event, sized to the demand each kind has shown (indexer iff_event_stats,
// Dec 7): flash events trade $0–$870 outside the house (most $0), hourly events a few hundred to a few thousand,
// and the daily pool's depth only paid arbitrage (event 1's $300k pool lost $39k in the odds pool). A pm-AMM pool's
// loss to arbitrage scales with its depth L0, so depth follows demand: flash $500, hourly $1,500, daily $25,000.
// R4: flash pools still paid the arbitrage bot what the vault lost; keeper events can only be vault-funded (a
// creator-funded event refuses reprice_pool), so the flash pool is halved to $250.
const FLASH_ALLOC = BigInt(process.env.KEEPER_FLASH_ALLOC_USDC ?? 250) * USD;
const HOURLY_ALLOC = BigInt(process.env.KEEPER_HOURLY_ALLOC_USDC ?? 1_500) * USD;
const DAILY_ALLOC = BigInt(process.env.KEEPER_DAILY_ALLOC_USDC ?? 25_000) * USD;
/** Free USDC the vault keeps after any allocation, as a share of its book value (LPs can always withdraw this much). */
const VAULT_FREE_FLOOR_BPS = BigInt(process.env.KEEPER_VAULT_FREE_FLOOR_BPS ?? 1_000);

function plans(t: number): Plan[] {
  const out: Plan[] = [];
  // Flash: resolve at slot + FLASH_LEN, created in the slot's first 6 minutes (cadence: see chooseLevel).
  const every = flashEvery(t);
  const slot = Math.floor(t / every) * every;
  for (const s of [slot, slot + every]) {
    const idx = Math.floor(s / every);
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
  // Hourly: resolve at the top of the next hour, created in the first 15 minutes of the hour (not at night on the
  // leaner cadence levels).
  const hour = Math.floor(t / 3600) * 3600;
  if (LEVELS[level].hourlyAtNight || !isNight(hour)) {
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
    // a flash slot is one event whatever its condition asset (the rotation depends on the cadence)
    const exists = mine.some((e) => Number(big(e.a.resolveTs)) === p.resolveTs && (p.key === "flash" || e.a.condAsset === p.condAsset));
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
      const before = await conn.getBalance(keeper.publicKey, "confirmed").catch(() => null);
      const sig = await send([ix], [keeper], { cu: 400_000 });
      createdAt.push(nowS());
      const after = before === null ? null : await conn.getBalance(keeper.publicKey, "confirmed").catch(() => null);
      // the sampler may spend a fee in between; keep plausible readings only
      if (before !== null && after !== null && before - after > 1e6 && before - after < 2e7) eventCostSol = eventCostSol * 0.7 + ((before - after) / 1e9) * 0.3;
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

// ------------------------------------------------------------------ relayer rent reclaim + runway

/** Lamports the relayer keeps for fees; /api/relay pauses below it (web RELAYER_POLICY.relayReserveSol). */
const RELAYER_RESERVE_SOL = Number(process.env.RELAYER_RESERVE_SOL ?? 0.05);
type RelayerPoint = { t: number; sol: number; reclaimedSol: number };
let relayerHist: RelayerPoint[] = [];
let reclaimedSol = 0;
let reclaimedAccounts = 0;
let relayerLoaded = false;

/**
 * Sponsored rent back to whoever paid it (the relayer for practice wallets, the keeper for accounts it created when
 * landing): sweep_rent with the keeper as cranker (program v4). The program allows it for landed accounts, accounts
 * of resolved or landed events (nothing left in the winning world), and accounts idle for an hour (never funded,
 * or an empty Reality account). Open events with funded accounts are left alone.
 */
async function sweepSponsoredRent(evs: Ev[]) {
  if (typeof (sdk as any).sweepRentIx !== "function") return;
  const byId = new Map(evs.map((e) => [e.id, e]));
  const all = await sdk.program.account.worldAccount.all();
  const t = nowS();
  const todo: { id: bigint; owner: PublicKey; payer: PublicKey }[] = [];
  for (const x of all) {
    const a = x.account as any;
    const payer = a.rentPayer as PublicKey | undefined;
    if (!payer || payer.equals(PublicKey.default) || payer.equals(a.owner)) continue;
    const e = byId.get(big(a.eventId));
    if (!e) continue;
    const old = t >= Number(big(a.createdTs ?? 0)) + 3600;
    const reality = e.a.kind === KIND.REALITY || e.id === REALITY_ID;
    const empty = (w: number) => big(a.bal[w]) === 0n && Array.from({ length: e.a.nMarkets }, (_, m) => big(a.pos[w][m].size) === 0n).every(Boolean);
    let ok = false;
    if (a.landed) ok = true;
    else if (reality) ok = old && empty(0);
    else if (e.a.status === STATUS.LANDED) ok = true;
    else if (e.a.status === STATUS.RESOLVED) ok = empty(e.a.outcome);
    else ok = !!a.idle && old;
    if (ok) todo.push({ id: e.id, owner: a.owner, payer });
  }
  if (!todo.length) return;
  const before = await conn.getBalance(relayer.publicKey);
  let n = 0;
  for (let i = 0; i < todo.length && i < 120; i += 4) {
    const batch = todo.slice(i, i + 4);
    try {
      await send(await Promise.all(batch.map((x) => (sdk as any).sweepRentIx(keeper.publicKey, x.id, x.owner, x.payer))), [keeper], { cu: 200_000 });
      n += batch.length;
    } catch {
      for (const x of batch) {
        try {
          await send([await (sdk as any).sweepRentIx(keeper.publicKey, x.id, x.owner, x.payer)], [keeper], { cu: 100_000 });
          n++;
        } catch (err2) {
          log(`sweep_rent ${x.id}/${x.owner.toBase58().slice(0, 6)} failed`, errMsg(err2));
        }
      }
    }
  }
  const after = await conn.getBalance(relayer.publicKey);
  const got = Math.max(0, (after - before) / 1e9);
  reclaimedSol += got;
  reclaimedAccounts += n;
  if (n) log(`sweep_rent: ${n} sponsored accounts closed, ${got.toFixed(6)} SOL back to the relayer (now ${(after / 1e9).toFixed(4)})`);
}

/** Relayer balance, burn rate (net of reclaimed rent) and hours of runway to its reserve, in iff_meta/relayer. */
/** Restores the runway history and reclaim totals from iff_meta/relayer once, before the first sweep. */
async function loadRelayerDoc() {
  if (!relayerLoaded) {
    relayerLoaded = true;
    const d = await getDoc("iff_meta", "relayer").catch(() => null);
    if (d?.json) {
      const j = JSON.parse(d.json);
      relayerHist = j.history ?? [];
      reclaimedSol = j.reclaimed?.sol ?? 0;
      reclaimedAccounts = j.reclaimed?.accounts ?? 0;
    }
  }
}

async function relayerRunway() {
  await loadRelayerDoc();
  const sol = (await conn.getBalance(relayer.publicKey)) / 1e9;
  const t = nowS();
  relayerHist.push({ t, sol, reclaimedSol });
  relayerHist = relayerHist.filter((p) => p.t >= t - 48 * 3600).slice(-600);
  // burn over the last 3 hours (at least 30 minutes of data): the balance drop, as it happened (reclaims included)
  const win = relayerHist.filter((p) => p.t >= t - 3 * 3600);
  const first = win[0];
  let burn: number | null = null;
  if (first && t - first.t >= 1800) burn = Math.max(0, ((first.sol - sol) / (t - first.t)) * 3600);
  const gross = first && t - first.t >= 1800 ? Math.max(0, ((first.sol - sol + (reclaimedSol - first.reclaimedSol)) / (t - first.t)) * 3600) : null;
  const runwayH = burn === null ? null : burn <= 1e-9 ? null : Math.max(0, (sol - RELAYER_RESERVE_SOL) / burn);
  const status = sol <= RELAYER_RESERVE_SOL ? "paused" : runwayH !== null && runwayH < 6 ? "low" : runwayH !== null && runwayH < 24 ? "warn" : burn === null ? "measuring" : "ok";
  const body = {
    address: relayer.publicKey.toBase58(),
    sol: Math.round(sol * 1e6) / 1e6,
    reserveSol: RELAYER_RESERVE_SOL,
    burnSolPerHour: burn === null ? null : Math.round(burn * 1e6) / 1e6,
    grossBurnSolPerHour: gross === null ? null : Math.round(gross * 1e6) / 1e6,
    runwayHours: runwayH === null ? null : Math.round(runwayH * 10) / 10,
    status,
    alert: status === "ok" || status === "measuring" ? null : status === "paused" ? "Relayer at its reserve: sponsored transactions are paused." : `Relayer has about ${runwayH!.toFixed(1)} h of SOL left at the current burn.`,
    reclaimed: { sol: Math.round(reclaimedSol * 1e6) / 1e6, accounts: reclaimedAccounts, method: "sweep_rent cranked by the keeper every 10 minutes (reclaim_rent by the relayer before program v4)" },
    method: "burn = drop in the relayer's balance over the last 3 hours (net of rent taken back); runway = (balance − reserve) / burn. Devnet airdrops are closed, so reclaimed rent is the only refill.",
    history: relayerHist.filter((_, i, a) => i % Math.max(1, Math.floor(a.length / 150)) === 0 || i === a.length - 1),
    updatedAt: t,
  };
  if (body.alert) log(`relayer ${status}: ${body.alert}`);
  await commit([{ col: "iff_meta", id: "relayer", data: { json: JSON.stringify(body), sol: body.sol, burnSolPerHour: body.burnSolPerHour, runwayHours: body.runwayHours, status, updatedAt: t } }]);
}

/** Keeper balance, burn and hours of runway to its low mark, in iff_meta/keeper (shown in /api/health), and the
 *  measured burn of everything but event creation, for the cadence governor. */
type KeeperPoint = { t: number; sol: number; creates: number };
let keeperHist: KeeperPoint[] = [];
let keeperLoaded = false;
let createsTotal = 0;
async function keeperRunway() {
  if (!keeperLoaded) {
    keeperLoaded = true;
    const d = await getDoc("iff_meta", "keeper").catch(() => null);
    if (d?.json) {
      const j = JSON.parse(d.json);
      keeperHist = (j.history ?? []).map((p: any) => ({ t: p.t, sol: p.sol, creates: p.creates ?? 0 }));
      createsTotal = keeperHist.length ? keeperHist[keeperHist.length - 1].creates : 0;
      if (Number.isFinite(j.eventCostSol)) eventCostSol = j.eventCostSol;
    }
  }
  const t = nowS();
  createsTotal += createdAt.length;
  createdAt = [];
  const sol = (await conn.getBalance(keeper.publicKey)) / 1e9;
  keeperHist.push({ t, sol, creates: createsTotal });
  keeperHist = keeperHist.filter((p) => p.t >= t - 48 * 3600).slice(-600);
  const win = keeperHist.filter((p) => p.t >= t - 3 * 3600);
  const first = win[0];
  let burn: number | null = null;
  if (first && t - first.t >= 1800) {
    const h = (t - first.t) / 3600;
    burn = Math.max(0, (first.sol - sol) / h);
    const creates = createsTotal - first.creates;
    baseBurnSolH = Math.max(0.0005, (first.sol - sol - creates * eventCostSol) / h);
  }
  const runwayH = burn === null ? null : burn <= 1e-9 ? null : Math.max(0, (sol - KEEPER_LOW_SOL) / burn);
  const status = sol <= KEEPER_LOW_SOL ? "low" : runwayH !== null && runwayH < 12 ? "warn" : burn === null ? "measuring" : "ok";
  const lv = LEVELS[level];
  const body = {
    address: keeper.publicKey.toBase58(),
    sol: Math.round(sol * 1e6) / 1e6,
    lowSol: KEEPER_LOW_SOL,
    burnSolPerHour: burn === null ? null : Math.round(burn * 1e6) / 1e6,
    baseBurnSolPerHour: Math.round(baseBurnSolH * 1e6) / 1e6,
    eventCostSol: Math.round(eventCostSol * 1e6) / 1e6,
    runwayHours: runwayH === null ? null : Math.round(runwayH * 10) / 10,
    runwayUntil: new Date(RUNWAY_UNTIL * 1000).toISOString(),
    cadence: { level, flashEveryMinDay: lv.flashDay, flashEveryMinNight: lv.flashNight, nightUtc: `${NIGHT_FROM_H}:00-${NIGHT_TO_H}:00`, hourlyAtNight: lv.hourlyAtNight, eventsPerDay: Math.round(eventsPerDay(lv)), why: levelWhy },
    status,
    method: "burn = drop in the keeper's balance over the last 3 hours; runway = (balance − 0.1 SOL) / burn. Event rent (no close_event) is most of it, so the cadence level is chosen hourly to last until runwayUntil.",
    history: keeperHist.filter((_, i, a) => i % Math.max(1, Math.floor(a.length / 150)) === 0 || i === a.length - 1),
    updatedAt: t,
  };
  if (status === "warn" || status === "low") log(`keeper ${status}: ${body.runwayHours ?? "?"} h of SOL left at ${body.burnSolPerHour} SOL/h`);
  await commit([{ col: "iff_meta", id: "keeper", data: { json: JSON.stringify(body), sol: body.sol, burnSolPerHour: body.burnSolPerHour, runwayHours: body.runwayHours, status, level, updatedAt: t } }]);
}

// ------------------------------------------------------------------ main

async function mainLoop() {
  let lastLiq = 0;
  let lastRent = Date.now() - 9 * 60_000;
  for (;;) {
    const t0 = Date.now();
    try {
      cfg = await sdk.config(true);
      const evs = await loadEvents();
      lastEvs = evs;
      watch = evs.filter((e) => e.a.kind === KIND.ORACLE && e.a.status === STATUS.OPEN).map((e) => ({ id: e.id, ts: Number(big(e.a.resolveTs)), asset: e.a.condAsset as number }));
      await resolveDue(evs);
      await landResolved(evs);
      if (CREATE_EVENTS) {
        if (levelHour !== Math.floor(nowS() / 3600)) chooseLevel(nowS(), (await conn.getBalance(keeper.publicKey, "confirmed")) / 1e9);
        await createRolling(evs);
      }
      await reclaim(evs);
      if (relayer && Date.now() - lastRent > 10 * 60_000) {
        lastRent = Date.now();
        await loadRelayerDoc().catch(() => {});
        await sweepSponsoredRent(evs).catch((e) => log("sweep_rent", errMsg(e)));
        await relayerRunway().catch((e) => log("relayer runway", errMsg(e)));
        await keeperRunway().catch((e) => log("keeper runway", errMsg(e)));
      }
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
  log(`keeper ${keeper.publicKey.toBase58()} ${bal / 1e9} SOL, mint authority ${faucet.publicKey.toBase58()}, admin ${admin ? "loaded" : "absent"}, relayer ${relayer.publicKey.toBase58().slice(0, 6)} (rent sweep on), burst ±${BURST_S}s, rpc ${new URL(conn.rpcEndpoint).host}`);
  await sdk.loadOracles();
  setInterval(async () => {
    const b = await conn.getBalance(keeper.publicKey).catch(() => -1);
    log(`heartbeat keeper ${b / 1e9} SOL, last samples ${lastSampleTs.map((x) => nowS() - x).join("/")}s ago`);
  }, 10 * 60_000);
  sampleLoop();
  if (!SAMPLE_ONLY) {
    mainLoop();
    resolveLoop();
  }
}

main();
