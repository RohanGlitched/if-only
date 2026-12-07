// Creates the PREDICT pm-AMM twin markets of If Only's flagship events, run once locally (idempotent):
//   same question, end_ts = the If Only event's close_ts, seed price = the model's fair odds, authority = keys/predict.json.
// Market ids are fixed (TWIN_ID_BASE + eventId), so the addresses are known up front. Liquidity is added by the
// predict service (src/predict.ts) as faucet mUSDC arrives; a market with no deposit yet is a shell with no price.
// Records the twins under "predictTwins" in deployments/devnet.json.
//
//   PREDICT_KEYPAIR=keys/predict.json DEPLOY_JSON=<path> [PREDICT_EVENTS=17,18] [FUND_SOL=0.06 KEEPER_KEYPAIR=keys/keeper.json] node dist/predict-setup.js
import * as fs from "fs";
import { ComputeBudgetProgram, SystemProgram } from "@solana/web3.js";
import { conn, send, log, errMsg, keyPath, loadKey, sleep } from "./common";
import { pmAmmClient, twinMarketId, priceBps, marketName, pmAmmAppUrl, PM_AMM_PROGRAM, PM_AMM_USDC } from "./pmamm";

const predict = loadKey(keyPath("PREDICT_KEYPAIR", "keys/predict.json"));
const DEPLOY = process.env.DEPLOY_JSON ?? "deployments/devnet.json";
const SITE = process.env.IFONLY_SITE ?? "https://ifonlymarkets.xyz";
const MIN_KEEPER_SOL = 1.0;

async function fairOdds(eventId: number): Promise<number> {
  const r = await fetch(`${SITE}/api/indexer/model?event=${eventId}`, { signal: AbortSignal.timeout(15_000) });
  const j: any = await r.json();
  const p = Number(j?.model?.outputs?.pFair);
  if (!Number.isFinite(p)) throw new Error(`no model for event ${eventId}`);
  return p;
}

async function main() {
  const dep = JSON.parse(fs.readFileSync(DEPLOY, "utf8"));
  const only = (process.env.PREDICT_EVENTS ?? "").split(",").filter(Boolean).map(Number);
  const flagship: any[] = (dep.flagship ?? []).filter((f: any) => !only.length || only.includes(f.id));
  dep.predictTwins ??= {};
  const client = pmAmmClient(predict);

  const fund = Number(process.env.FUND_SOL ?? 0);
  if (fund > 0) {
    const keeper = loadKey(keyPath("KEEPER_KEYPAIR", "keys/keeper.json"));
    const kb = (await conn.getBalance(keeper.publicKey)) / 1e9;
    if (kb - fund < MIN_KEEPER_SOL) throw new Error(`keeper would drop below ${MIN_KEEPER_SOL} SOL (has ${kb.toFixed(4)})`);
    const sig = await send([SystemProgram.transfer({ fromPubkey: keeper.publicKey, toPubkey: predict.publicKey, lamports: Math.round(fund * 1e9) })], [keeper]);
    log(`funded predict authority with ${fund} SOL from the keeper`, sig.slice(0, 12));
  }

  for (const f of flagship) {
    const id = Number(f.id);
    const marketId = twinMarketId(id);
    const market = client.marketPda(marketId);
    const existing = await conn.getAccountInfo(market);
    const rec = dep.predictTwins[id];
    if (existing) {
      log(`event ${id}: twin ${market.toBase58()} exists`);
      if (!rec) throw new Error(`twin of ${id} exists on-chain but is not recorded`);
      continue;
    }
    const p = await fairOdds(id);
    const bps = priceBps(p);
    const name = marketName(f.question);
    const endTs = Number(f.closeTs);
    const before = await conn.getBalance(predict.publicKey);
    try {
      const ix = await client.ix.initializeMarket({ authority: predict.publicKey, marketId, endTs, name, initialPriceBps: bps });
      const sig = await send([ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }), ix], [predict]);
      await sleep(1500);
      const after = await conn.getBalance(predict.publicKey);
      const cost = (before - after) / 1e9;
      dep.predictTwins[id] = {
        key: f.key,
        question: f.question,
        name,
        market: market.toBase58(),
        marketId,
        yesMint: client.yesMint(market).toBase58(),
        noMint: client.noMint(market).toBase58(),
        vault: client.marketVault(market).toBase58(),
        authority: predict.publicKey.toBase58(),
        program: PM_AMM_PROGRAM.toBase58(),
        collateralMint: PM_AMM_USDC.toBase58(),
        endTs,
        endIso: new Date(endTs * 1000).toISOString(),
        initialPriceBps: bps,
        modelFairAtCreate: p,
        createSig: sig,
        createCostSol: Number(cost.toFixed(6)),
        appUrl: pmAmmAppUrl(marketId),
        createdAt: new Date().toISOString(),
      };
      fs.writeFileSync(DEPLOY, JSON.stringify(dep, null, 2) + "\n");
      log(`event ${id}: twin ${market.toBase58()} at ${(bps / 100).toFixed(2)}%, cost ${cost.toFixed(6)} SOL`, sig.slice(0, 12));
    } catch (e) {
      log(`event ${id}: create failed`, errMsg(e));
      throw e;
    }
  }
  log(`predict authority SOL ${((await conn.getBalance(predict.publicKey)) / 1e9).toFixed(6)}`);
}

main().catch((e) => {
  console.error(errMsg(e));
  process.exit(1);
});
