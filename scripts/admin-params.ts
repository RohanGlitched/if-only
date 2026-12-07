// Admin parameter changes on devnet. Prints the before/after values it touches.
//
//   bash scripts/run.sh scripts/admin-params.ts maxAllocPublic=0 maxStaleness=600
//
// Values are numbers (u64/i64 as integers) or true/false. Env: IFONLY_RPC, ADMIN_KEYPAIR.
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { Connection, Keypair, Transaction, sendAndConfirmTransaction } from "@solana/web3.js";
import * as anchor from "@coral-xyz/anchor";
import { IfOnlyClient, paramsFromConfig } from "../sdk/src/client";

const RPC = process.env.IFONLY_RPC ?? "https://api.devnet.solana.com";
const loadKey = (p: string) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(p, "utf8"))));
const admin = loadKey(process.env.ADMIN_KEYPAIR ?? path.join(os.homedir(), ".config/solana/id.json"));
const conn = new Connection(RPC, "confirmed");
const sdk = IfOnlyClient.connect(conn, new anchor.Wallet(admin));

async function main() {
  const cfg = await sdk.config(true);
  const p: any = paramsFromConfig(cfg);
  for (const kv of process.argv.slice(2)) {
    const [k, v] = kv.split("=");
    if (!(k in p)) throw new Error(`unknown param ${k}`);
    const old = p[k];
    p[k] = v === "true" ? true : v === "false" ? false : typeof old === "number" ? Number(v) : new anchor.BN(v);
    console.log(`${k}: ${old.toString()} -> ${p[k].toString()}`);
  }
  const tx = new Transaction().add(await sdk.setParamsIx(admin.publicKey, p));
  const sig = await sendAndConfirmTransaction(conn, tx, [admin], { commitment: "confirmed" });
  console.log("set_params", sig);
  const after = await sdk.config(true);
  console.log("maxAllocPublic now", after.maxAllocPublic.toString(), "maxStaleness", after.maxStaleness.toString());
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
