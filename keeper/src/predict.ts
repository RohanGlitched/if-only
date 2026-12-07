// If Only x PREDICT: keeps the pm-AMM twin markets of If Only's flagship events (deployments/devnet.json
// "predictTwins", created by src/predict-setup.ts on PREDICT's deployed program) and publishes them as a third odds
// reading next to If Only's own pool and the model.
//
// Every PREDICT_TICK_S (90 s):
//   read      all twins in one RPC call; price at now (reserves rescaled to the decayed L_eff, as the program does),
//             reserves, pool value, LP stake, and volume/trade counts from the market's swap transactions;
//   publish   Firestore iff_predict/{eventId} and iff_predict/all (served at /api/indexer/predict?event=ID);
//   arbitrage when the twin is off the model's fair odds by more than PREDICT's 2% swap fee, one small USDC buy
//             moves it most of the way back (PREDICT_ARB_STEP_USDC per swap, PREDICT_ARB_DAY_USDC per day);
//             matched YES+NO is redeemed back to USDC;
//   resolve   once the If Only event has resolved (Pyth sample for oracle events, the resolver for macro events) and
//             the twin's end_ts has passed, the twin is resolved with the same outcome by its authority
//             (keys/predict.json), then the LP residuals and winning tokens are claimed;
//   fund      PREDICT's faucet now pays about 20 mUSDC a day (a shared daily cap), so it is claimed once a day and the
//             mUSDC goes in small deposits (PREDICT_LP_CHUNK_USDC, 15) until each twin has PREDICT_LP_TARGET_USDC (40):
//             the twins in PREDICT_FUND_FIRST (17, 18) are filled first, then the thinnest of the rest.
//   status    each row carries status "awaiting_liquidity" (created, no deposit yet), "live" (funded, priced, trading),
//             "closed" (past end_ts) or "resolved", plus statusText for people.
//
// Env: PREDICT_KEYPAIR (keys/predict.json), IFONLY_PREDICT_EVENTS ("17,18,24,8"), PREDICT_STATE, PREDICT_TICK_S (90),
//      PREDICT_LP_TARGET_USDC (40), PREDICT_LP_CHUNK_USDC (15), PREDICT_LP_MIN_USDC (10), PREDICT_RESERVE_USDC (0),
//      PREDICT_FUND_FIRST ("17,18"), PREDICT_FAUCET_EVERY_S (86400), PREDICT_BAND (0.02),
//      PREDICT_ARB_STEP_USDC (5), PREDICT_ARB_DAY_USDC (10: the faucet pays ~20 a day), PREDICT_DRY=1 (read and publish only), PREDICT_ONCE=1.
import { PublicKey } from "@solana/web3.js";
import type { MarketAccount } from "@pm-amm/sdk";
import { phiInv, phi, i80f48ToNumber } from "@pm-amm/sdk/math";
import { conn, sdk, log, errMsg, sleep, nowS, keyPath, loadKey, guardProcess, readJson, writeJson } from "./common";
import { STATUS } from "../../sdk/src/pda";
import { commit, getDoc } from "./firestore";
import { pmAmmClient, twinMarketId, claimFaucet, pmAmmAppUrl, explorerAccount, PM_AMM_USDC, PM_AMM_PROGRAM } from "./pmamm";
import { fetchMarkets, marketState, minOutput, quoteSwap, priceAfterSwap } from "./pm-amm-helpers";

guardProcess();

const env = (k: string, d: number) => (process.env[k] !== undefined && process.env[k] !== "" ? Number(process.env[k]) : d);
const authority = loadKey(keyPath("PREDICT_KEYPAIR", "keys/predict.json"));
const EVENTS = (process.env.IFONLY_PREDICT_EVENTS ?? "17,18,24,8").split(",").filter(Boolean).map(Number);
const STATE_FILE = process.env.PREDICT_STATE ?? "state/predict-state.json";
const TICK_S = env("PREDICT_TICK_S", 90);
const LP_TARGET = env("PREDICT_LP_TARGET_USDC", 40);
const LP_CHUNK = env("PREDICT_LP_CHUNK_USDC", 15);
/** Smallest deposit worth a transaction. */
const LP_MIN = env("PREDICT_LP_MIN_USDC", 10);
const RESERVE = env("PREDICT_RESERVE_USDC", 0);
/** Twins funded before any other, in this order (the week-long BTC and ETH events). */
const FUND_FIRST = (process.env.PREDICT_FUND_FIRST ?? "17,18").split(",").filter(Boolean).map(Number);
/** After a successful faucet claim, wait this long before the next (the faucet has a daily cap). */
const FAUCET_EVERY_S = env("PREDICT_FAUCET_EVERY_S", 86_400);
const BAND = env("PREDICT_BAND", 0.02);
const ARB_STEP = env("PREDICT_ARB_STEP_USDC", 5);
const ARB_DAY = env("PREDICT_ARB_DAY_USDC", 10);
const DRY = process.env.PREDICT_DRY === "1";
const ONCE = process.env.PREDICT_ONCE === "1";
/** No arbitrage in the last stretch before end_ts: L_eff is small there and a fixed-size trade moves the price a lot. */
const ARB_STOP_S = 30 * 60;
/** No new liquidity into a twin with less than this left. */
const DEPOSIT_STOP_S = 12 * 3600;

