// Devnet smoke test of the deployed (SBPF v3) binary: a fresh trader splits, swaps, trades and merges.
//   bash scripts/run.sh scripts/smoke.ts
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { ComputeBudgetProgram, Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction, TransactionInstruction, sendAndConfirmTransaction } from "@solana/web3.js";
import { TOKEN_2022_PROGRAM_ID, createAssociatedTokenAccountIdempotentInstruction, createMintToInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import * as anchor from "@coral-xyz/anchor";
import { IfOnlyClient } from "../sdk/src/client";
import { poolPrice } from "../sdk/src/pmamm";

const ROOT = path.resolve(__dirname, "..");
const dep = JSON.parse(fs.readFileSync(path.join(ROOT, "deployments", "devnet.json"), "utf8"));
const RPC = process.env.IFONLY_RPC ?? "https://api.devnet.solana.com";
const USD = 1_000_000n;
const loadKey = (p: string) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(p, "utf8"))));
const admin = loadKey(path.join(os.homedir(), ".config/solana/id.json"));
const keeper = loadKey(path.join(ROOT, "keys", "keeper.json"));
const traderPath = path.join(ROOT, "keys", "smoke-trader.json");
if (!fs.existsSync(traderPath)) fs.writeFileSync(traderPath, JSON.stringify([...Keypair.generate().secretKey]));
const trader = loadKey(traderPath);
const conn = new Connection(RPC, "confirmed");
const sdk = IfOnlyClient.connect(conn, new anchor.Wallet(trader));

async function send(ixs: TransactionInstruction[], signers: Keypair[], label: string) {
  const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }), ...ixs);
  const sig = await sendAndConfirmTransaction(conn, tx, signers, { commitment: "confirmed" });
  const meta = (await conn.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 }))?.meta;
  console.log(`  ${label}: ok (${meta?.computeUnitsConsumed} CU) ${sig}`);
}

async function main() {
  const mint = new PublicKey(dep.usdcMint);
  if ((await conn.getBalance(trader.publicKey)) < 0.05 * LAMPORTS_PER_SOL) {
    await send([SystemProgram.transfer({ fromPubkey: admin.publicKey, toPubkey: trader.publicKey, lamports: 0.1 * LAMPORTS_PER_SOL })], [admin], "fund trader");
  }
  const ata = getAssociatedTokenAddressSync(mint, trader.publicKey, true, TOKEN_2022_PROGRAM_ID);
  await send(
    [
      createAssociatedTokenAccountIdempotentInstruction(admin.publicKey, ata, trader.publicKey, mint, TOKEN_2022_PROGRAM_ID),
      createMintToInstruction(mint, ata, keeper.publicKey, 10_000n * USD, [], TOKEN_2022_PROGRAM_ID),
    ],
    [admin, keeper],
    "faucet 10,000 USDC",
  );

  // Reality: deposit, long 1 SOL, close.
  const ixs = [];
  if (!(await sdk.worldAccount(0, trader.publicKey))) ixs.push(await sdk.openAccountIx(trader.publicKey, 0));
  ixs.push(await sdk.splitIx(trader.publicKey, 0, 1_000n * USD, ata));
  await send(ixs, [trader], "Reality deposit 1,000");
  await send([await sdk.tradeIx(trader.publicKey, 0, { world: 0, marketIdx: 0, sizeDelta: 1_000_000, maxSlippageBps: 100 })], [trader], "Reality long 1 SOL");
  await send([await sdk.tradeIx(trader.publicKey, 0, { world: 0, marketIdx: 0, sizeDelta: -1_000_000, maxSlippageBps: 100 })], [trader], "Reality close");

  // The BTC oracle event: split, bet YES on the pool, long SOL if YES, short ETH if NO, merge some back.
  const ev = dep.events.find((e: any) => e.key === "btc-3h");
  const id = ev.id;
  const e = await sdk.event(id);
  const ixs2 = [];
  if (!(await sdk.worldAccount(id, trader.publicKey))) ixs2.push(await sdk.openAccountIx(trader.publicKey, id));
  ixs2.push(await sdk.splitIx(trader.publicKey, id, 2_000n * USD, ata));
  await send(ixs2, [trader], `event ${id} split 2,000`);
  const p0 = poolPrice(e as any);
  await send([await sdk.swapIx(trader.publicKey, id, 0, 200n * USD, 0n, e)], [trader], "swap 200 NO$ → YES$");
  const e2 = await sdk.event(id);
  console.log(`  P(YES) ${p0.toFixed(4)} → ${poolPrice(e2 as any).toFixed(4)}`);
  await send([await sdk.tradeIx(trader.publicKey, id, { world: 0, marketIdx: 0, sizeDelta: 5_000_000, maxSlippageBps: 100 }, e2)], [trader], "long 5 SOL | YES");
  await send([await sdk.tradeIx(trader.publicKey, id, { world: 1, marketIdx: 1, sizeDelta: -200_000, maxSlippageBps: 100 }, e2)], [trader], "short 0.2 ETH | NO");
  await send([await sdk.mergeIx(trader.publicKey, id, 100n * USD, { ownerUsdc: ata, event: e2 })], [trader], "merge 100");
  const a = await sdk.worldAccount(id, trader.publicKey);
  console.log(`  balances YES$ ${Number(a!.bal[0]) / 1e6}  NO$ ${Number(a!.bal[1]) / 1e6}`);
  console.log(`  quote_swap view: ${JSON.stringify(await sdk.quoteSwap(id, 1, 100n * USD).catch((x: any) => String(x)))}`);
  console.log("smoke ok");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
