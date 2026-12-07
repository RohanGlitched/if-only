// Devnet smoke test of the deployed (SBPF v3) binary: a fresh trader splits, swaps, trades and merges,
// then tries the R1 exploits (u64 wrap swap, 2^63 split/merge), which must fail.
// v3: a wallet with no SOL opens accounts with the admin as rent payer, trades with trade_v2 (worst price) and
// closes an account, with the rent refunded to the payer.
//   bash scripts/run.sh scripts/smoke.ts
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { ComputeBudgetProgram, Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction, TransactionInstruction, sendAndConfirmTransaction } from "@solana/web3.js";
import { TOKEN_2022_PROGRAM_ID, createAssociatedTokenAccountIdempotentInstruction, createMintToInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import * as anchor from "@coral-xyz/anchor";
import { IfOnlyClient, decodeText, oracleHistoryRaw, flagsFromConfig } from "../sdk/src/client";
import { quoteFill, worstPrice } from "../sdk/src/perp";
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
  const minLead = Number((await sdk.config(true) as any).swapCutoffMin ?? 0);
  const live = all.filter((e) => swapCutoff(e as any, minLead) > now + 120).sort((a, b) => Number(a.resolveTs) - Number(b.resolveTs));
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

  // v3: sponsored rent and trade_v2 from a wallet that never holds SOL (the admin stands in for the relayer).
  const fresh = Keypair.generate();
  const fAta = getAssociatedTokenAddressSync(mint, fresh.publicKey, true, TOKEN_2022_PROGRAM_ID);
  await send(
    [
      createAssociatedTokenAccountIdempotentInstruction(admin.publicKey, fAta, fresh.publicKey, mint, TOKEN_2022_PROGRAM_ID),
      createMintToInstruction(mint, fAta, faucet.publicKey, 500n * USD, [], TOKEN_2022_PROGRAM_ID),
    ],
    [admin, faucet],
    "mint 500 to a 0-SOL wallet",
  );
  await send([await sdk.openAccountV2Ix(fresh.publicKey, admin.publicKey, id), await sdk.splitIx(fresh.publicKey, id, 300n * USD, fAta)], [admin, fresh], `v3 open_account_v2 (payer = admin) + split 300 on event ${id}`);
  const wa = await sdk.worldAccount(id, fresh.publicKey);
  console.log(`  rent payer ${(wa as any).rentPayer.toBase58()} (admin ${admin.publicKey.toBase58()})`);
  const cfg = await sdk.config(true);
  const e3 = await sdk.event(id);
  const oracle = await sdk.program.account.oracle.fetch(sdk.oraclePda(e3.markets[0].assetId));
  const S = BigInt(oracle.price.toString());
  const size = (100n * USD * 1_000_000n) / S;
  const q = quoteFill(e3 as any, 0, 0, size, S, cfg as any);
  await send([await sdk.tradeV2Ix(fresh.publicKey, id, { world: 0, marketIdx: 0, sizeDelta: size, worstPrice: worstPrice(q.fill, size, 100) }, e3)], [admin, fresh], "v3 trade_v2 long $100 (worst +1%)");
  // A worst price below the quote must be rejected.
  await mustFail([await sdk.tradeV2Ix(fresh.publicKey, id, { world: 0, marketIdx: 0, sizeDelta: size, worstPrice: (q.fill * 99n) / 100n }, e3)], admin, "trade_v2 with a worst price under the fill", "WorstPriceExceeded");
  const qc = quoteFill((await sdk.event(id)) as any, 0, 0, -size, S, cfg as any);
  await send([await sdk.tradeV2Ix(fresh.publicKey, id, { world: 0, marketIdx: 0, sizeDelta: -size, worstPrice: worstPrice(qc.fill, -size, 100) }, e3)], [admin, fresh], "v3 trade_v2 close");
  // An empty account (no split) closes, and only the payer gets its rent.
  const idle = Keypair.generate();
  await send([await sdk.openAccountV2Ix(idle.publicKey, admin.publicKey, id)], [admin, idle], "v3 open_account_v2 (idle)");
  await mustFail([await sdk.closeAccountIx(idle.publicKey, id, idle.publicKey)], admin, "close_account refunding the owner", "RentPayerMismatch");
  const b0 = await conn.getBalance(admin.publicKey);
  await send([await sdk.closeAccountIx(idle.publicKey, id)], [admin, idle], "v3 close_account (rent to the payer)");
  console.log(`  admin +${(await conn.getBalance(admin.publicKey)) - b0} lamports; 0-SOL wallets hold ${await conn.getBalance(fresh.publicKey)} / ${await conn.getBalance(idle.publicKey)}`);

  // v4: flags, the oracle history extension, the premium EMA, a donation to the LP book, and the keeper-only
  // re-pricing (simulated with the keeper key, to the pool's current odds, so the live pool does not move).
  console.log(`  v4 flags ${JSON.stringify(flagsFromConfig(await sdk.config(true)))}`);
  await send([await sdk.sampleIx(e3.markets[0].assetId)], [trader], "sample (records prev_publish_time)");
  const raw = await conn.getAccountInfo(sdk.oraclePda(e3.markets[0].assetId));
  const hist = oracleHistoryRaw(Buffer.from(raw!.data));
  const last = hist[hist.length - 1];
  console.log(`  oracle ${e3.markets[0].assetId}: ${raw!.data.length} bytes, last sample ts ${last.ts} prev ${last.prev}`);
  const e4: any = await sdk.event(id);
  console.log(`  event ${id} EMA ts ${e4.emaTs} premium[YES][0] ${(Number(e4.emaPrem[0][0]) / 1e6).toFixed(4)}% skew ${e4.markets[0].worlds[0].skew.toString()}`);
  const v0: any = await sdk.vault();
  await send([await sdk.vaultDonateIx(trader.publicKey, 1n * USD, ata)], [trader], "v4 vault_donate 1 USDC (no shares)");
  const v1: any = await sdk.vault();
  console.log(`  vault shares ${v0.totalShares.toString()} -> ${v1.totalShares.toString()}, free +${(Number(v1.freeUsdc) - Number(v0.freeUsdc)) / 1e6}, donated ${Number(v1.donated) / 1e6}`);
  const keeperKey = loadKey(path.join(ROOT, "keys", "keeper.json"));
  const pNow = Math.round(poolPrice(e4) * 10_000);
  if (swapCutoff(e4, minLead) > Math.floor(Date.now() / 1000) + 30) {
    const tx = new Transaction().add(await sdk.repricePoolIx(keeperKey.publicKey, id, pNow));
    tx.feePayer = keeperKey.publicKey;
    tx.recentBlockhash = (await conn.getLatestBlockhash()).blockhash;
    tx.sign(keeperKey);
    const sim = await conn.simulateTransaction(tx);
    const ok = !sim.value.err;
    console.log(`  v4 reprice_pool to ${pNow} bps (simulated as the keeper): ${ok ? "ok" : JSON.stringify(sim.value.err)} ${(sim.value.logs ?? []).find((l) => l.includes("consumed")) ?? ""}`);
    if (!ok) throw new Error("reprice simulation failed");
  }
  await mustFail([await sdk.repricePoolIx(trader.publicKey, id, pNow)], trader, "reprice_pool by a non-keeper", "NotKeeper");
  await mustFail([await sdk.unwindBackstopIx(trader.publicKey, id, 0, 0, 1)], trader, "unwind_backstop by a non-keeper", "NotKeeper");
  console.log("smoke ok");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
