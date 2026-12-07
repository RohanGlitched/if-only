// Admin guard changes on devnet (set_guards writes every field: unnamed ones keep their current values).
//
//   bash scripts/run.sh scripts/admin-guards.ts minFreeBps=1000 swapFeeRampPct=200 swapFeeMaxBps=90 swapCutoffMin=300
//
// Env: IFONLY_RPC, ADMIN_KEYPAIR.
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { Connection, Keypair, Transaction, sendAndConfirmTransaction } from "@solana/web3.js";
import * as anchor from "@coral-xyz/anchor";
import { IfOnlyClient, guardsFromConfig } from "../sdk/src/client";

const RPC = process.env.IFONLY_RPC ?? "https://api.devnet.solana.com";
const loadKey = (p: string) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(p, "utf8"))));
const admin = loadKey(process.env.ADMIN_KEYPAIR ?? path.join(os.homedir(), ".config/solana/id.json"));
const conn = new Connection(RPC, "confirmed");
const sdk = IfOnlyClient.connect(conn, new anchor.Wallet(admin));

async function main() {
  const g: any = guardsFromConfig(await sdk.config(true));
  for (const kv of process.argv.slice(2)) {
    const [k, v] = kv.split("=");
    if (!(k in g) || k === "resolverAllow") throw new Error(`unknown guard ${k}`);
    console.log(`${k}: ${g[k].toString()} -> ${v}`);
    g[k] = typeof g[k] === "number" ? Number(v) : new anchor.BN(v);
  }
  const tx = new Transaction().add(await sdk.setGuardsIx(admin.publicKey, g));
  const sig = await sendAndConfirmTransaction(conn, tx, [admin], { commitment: "confirmed" });
  console.log("set_guards", sig);
  const after: any = guardsFromConfig(await sdk.config(true));
  console.log(Object.fromEntries(Object.entries(after).map(([k, v]) => [k, (v as any).toString()])));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
