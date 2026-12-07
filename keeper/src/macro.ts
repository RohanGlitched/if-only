// Re-lists the macro events (Fed, CPI) with shallow branch skew scales, run once locally with the admin key.
// Reads the old events' question, times and source URL from chain, reclaims most of the old events' vault
// allocation, creates the new events, and records { flagship, delisted } in deployments/devnet.json.
//
//   ADMIN_KEYPAIR=~/.config/solana/id.json DEPLOY_JSON=<path> node dist/macro.js
import * as fs from "fs";
import { conn, sdk, send, log, errMsg, keyPath, loadKey, big, USD } from "./common";
import { decodeText } from "../../sdk/src/client";
import { KIND, REALITY_ID } from "../../sdk/src/pda";

const admin = loadKey(keyPath("ADMIN_KEYPAIR", "~/.config/solana/id.json"));
const DEPLOY = process.env.DEPLOY_JSON ?? "deployments/devnet.json";
const SKEW_USD = Number(process.env.KEEPER_SKEW_USD ?? 500_000);
const OLD: { id: number; key: string; markets: number[] }[] = [
  { id: 2, key: "fomc-dec-2026", markets: [0, 1, 2] },
  { id: 3, key: "cpi-nov-2026", markets: [0, 1] },
];

async function main() {
  const dep = JSON.parse(fs.readFileSync(DEPLOY, "utf8"));
  dep.flagship ??= [];
  dep.delisted = Array.from(new Set([...(dep.delisted ?? []), 2, 3, ...(process.env.EXTRA_DELISTED ?? "").split(",").filter(Boolean).map(Number)])).sort((a, b) => a - b);
  const px = new Map<number, bigint>();
  for (const o of await sdk.allOracles()) px.set(o.account.assetId, big(o.account.price));
  const scale = (a: number) => BigInt(Math.round((SKEW_USD / (Number(px.get(a)!) / 1e6)) * 1e6));

  for (const o of OLD) {
    if (dep.flagship.some((f: any) => f.replaces === o.id)) {
      log(`event ${o.id} already re-listed`);
      continue;
    }
    const e = await sdk.event(o.id);
    // pull most of the old allocation back into the vault (keeps a buffer for open bot positions)
    const vb = [big(e.vaultBal[0]), big(e.vaultBal[1])];
    const reclaim = ((vb[0] < vb[1] ? vb[0] : vb[1]) - 25_000n * USD) / USD * USD;
    if (reclaim > 0n) {
      try {
        await send([await sdk.vaultReclaimIx(admin.publicKey, o.id, reclaim, e)], [admin], { cu: 300_000 });
        log(`reclaimed ${Number(reclaim) / 1e6} USDC from event ${o.id}`);
      } catch (err) {
        log(`reclaim ${o.id} failed`, errMsg(err));
      }
    }
    const alloc = big(e.vaultAlloc);
    const v = await sdk.vault();
    if (big(v.freeUsdc) < alloc) throw new Error(`vault free ${Number(big(v.freeUsdc)) / 1e6} < alloc ${Number(alloc) / 1e6}`);
    const markets = o.markets.map((a) => ({ assetId: a, skewScale: scale(a) }));
    const pYes = 500_000;
    const { ix, eventId } = await sdk.createEventIx(admin.publicKey, {
      question: decodeText(e.question),
      category: e.category,
      sourceUrl: decodeText(e.sourceUrl),
      kind: KIND.MANUAL,
      resolver: e.resolver,
      closeTs: big(e.closeTs),
      resolveTs: big(e.resolveTs),
      markets,
      alloc,
      p0: pYes,
      l0: BigInt(Math.round(e.poolL0)),
    });
    const sig = await send([ix], [admin], { cu: 400_000 });
    const ne = await sdk.event(eventId);
    log(`re-listed event ${o.id} as ${eventId}: ${decodeText(e.question)}`, sig.slice(0, 12));
    dep.flagship.push({
      key: o.key,
      id: Number(eventId),
      replaces: o.id,
      question: decodeText(e.question),
      kind: "manual",
      resolver: e.resolver.toBase58(),
      event: sdk.eventPda(eventId).toBase58(),
      escrow: sdk.escrowPda(eventId).toBase58(),
      markets: o.markets.map((a) => ["SOL", "BTC", "ETH"][a]),
      skewScales: Object.fromEntries(markets.map((m) => [["SOL", "BTC", "ETH"][m.assetId], m.skewScale.toString()])),
      closeTs: Number(big(ne.closeTs)),
      resolveTs: Number(big(ne.resolveTs)),
      closeIso: new Date(Number(big(ne.closeTs)) * 1000).toISOString(),
      resolveIso: new Date(Number(big(ne.resolveTs)) * 1000).toISOString(),
      alloc: alloc.toString(),
      p0: pYes,
      l0: String(Math.round(e.poolL0)),
    });
    fs.writeFileSync(DEPLOY, JSON.stringify(dep, null, 2) + "\n");
  }
  dep.delistedNote = "Events created with deep (bootstrap) skew scales or superseded; the apps hide them. Flagship macro events replace 2 and 3.";
  dep.updatedAt = new Date().toISOString();
  fs.writeFileSync(DEPLOY, JSON.stringify(dep, null, 2) + "\n");
  log(`flagship ${dep.flagship.map((f: any) => f.id).join(",")} delisted ${dep.delisted.join(",")}`);
  void REALITY_ID;
  void conn;
}
main().then(() => process.exit(0), (e) => (log("macro failed", errMsg(e)), process.exit(1)));