const client = pmAmmClient(authority);
const me = authority.publicKey;

interface TwinState {
  lastSig?: string;
  volumeRaw: number;
  trades: number;
  outside: number;
  lastTradeTs: number;
  resolveSig?: string;
  claimed?: boolean;
  lastResidualTs?: number;
  lastSwapSig?: string;
  lastSwapTs?: number;
}
interface State {
  twins: Record<string, TwinState>;
  faucetNextTs: number;
  faucetClaims: number;
  arbDay: string;
  arbSpentRaw: number;
}
const state: State = readJson<State>(STATE_FILE, { twins: {}, faucetNextTs: 0, faucetClaims: 0, arbDay: "", arbSpentRaw: 0 });
const tw = (id: number): TwinState => (state.twins[id] ??= { volumeRaw: 0, trades: 0, outside: 0, lastTradeTs: 0 });

const twins = EVENTS.map((eventId) => {
  const marketId = twinMarketId(eventId);
  const market = client.marketPda(marketId);
  return { eventId, marketId, market, yesMint: client.yesMint(market), noMint: client.noMint(market) };
});

const today = () => new Date().toISOString().slice(0, 10);
const usd = (raw: number) => Math.round(raw) / 1e6;

async function tokenBalances(): Promise<Map<string, number>> {
  const r = await conn.getParsedTokenAccountsByOwner(me, { programId: new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA") });
  const m = new Map<string, number>();
  for (const a of r.value) {
    const info = (a.account.data as any).parsed?.info;
    if (info) m.set(info.mint, (m.get(info.mint) ?? 0) + Number(info.tokenAmount.amount));
  }
  return m;
}

async function model(eventId: number): Promise<{ pFair: number; pAmm: number | null; updatedAt: number } | null> {
  try {
    const d = await getDoc("iff_model", String(eventId));
    if (!d?.json) return null;
    const j = JSON.parse(d.json);
    const pFair = Number(j?.outputs?.pFair);
    if (!Number.isFinite(pFair)) return null;
    const pAmm = Number(j?.live?.pAmm);
    return { pFair, pAmm: Number.isFinite(pAmm) ? pAmm : null, updatedAt: Number(j.updatedAt ?? d.updatedAt ?? 0) };
  } catch (e) {
    log(`model ${eventId} read failed`, errMsg(e));
    return null;
  }
}

/** Swap volume and trade counts from the market's transactions since the last one seen. */
async function scanTrades(t: (typeof twins)[number]) {
  const s = tw(t.eventId);
  const sigs = await conn.getSignaturesForAddress(t.market, { until: s.lastSig, limit: 200 }, "confirmed");
  if (!sigs.length) return;
  const ok = sigs.filter((x) => !x.err).map((x) => x.signature).reverse();
  for (let i = 0; i < ok.length; i += 20) {
    const txs = await conn.getParsedTransactions(ok.slice(i, i + 20), { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
    for (const tx of txs) {
      if (!tx?.meta || !tx.meta.logMessages?.some((l) => l.includes("Instruction: Swap"))) continue;
      const signer = tx.transaction.message.accountKeys.find((k) => k.signer)?.pubkey.toBase58();
      const bal = (arr: any[] | null | undefined) =>
        (arr ?? []).filter((b) => b.mint === PM_AMM_USDC.toBase58() && b.owner === signer).reduce((a, b) => a + Number(b.uiTokenAmount.amount), 0);
      const d = Math.abs(bal(tx.meta.postTokenBalances) - bal(tx.meta.preTokenBalances));
      s.volumeRaw += d;
      s.trades += 1;
      if (signer && signer !== me.toBase58()) s.outside += 1;
      s.lastTradeTs = Math.max(s.lastTradeTs, tx.blockTime ?? 0);
    }
  }
  s.lastSig = sigs[0].signature;
}

const side = (outcome: number): "yes" | "no" => (outcome === 0 ? "yes" : "no");

async function tryTx(label: string, f: () => Promise<string>): Promise<string | null> {
  if (DRY) {
    log(`dry: ${label}`);
    return null;
  }
  try {
    const sig = await f();
    log(label, sig.slice(0, 12));
    return sig;
  } catch (e) {
    log(`${label} failed`, errMsg(e));
    return null;
  }
}

/** Size of a USDC buy (raw) that moves the twin to `target`, capped at `cap`. */
function sizeFor(m: MarketAccount, dir: "usdcToYes" | "usdcToNo", target: number, cap: number): number {
  const reaches = (a: number) => {
    const p = priceAfterSwap(m, dir, a);
    return dir === "usdcToYes" ? p >= target : p <= target;
  };
  if (!reaches(cap)) return cap;
  let lo = 0;
  let hi = cap;
  for (let i = 0; i < 40; i++) {
    const mid = Math.floor((lo + hi) / 2);
    if (reaches(mid)) hi = mid;
    else lo = mid;
  }
  return hi;
}

async function tick() {
  const t0 = nowS();
  if (state.arbDay !== today()) {
    state.arbDay = today();
    state.arbSpentRaw = 0;
  }
  const [markets, evs, bals, sol] = await Promise.all([
    fetchMarkets(client, twins.map((t) => t.market)),
    sdk.program.account.event.fetchMultiple(twins.map((t) => sdk.eventPda(t.eventId))),
    tokenBalances(),
    conn.getBalance(me),
  ]);
  const lps = (await (client.program.account as any).lpPosition.fetchMultiple(twins.map((t) => client.lpPosition(t.market, me)))) as any[];
  let usdcRaw = bals.get(PM_AMM_USDC.toBase58()) ?? 0;
  const rows: any[] = [];
  const now = nowS();

  for (let i = 0; i < twins.length; i++) {
    const t = twins[i];
    const m = markets[i];
    const ev: any = evs[i];
    const s = tw(t.eventId);
    const mdl = await model(t.eventId);
    if (!m) {
      rows.push({ eventId: t.eventId, market: t.market.toBase58(), marketId: t.marketId, status: "missing", updatedAt: now });
      continue;
    }
    await scanTrades(t).catch((e) => log(`trades ${t.eventId}`, errMsg(e)));
    const endTs = m.endTs.toNumber();
    const funded = i80f48ToNumber(m.lZero) > 0;
    let st = funded ? marketState(m, now) : null;
    let yes = bals.get(t.yesMint.toBase58()) ?? 0;
    let no = bals.get(t.noMint.toBase58()) ?? 0;

    // ---- resolution hook: the twin follows the If Only event's outcome
    const evResolved = ev && (ev.status === STATUS.RESOLVED || ev.status === STATUS.LANDED);
    if (evResolved && !m.resolved && now > endTs + 5) {
      const sig = await tryTx(`resolve twin of event ${t.eventId} ${side(ev.outcome).toUpperCase()}`, () => client.send.resolveMarket(t.market, side(ev.outcome)));
      if (sig) s.resolveSig = sig;
    }
    if (m.resolved && !s.claimed) {
      if (funded) await tryTx(`claim LP residuals of twin ${t.eventId}`, () => client.send.claimLpResiduals(t.market));
      const b = await tokenBalances();
      const held = (b.get(t.yesMint.toBase58()) ?? 0) + (b.get(t.noMint.toBase58()) ?? 0);
      const won = held > 0 ? await tryTx(`claim winnings of twin ${t.eventId}`, () => client.send.claimWinnings(t.market)) : null;
      if (!DRY && (held === 0 || won)) s.claimed = true;
    }

    // ---- gentle arbitrage toward the model
    const live = st && !m.resolved && st.secondsLeft > ARB_STOP_S && ev?.status === STATUS.OPEN;
    const fresh = mdl && now - mdl.updatedAt < 30 * 60;
    if (live && fresh && st && mdl) {
      const gap = st.price - mdl.pFair;
      if (Math.abs(gap) > BAND && state.arbSpentRaw < ARB_DAY * 1e6) {
        const dir = gap > 0 ? "usdcToNo" : "usdcToYes";
        const target = Math.min(0.99, Math.max(0.01, mdl.pFair + Math.sign(gap) * (BAND / 2)));
        const cap = Math.min(ARB_STEP * 1e6, ARB_DAY * 1e6 - state.arbSpentRaw, Math.max(0, usdcRaw - 5e6));
        const amt = cap > 1e6 ? sizeFor(m, dir, target, Math.floor(cap)) : 0;
        if (amt >= 1e6) {
          const q = quoteSwap(m, dir, amt);
          const sig = await tryTx(
            `arb twin ${t.eventId}: ${(st.price * 100).toFixed(2)}% vs model ${(mdl.pFair * 100).toFixed(2)}%, ${dir} ${usd(amt)} mUSDC`,
            () => client.send.swap(t.market, dir, amt, minOutput(q)),
          );
          if (sig) {
            state.arbSpentRaw += amt;
            usdcRaw -= amt;
            s.lastSwapSig = sig;
            s.lastSwapTs = now;
            if (dir === "usdcToYes") yes += q.out;
            else no += q.out;
          }
        }
      }
      // LP residuals arrive as YES+NO as L_eff decays: claim them every 6 h, and redeem matched pairs to USDC
      if (now - (s.lastResidualTs ?? 0) > 6 * 3600) {
        await tryTx(`claim LP residuals of twin ${t.eventId}`, () => client.send.claimLpResiduals(t.market));
        if (!DRY) s.lastResidualTs = now;
        const b = await tokenBalances();
        yes = b.get(t.yesMint.toBase58()) ?? 0;
        no = b.get(t.noMint.toBase58()) ?? 0;
      }
      const pairs = Math.min(yes, no);
      if (pairs >= 5e6) {
        const sig = await tryTx(`redeem ${usd(pairs)} pairs of twin ${t.eventId}`, () => client.send.redeemPair(t.market, pairs));
        if (sig) usdcRaw += pairs;
      }
    }

    // re-read after any transaction so the published price is the one on-chain now
    const m2 = s.lastSwapTs === now || s.resolveSig ? ((await client.fetchMarket(t.market)) ?? m) : m;
    st = i80f48ToNumber(m2.lZero) > 0 ? marketState(m2, nowS()) : null;
    const lp = lps[i];
    const poolValue = st && !m2.resolved && st.lEff > 0 ? st.lEff * phi(phiInv(Math.min(0.9999, Math.max(0.0001, st.price)))) : 0;
    rows.push({
      eventId: t.eventId,
      market: t.market.toBase58(),
      marketId: t.marketId,
      yesMint: t.yesMint.toBase58(),
      noMint: t.noMint.toBase58(),
      authority: me.toBase58(),
      program: PM_AMM_PROGRAM.toBase58(),
      name: Buffer.from(m2.name as number[]).toString("utf8").replace(/\0+$/, ""),
      endTs,
      status: m2.resolved ? "resolved" : !st ? "awaiting_liquidity" : st.expired ? "closed" : "live",
      statusText: m2.resolved
        ? "resolved with the If Only event"
        : !st
          ? `created, awaiting liquidity (funded from PREDICT's faucet, about 20 mUSDC a day, toward ${LP_TARGET} mUSDC per twin)`
          : st.expired
            ? "closed (past its end time)"
            : "live: funded and priced on PREDICT's pm-AMM",
      lpTargetUsdc: LP_TARGET,
      price: st ? Number(st.price.toFixed(6)) : null,
      winner: m2.winningSide === 1 ? "yes" : m2.winningSide === 2 ? "no" : null,
      reserves: st ? { yes: usd(st.x), no: usd(st.y) } : null,
      lEff: st ? Math.round(st.lEff) : 0,
      poolValueUsdc: usd(poolValue),
      lpDepositedUsdc: lp ? usd(Number(lp.collateralDeposited.toString())) : 0,
      initialPriceBps: m2.initialPriceBps,
      volumeUsdc: usd(s.volumeRaw),
      trades: s.trades,
      outsideTrades: s.outside,
      lastTradeTs: s.lastTradeTs || null,
      modelFair: mdl ? Number(mdl.pFair.toFixed(6)) : null,
      ifOnlyOdds: mdl?.pAmm ?? null,
      gapPts: st && mdl ? Number(((st.price - mdl.pFair) * 100).toFixed(2)) : null,
      lastArbSig: s.lastSwapSig ?? null,
      lastArbTs: s.lastSwapTs ?? null,
      resolveSig: s.resolveSig ?? null,
      appUrl: pmAmmAppUrl(t.marketId),
      explorerUrl: explorerAccount(t.market.toBase58()),
      updatedAt: nowS(),
    });
  }

  // ---- funding: faucet, then liquidity to the thinnest open twin
  const needs = rows.filter((r) => r.status !== "resolved" && r.status !== "missing" && r.endTs - now > DEPOSIT_STOP_S && r.lpDepositedUsdc < LP_TARGET);
  if (!DRY && (needs.length || usdcRaw < RESERVE * 1e6) && now >= state.faucetNextTs) {
    try {
      const r = await claimFaucet(me);
      if (r.ok) {
        state.faucetClaims += 1;
        state.faucetNextTs = now + FAUCET_EVERY_S;
        usdcRaw += r.amount * 1e6;
        log(`faucet: +${r.amount} mUSDC${r.sol ? `, +${r.sol} SOL` : ""}`);
        await sleep(4000);
      } else {
        state.faucetNextTs = now + Math.max(900, Math.min(r.retryS + 60, 24 * 3600));
        log(`faucet refused: ${r.error}; next try in ${Math.round((state.faucetNextTs - now) / 60)} min`);
      }
    } catch (e) {
      state.faucetNextTs = now + 900;
      log("faucet failed", errMsg(e));
    }
  }
  if (!DRY && needs.length) {
    // the FUND_FIRST twins first (thinnest of them), then the thinnest of the rest
    const rank = (r: any) => (FUND_FIRST.includes(r.eventId) ? 0 : 1);
    const next = needs.sort((a, b) => rank(a) - rank(b) || a.lpDepositedUsdc - b.lpDepositedUsdc)[0];
    const left = LP_TARGET - next.lpDepositedUsdc;
    const amt = Math.floor(Math.min(LP_CHUNK, left, (usdcRaw - RESERVE * 1e6) / 1e6));
    if (amt >= Math.min(LP_MIN, left)) {
      const t = twins.find((x) => x.eventId === next.eventId)!;
      const sig = await tryTx(`deposit ${amt} mUSDC into twin ${t.eventId}`, () => client.send.depositLiquidity(t.market, amt));
      if (sig) next.lpDepositedUsdc += amt;
    }
  }

  const summary = {
    program: PM_AMM_PROGRAM.toBase58(),
    authority: me.toBase58(),
    authoritySol: sol / 1e9,
    authorityUsdc: usd(usdcRaw),
    faucetClaims: state.faucetClaims,
    faucetNextTs: state.faucetNextTs,
    funding: { lpTargetUsdc: LP_TARGET, chunkUsdc: LP_CHUNK, first: FUND_FIRST, faucet: "PREDICT's devnet faucet, about 20 mUSDC a day (shared daily cap), claimed once a day" },
    live: rows.filter((r) => r.status === "live").length,
    awaitingLiquidity: rows.filter((r) => r.status === "awaiting_liquidity").length,
    arbSpentTodayUsdc: usd(state.arbSpentRaw),
    rows,
    updatedAt: nowS(),
  };
  if (!DRY || process.env.PREDICT_WRITE === "1") {
    await commit([
      ...rows.map((r) => ({ col: "iff_predict", id: String(r.eventId), data: { json: JSON.stringify(r), price: r.price, status: r.status, updatedAt: r.updatedAt } })),
      { col: "iff_predict", id: "all", data: { json: JSON.stringify(summary), n: rows.length, updatedAt: summary.updatedAt } },
    ]);
  }
  writeJson(STATE_FILE, state);
  log(
    rows.map((r) => `${r.eventId}:${r.price == null ? r.status : (r.price * 100).toFixed(1) + "%"} lp ${r.lpDepositedUsdc ?? 0}`).join(" "),
    `usdc ${usd(usdcRaw)} sol ${(sol / 1e9).toFixed(4)} (${nowS() - t0}s)`,
  );
  if (ONCE) console.log(JSON.stringify(summary, null, 2));
}

async function main() {
  log(`predict twins ${twins.map((t) => `${t.eventId}=${t.market.toBase58().slice(0, 6)}`).join(" ")}, authority ${me.toBase58()}${DRY ? " (dry)" : ""}`);
  for (;;) {
    try {
      await tick();
    } catch (e) {
      log("tick failed", errMsg(e));
    }
    if (ONCE) return;
    await sleep(TICK_S * 1000);
  }
}

main();
