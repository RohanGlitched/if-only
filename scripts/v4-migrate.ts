// After the v4 upgrade: adds the prev_publish_time history extension to the three oracles (grow_oracle), optionally
// sets the v4 flags, and prints the state. Idempotent.
//
//   bash scripts/run.sh scripts/v4-migrate.ts                  # grow the oracles, print flags
//   bash scripts/run.sh scripts/v4-migrate.ts legacyTradeOff=1  # also set flags (liqEmaSecs=, repriceMaxBps=)
//
// Env: IFONLY_RPC, ADMIN_KEYPAIR.
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { Connection, Keypair, Transaction, sendAndConfirmTransaction } from "@solana/web3.js";
import * as anchor from "@coral-xyz/anchor";
import { IfOnlyClient, flagsFromConfig, oracleHistoryRaw, ORACLE_SPACE } from "../sdk/src/client";

const RPC = process.env.IFONLY_RPC ?? "https://api.devnet.solana.com";
const loadKey = (p: string) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(p, "utf8"))));
const admin = loadKey(process.env.ADMIN_KEYPAIR ?? path.join(os.homedir(), ".config/solana/id.json"));
const conn = new Connection(RPC, "confirmed");
const sdk = IfOnlyClient.connect(conn, new anchor.Wallet(admin));

async function main() {
  for (const a of [0, 1, 2]) {
    const pda = sdk.oraclePda(a);
    const info = await conn.getAccountInfo(pda);
    if (!info) continue;
    if (info.data.length < ORACLE_SPACE + 8 + 8 * 128) {
      const sig = await sendAndConfirmTransaction(conn, new Transaction().add(await sdk.growOracleIx(admin.publicKey, a)), [admin], { commitment: "confirmed" });
      console.log(`grow_oracle ${a}: ${sig}`);
    } else {
      console.log(`oracle ${a}: already ${info.data.length} bytes`);
    }
    const after = await conn.getAccountInfo(pda);
    const h = oracleHistoryRaw(Buffer.from(after!.data));
    const known = h.filter((s) => s.prev !== null).length;
    console.log(`  history ${h.length} samples, ${known} with prev_publish_time; last ${JSON.stringify(h[h.length - 1], (_, v) => (typeof v === "bigint" ? v.toString() : v))}`);
  }
  const f: any = flagsFromConfig(await sdk.config(true));
  const args = process.argv.slice(2);
  if (args.length) {
    for (const kv of args) {
      const [k, v] = kv.split("=");
      if (!(k in f)) throw new Error(`unknown flag ${k}`);
      f[k] = k === "legacyTradeOff" ? v === "1" || v === "true" : Number(v);
    }
    const sig = await sendAndConfirmTransaction(conn, new Transaction().add(await sdk.setFlagsIx(admin.publicKey, f)), [admin], { commitment: "confirmed" });
    console.log("set_flags", sig);
  }
  console.log("flags", flagsFromConfig(await sdk.config(true)));
  const v: any = await sdk.vault();
  console.log("vault donated", v.donated?.toString?.() ?? "n/a");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
