// Lists the week-long cross-asset flagship oracle events, run once locally with the admin key:
//   "Will BTC be at or above $K at 00:00 UTC on Monday Dec 14?" (SOL and ETH branches)
//   "Will ETH be at or above $K at 00:00 UTC on Monday Dec 14?" (SOL and BTC branches)
// Thresholds are the rounded oracle price (within the keeper's 0.5% guard), the pool is seeded at the model's
// fair odds (src/model), and the branch skew scales are shallow enough for the model premia to be reachable.
// Records them first under "flagship" in deployments/devnet.json.
//
//   ADMIN_KEYPAIR=~/.config/solana/id.json DEPLOY_JSON=<path> [FLAGSHIP_RESOLVE=2026-12-14T00:00:00Z] node dist/flagship.js
import * as fs from "fs";
import { createAssociatedTokenAccountIdempotentInstruction, createMintToInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { conn, sdk, send, log, errMsg, keyPath, loadKey, big, USD } from "./common";
import { decodeText } from "../../sdk/src/client";
import { KIND, CATEGORY, CMP } from "../../sdk/src/pda";
import { digital, YEAR_S } from "./model/math";
import { volFor } from "./model/marketData";

const admin = loadKey(keyPath("ADMIN_KEYPAIR", "~/.config/solana/id.json"));
/** Test-USDC mint authority, to top up the vault's free USDC when an allocation does not fit. */
const faucet = loadKey(keyPath("FAUCET_KEYPAIR", "keys/faucet.json"));
const DEPLOY = process.env.DEPLOY_JSON ?? "deployments/devnet.json";
const RESOLVE = Math.floor(Date.parse(process.env.FLAGSHIP_RESOLVE ?? "2026-12-14T00:00:00Z") / 1000);
/** $ of one-sided skew notional for a 100% premium: 150k means a $1.5k position moves its world by 1%. */
const SKEW_USD = Number(process.env.FLAGSHIP_SKEW_USD ?? 150_000);
const ALLOC = BigInt(process.env.FLAGSHIP_ALLOC_USDC ?? 50_000) * USD;
const L0 = BigInt(process.env.FLAGSHIP_L0_USDC ?? 25_000) * USD;
const SYM = ["SOL", "BTC", "ETH"];
const SPECS = [
  { key: "btc-dec14", cond: 1, markets: [0, 2] },
  { key: "eth-dec14", cond: 2, markets: [0, 1] },
];
const STEP = [100_000n, 10_000_000n, 1_000_000n]; // SOL $0.10, BTC $10, ETH $1
const fmt = (v: bigint) => {
  const n = Number(v) / 1e6;
  return n >= 1000 ? `$${n.toLocaleString("en-US", { maximumFractionDigits: 0 })}` : `$${n.toFixed(2)}`;
};

async function main() {
  const dep = JSON.parse(fs.readFileSync(DEPLOY, "utf8"));
  dep.flagship ??= [];
  const px = new Map<number, bigint>();
  for (const o of await sdk.allOracles()) px.set(o.account.assetId, big(o.account.price));
  const now = Math.floor(Date.now() / 1000);
  const vw = await volFor(RESOLVE - now);
  const day = new Date(RESOLVE * 1000).toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric", timeZone: "UTC" }).replace(",", "");
  const added: any[] = [];
  const onChain = (await sdk.allEvents()).map((x) => x.account);
  const record = (s: (typeof SPECS)[number], id: bigint, question: string, thr: bigint, p0: number, scales: Record<string, string>) =>
    added.push({
      key: s.key,
      id: Number(id),
      question,
      kind: "oracle",
      resolver: null,
      condition: { asset: SYM[s.cond], cmp: ">=", threshold: thr.toString() },
      event: sdk.eventPda(id).toBase58(),
      escrow: sdk.escrowPda(id).toBase58(),
      markets: s.markets.map((a) => SYM[a]),
      skewScales: scales,
      closeTs: RESOLVE - 600,
      resolveTs: RESOLVE,
      closeIso: new Date((RESOLVE - 600) * 1000).toISOString(),
      resolveIso: new Date(RESOLVE * 1000).toISOString(),
      alloc: ALLOC.toString(),
      p0,
      l0: L0.toString(),
      note: "Week-long cross-asset oracle event; pool seeded at the model's fair odds.",
    });
  for (const s of SPECS) {
    if (dep.flagship.some((f: any) => f.key === s.key && f.resolveTs === RESOLVE)) {
      log(`${s.key} already recorded`);
      continue;
    }
    const existing = onChain.find((e) => e.kind === KIND.ORACLE && e.condAsset === s.cond && Number(big(e.resolveTs)) === RESOLVE);
    if (existing) {
      const scales = Object.fromEntries(Array.from({ length: existing.nMarkets }, (_, m) => [SYM[existing.markets[m].assetId], existing.markets[m].skewScale.toString()]));
      record(s, big(existing.id), decodeText(existing.question), big(existing.condThreshold), Number(existing.p0 ?? 0), scales);
      log(`${s.key} already on chain as event ${existing.id}, recorded`);
      continue;
    }
    const spot = px.get(s.cond)!;
    const thr = ((spot + STEP[s.cond] / 2n) / STEP[s.cond]) * STEP[s.cond];
    const tau = (RESOLVE - now) / YEAR_S;
    const fair = digital(Number(spot) / 1e6, Number(thr) / 1e6, vw.vol[s.cond], tau, 0).p;
    const p0 = Math.round(Math.min(0.98, Math.max(0.02, fair)) * 1e6);
    const question = `Will ${SYM[s.cond]} be at or above ${fmt(thr)} at 00:00 UTC on ${day}?`;
    const markets = s.markets.map((a) => ({ assetId: a, skewScale: BigInt(Math.round((SKEW_USD / (Number(px.get(a)!) / 1e6)) * 1e6)) }));
    try {
      const v = await sdk.vault();
      if (big(v.freeUsdc) < ALLOC) {
        // mint test USDC to the admin and deposit it as vault liquidity, as the keeper does for rolling events
        const c = await sdk.config(true);
        const amount = ALLOC - big(v.freeUsdc) + 20_000n * USD;
        const ata = getAssociatedTokenAddressSync(c.usdcMint, admin.publicKey, true, c.tokenProgram);
        await send(
          [
            createAssociatedTokenAccountIdempotentInstruction(admin.publicKey, ata, admin.publicKey, c.usdcMint, c.tokenProgram),
            createMintToInstruction(c.usdcMint, ata, faucet.publicKey, amount, [], c.tokenProgram),
            await sdk.vaultDepositIx(admin.publicKey, amount, ata),
          ],
          [admin, faucet],
          { cu: 300_000 },
        );
        log(`vault top-up ${Number(amount) / 1e6} test USDC`);
      }
      const { ix, eventId } = await sdk.createEventIx(admin.publicKey, {
        question,
        category: CATEGORY.CRYPTO,
        sourceUrl: `https://pyth.network/price-feeds/crypto-${SYM[s.cond].toLowerCase()}-usd`,
        kind: KIND.ORACLE,
        condAsset: s.cond,
        condCmp: CMP.GTE,
        condThreshold: thr,
        closeTs: RESOLVE - 600,
        resolveTs: RESOLVE,
        markets,
        alloc: ALLOC,
        p0,
        l0: L0,
      });
      const sig = await send([ix], [admin], { cu: 400_000 });
      log(`listed ${s.key} as event ${eventId}: ${question} p0 ${(p0 / 1e6).toFixed(4)} (σ ${vw.vol[s.cond].toFixed(3)} ${vw.interval})`, sig.slice(0, 12));
      record(s, eventId, question, thr, p0, Object.fromEntries(markets.map((m) => [SYM[m.assetId], m.skewScale.toString()])));
    } catch (err) {
      log(`list ${s.key} failed`, errMsg(err));
    }
  }
  dep.flagship = [...added, ...dep.flagship];
  dep.updatedAt = new Date().toISOString();
  fs.writeFileSync(DEPLOY, JSON.stringify(dep, null, 2) + "\n");
  log(`flagship order ${dep.flagship.map((f: any) => f.id).join(",")}`);
  void conn;
}
main().then(() => process.exit(0), (e) => (log("flagship failed", errMsg(e)), process.exit(1)));
