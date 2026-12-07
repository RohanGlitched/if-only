// Devnet smoke test of the deployed (SBPF v3) binary: a fresh trader splits, swaps, trades and merges,
// then tries the R1 exploits (u64 wrap swap, 2^63 split/merge), which must fail.
//   bash scripts/run.sh scripts/smoke.ts
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { ComputeBudgetProgram, Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction, TransactionInstruction, sendAndConfirmTransaction } from "@solana/web3.js";
import { TOKEN_2022_PROGRAM_ID, createAssociatedTokenAccountIdempotentInstruction, createMintToInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import * as anchor from "@coral-xyz/anchor";
import { IfOnlyClient, decodeText } from "../sdk/src/client";
import { poolPrice, swapCutoff } from "../sdk/src/pmamm";

const ROOT = path.resolve(__dirname, "..");
const dep = JSON.parse(fs.readFileSync(path.join(ROOT, "deployments", "devnet.json"), "utf8"));
const RPC = process.env.IFONLY_RPC ?? "https://api.devnet.solana.com";
const USD = 1_000_000n;
const loadKey = (p: string) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(p, "utf8"))));
const admin = loadKey(path.join(os.homedir(), ".config/solana/id.json"));
/** Test-USDC mint authority. */
const faucet = loadKey(path.join(ROOT, "keys", "faucet.json"));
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
  return sig;
}

/** Simulates; returns the program error line (expected to fail). */
async function mustFail(ixs: TransactionInstruction[], signer: Keypair, label: string, want: string) {
  const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }), ...ixs);
  tx.feePayer = signer.publicKey;
  tx.recentBlockhash = (await conn.getLatestBlockhash()).blockhash;
  tx.sign(signer);
  const sim = await conn.simulateTransaction(tx);
  const logs = sim.value.logs ?? [];
  const line = logs.find((l) => l.includes("Error Code:")) ?? JSON.stringify(sim.value.err);
  const ok = !!sim.value.err && line.includes(want);
  console.log(`  ${label}: ${ok ? "rejected as expected" : "UNEXPECTED"} (${line.replace(/^Program log: /, "").slice(0, 140)})`);
  if (!ok) throw new Error(`${label} did not fail with ${want}`);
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
      createMintToInstruction(mint, ata, faucet.publicKey, 10_000n * USD, [], TOKEN_2022_PROGRAM_ID),
    ],
    [admin, faucet],
    "faucet 10,000 USDC",
  );

  // Reality: deposit, long 1 SOL, close.
  const ixs = [];
  if (!(await sdk.worldAccount(0, trader.publicKey))) ixs.push(await sdk.openAccountIx(trader.publicKey, 0));
  ixs.push(await sdk.splitIx(trader.publicKey, 0, 1_000n * USD, ata));
  await send(ixs, [trader], "Reality deposit 1,000");
  await send([await sdk.tradeIx(trader.publicKey, 0, { world: 0, marketIdx: 0, sizeDelta: 1_000_000, maxSlippageBps: 100 })], [trader], "Reality long 1 SOL");
  await send([await sdk.tradeIx(trader.publicKey, 0, { world: 0, marketIdx: 0, sizeDelta: -1_000_000, maxSlippageBps: 100 })], [trader], "Reality close");

  // An open event with swaps still running (EVENT_ID overrides).
  const now = Math.floor(Date.now() / 1000);
  const all = (await sdk.allEvents()).map((x) => x.account).filter((e) => e.status === 0 && Number(e.id) !== 0);
  const live = all.filter((e) => swapCutoff(e as any) > now + 120).sort((a, b) => Number(a.resolveTs) - Number(b.resolveTs));
  const e = process.env.EVENT_ID ? await sdk.event(Number(process.env.EVENT_ID)) : live[0];
  if (!e) throw new Error("no open event");
  const id = Number(e.id);
  console.log(`  event ${id}: "${decodeText(e.question)}" markets ${e.markets.slice(0, e.nMarkets).map((m: any) => m.assetId).join(",")}`);
  const ixs2 = [];
  if (!(await sdk.worldAccount(id, trader.publicKey))) ixs2.push(await sdk.openAccountIx(trader.publicKey, id));
  ixs2.push(await sdk.splitIx(trader.publicKey, id, 2_000n * USD, ata));
  await send(ixs2, [trader], `event ${id} split 2,000`);
  const p0 = poolPrice(e as any);
  await send([await sdk.swapIx(trader.publicKey, id, 0, 200n * USD, 0n, e)], [trader], "swap 200 NO$ → YES$");
  const e2 = await sdk.event(id);
  console.log(`  P(YES) ${p0.toFixed(4)} → ${poolPrice(e2 as any).toFixed(4)}`);
  // A small long in the YES world on each market: ETH may be reduce-only while its devnet feed is stale.
  for (let m = 0; m < e2.nMarkets; m++) {
    const o = await sdk.oracle(e2.markets[m].assetId);
    const size = BigInt(Math.max(1, Math.round((300 / (Number(o.price) / 1e6)) * 1e6)));
    try {
      await send([await sdk.tradeIx(trader.publicKey, id, { world: 0, marketIdx: m, sizeDelta: size, maxSlippageBps: 300 }, e2)], [trader], `long $300 of asset ${e2.markets[m].assetId} | YES`);
      await send([await sdk.tradeIx(trader.publicKey, id, { world: 0, marketIdx: m, sizeDelta: -size, maxSlippageBps: 300 }, e2)], [trader], `close it`);
    } catch (x: any) {
      const l = (x?.logs ?? x?.transactionLogs ?? []).find((s: string) => s.includes("Error Code:")) ?? String(x).slice(0, 160);
      console.log(`  trade asset ${e2.markets[m].assetId}: failed (${l})`);
    }
  }
  await send([await sdk.mergeIx(trader.publicKey, id, 100n * USD, { ownerUsdc: ata, event: e2 })], [trader], "merge 100");
  const a = await sdk.worldAccount(id, trader.publicKey);
  console.log(`  balances YES$ ${Number(a!.bal[0]) / 1e6}  NO$ ${Number(a!.bal[1]) / 1e6}`);

  // The exploits must fail.
  const wrap = (1n << 64n) - 1_000_000_000_000n;
  await mustFail([await sdk.swapIx(trader.publicKey, id, 0, wrap, 0n, e2)], trader, "swap 2^64 - 1e12 (C1)", "Overflow");
  await mustFail([await sdk.swapIx(trader.publicKey, id, 1, 1n << 63n, 0n, e2)], trader, "swap 2^63 (C1)", "Overflow");
  await mustFail([await sdk.splitIx(trader.publicKey, id, 1n << 63n, ata)], trader, "split 2^63", "Overflow");
  await mustFail([await sdk.mergeIx(trader.publicKey, id, 1n << 63n, { ownerUsdc: ata, event: e2 })], trader, "merge 2^63", "Overflow");
  await mustFail(
    [await sdk.program.methods.quoteSwap(0, new anchor.BN(wrap.toString())).accountsPartial({ config: sdk.configPda(), event: sdk.eventPda(id) }).instruction()],
    trader,
    "quote_swap 2^64 - 1e12",
    "SwapTooLarge",
  );
  console.log("smoke ok");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
