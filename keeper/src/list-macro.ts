// Lists one more macro event beside an existing one (same resolver, category, close and resolve times), seeded at
// the reference odds from Kalshi and Polymarket, and adds it to deployments/devnet.json "flagship" after a given id.
// Run once locally with the admin key:
//
//   ADMIN_KEYPAIR=~/.config/solana/id.json DEPLOY_JSON=<path> LIKE=9 KEY=cpi-nov-2026-flat AFTER=18 \
//   QUESTION="Will US CPI be flat or higher in November?" ALLOC_USDC=50000 L0_USDC=20000 node dist/list-macro.js
//
// The keeper key and the test-USDC mint authority (KEEPER_KEYPAIR, FAUCET_KEYPAIR) top up the vault first if the
// allocation would take free USDC under its floor (10% of book value, or the program's min_free_bps if higher).
import * as fs from "fs";
import { createAssociatedTokenAccountIdempotentInstruction, createMintToInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { sdk, send, log, errMsg, keyPath, loadKey, big, USD } from "./common";
import { decodeText } from "../../sdk/src/client";
import { KIND } from "../../sdk/src/pda";
import { macroSpec, referenceOdds } from "./model/reference";

const admin = loadKey(keyPath("ADMIN_KEYPAIR", "~/.config/solana/id.json"));
const keeper = loadKey(keyPath("KEEPER_KEYPAIR", "keys/keeper.json"));
const faucet = loadKey(keyPath("FAUCET_KEYPAIR", "keys/faucet.json"));
const DEPLOY = process.env.DEPLOY_JSON ?? "deployments/devnet.json";
const LIKE = Number(process.env.LIKE ?? 9);
const KEY = process.env.KEY ?? "";
const AFTER = Number(process.env.AFTER ?? 18);
const QUESTION = process.env.QUESTION ?? "";
const ALLOC = BigInt(process.env.ALLOC_USDC ?? 50_000) * USD;
const L0 = BigInt(process.env.L0_USDC ?? 20_000) * USD;
const SKEW_USD = Number(process.env.KEEPER_SKEW_USD ?? 500_000);
const FLOOR_BPS = BigInt(process.env.KEEPER_VAULT_FREE_FLOOR_BPS ?? 1_000);

async function main() {
  if (!QUESTION || !KEY) throw new Error("QUESTION and KEY are required");
  const dep = JSON.parse(fs.readFileSync(DEPLOY, "utf8"));
  dep.flagship ??= [];
  if (dep.flagship.some((f: any) => f.key === KEY)) {
    log(`${KEY} is already listed`);
    return;
  }
  const like = await sdk.event(LIKE);
  const resolveTs = Number(big(like.resolveTs));
  const spec = macroSpec(QUESTION, resolveTs);
  if (!spec) throw new Error(`the model cannot map "${QUESTION}" to reference markets`);
  const ref = await referenceOdds(spec);
  if (!ref) throw new Error("no reference odds from Kalshi or Polymarket");
  const p0 = Math.round(Math.min(0.99, Math.max(0.01, ref.pYes)) * 1e6);
  log(`reference P(YES) ${ref.pYes.toFixed(4)} from ${ref.venues.map((v) => `${v.venue} ${v.pYes.toFixed(3)}`).join(", ")}`);

  const px = new Map<number, bigint>();
  for (const o of await sdk.allOracles()) px.set(o.account.assetId, big(o.account.price));
  const assets = Array.from({ length: like.nMarkets }, (_, m) => like.markets[m].assetId as number);
  const markets = assets.map((a) => ({ assetId: a, skewScale: BigInt(Math.round((SKEW_USD / (Number(px.get(a)!) / 1e6)) * 1e6)) }));

  // vault free floor
  const cfg = await sdk.config(true);
  const v = await sdk.vault();
  const free = big(v.freeUsdc);
  const book = free + big(v.allocated) + big((v as any).pendingPnl ?? 0);
  const bps = BigInt(Math.max(Number(FLOOR_BPS), Number((cfg as any).minFreeBps ?? 0)));
  const need = ALLOC + (book * bps) / 10_000n;
  if (free < need) {
    const amount = (((need - free) * 10_000n) / (10_000n - bps) / USD + 20_000n) * USD;
    const ata = getAssociatedTokenAddressSync(cfg.usdcMint, keeper.publicKey, true, cfg.tokenProgram);
    await send(
      [
        createAssociatedTokenAccountIdempotentInstruction(keeper.publicKey, ata, keeper.publicKey, cfg.usdcMint, cfg.tokenProgram),
        createMintToInstruction(cfg.usdcMint, ata, faucet.publicKey, amount, [], cfg.tokenProgram),
        await sdk.vaultDepositIx(keeper.publicKey, amount, ata),
      ],
      [keeper, faucet],
      { cu: 300_000 },
    );
    log(`vault top-up ${Number(amount) / 1e6} USDC (free ${Number(free) / 1e6}, floor ${Number(bps) / 100}% of ${Number(book) / 1e6})`);
  }

  const { ix, eventId } = await sdk.createEventIx(admin.publicKey, {
    question: QUESTION,
    category: like.category,
    sourceUrl: decodeText(like.sourceUrl),
    kind: KIND.MANUAL,
    resolver: like.resolver,
    closeTs: big(like.closeTs),
    resolveTs: big(like.resolveTs),
    markets,
    alloc: ALLOC,
    p0,
    l0: L0,
  });
  const sig = await send([ix], [admin], { cu: 400_000 });
  const ne = await sdk.event(eventId);
  log(`listed event ${eventId}: ${QUESTION} p0 ${(p0 / 1e6).toFixed(4)}`, sig.slice(0, 12));
  const entry = {
    key: KEY,
    id: Number(eventId),
    question: QUESTION,
    kind: "manual",
    resolver: like.resolver.toBase58(),
    event: sdk.eventPda(eventId).toBase58(),
    escrow: sdk.escrowPda(eventId).toBase58(),
    markets: assets.map((a) => ["SOL", "BTC", "ETH"][a]),
    skewScales: Object.fromEntries(markets.map((m) => [["SOL", "BTC", "ETH"][m.assetId], m.skewScale.toString()])),
    closeTs: Number(big(ne.closeTs)),
    resolveTs: Number(big(ne.resolveTs)),
    closeIso: new Date(Number(big(ne.closeTs)) * 1000).toISOString(),
    resolveIso: new Date(Number(big(ne.resolveTs)) * 1000).toISOString(),
    alloc: ALLOC.toString(),
    p0,
    l0: L0.toString(),
    referenceAtListing: { pYes: ref.pYes, venues: ref.venues.map((x) => ({ venue: x.venue, pYes: x.pYes, page: x.page })), match: ref.match },
    createSig: sig,
    createdAt: new Date().toISOString(),
  };
  // re-read right before writing: other tools edit this file too
  const cur = JSON.parse(fs.readFileSync(DEPLOY, "utf8"));
  cur.flagship ??= [];
  const at = cur.flagship.findIndex((f: any) => f.id === AFTER);
  cur.flagship.splice(at >= 0 ? at + 1 : cur.flagship.length, 0, entry);
  cur.updatedAt = new Date().toISOString();
  fs.writeFileSync(DEPLOY, JSON.stringify(cur, null, 2) + "\n");
  log(`flagship order ${cur.flagship.map((f: any) => f.id).join(",")}`);
}
main().then(() => process.exit(0), (e) => (log("list-macro failed", errMsg(e)), process.exit(1)));
