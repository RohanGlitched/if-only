import { expect } from "chai";
import { Keypair, Transaction, ComputeBudgetProgram } from "@solana/web3.js";
import { Harness, USD, HOUR, prng } from "./helpers/harness";
import * as pm from "../sdk/src/pmamm";

const big = (v: any): bigint => BigInt(v.toString());

describe("pm-AMM", () => {
  let h: Harness;
  let id: bigint;
  let ann: Keypair;

  /** Runs quote_swap in simulation and decodes the SwapQuote return data. */
  async function onchainQuote(eventId: bigint, dir: 0 | 1, amount: bigint) {
    await h.setTime(h.now);
    const tx = new Transaction();
    tx.recentBlockhash = (await h.ctx.banksClient.getLatestBlockhash())![0];
    tx.feePayer = h.admin.publicKey;
    tx.add(ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }));
    tx.add(
      await h.program.methods
        .quoteSwap(dir, new (require("bn.js"))(amount.toString()))
        .accountsPartial({ config: h.sdk.configPda(), event: h.sdk.eventPda(eventId) })
        .instruction(),
    );
    tx.sign(h.admin);
    const sim = await h.ctx.banksClient.simulateTransaction(tx);
    const rd = sim.meta?.returnData;
    if (!rd || rd.data.length === 0) throw new Error(`no return data: ${sim.result} ${sim.meta?.logMessages.join("\n")}`);
    const q: any = h.coder.types.decode("SwapQuote", Buffer.from(rd.data));
    return { out: big(q.amount_out), fee: big(q.fee), p: big(q.p_yes_after), x: big(q.pool_x_after), y: big(q.pool_y_after), l: q.pool_l as number };
  }

  async function tsQuote(eventId: bigint, dir: 0 | 1, amount: bigint) {
    const e = await h.fetchEvent(eventId);
    const cfg = await h.sdk.config(true);
    return pm.quoteSwap(e as any, dir, amount, cfg.swapFeeBps, h.now)!;
  }

  before(async () => {
    h = await Harness.create();
    await h.seedVault();
    id = await h.createEvent({ assets: [0], p0: 620_000, l0: 100_000n * USD, alloc: 200_000n * USD, resolveIn: 24 * HOUR, closeIn: 24 * HOUR });
    ann = await h.trader(1_000_000n * USD);
    await h.openAndSplit(ann, id, 500_000n * USD);
  });

  it("seeds the pool at p0 on the curve", async () => {
    const e = await h.fetchEvent(id);
    const p = pm.price(big(e.poolX), big(e.poolY), e.poolL0);
    expect(p).to.be.closeTo(0.62, 1e-9);
    const u = (Number(big(e.poolY)) - Number(big(e.poolX))) / e.poolL0;
    expect(Number(big(e.poolY)) / e.poolL0).to.be.closeTo(pm.g(u), 1e-9);
    expect(Number(big(e.poolX)) / e.poolL0).to.be.closeTo(pm.h(u), 1e-9);
    // Vault funded the reserves from its world ledgers.
    expect(big(e.vaultBal[0])).to.equal(200_000n * USD - big(e.poolX));
    expect(big(e.vaultBal[1])).to.equal(200_000n * USD - big(e.poolY));
  });

  it("quote_swap matches the TypeScript math (random points)", async () => {
    const r = prng(7);
    for (let i = 0; i < 40; i++) {
      const dir = r.pick([0, 1]) as 0 | 1;
      const amount = BigInt(r.int(1, 80_000)) * USD + BigInt(r.int(0, 999_999));
      const chain = await onchainQuote(id, dir, amount);
      const ts = await tsQuote(id, dir, amount);
      const diff = chain.out > ts.amountOut ? chain.out - ts.amountOut : ts.amountOut - chain.out;
      // Same algorithm, same constants: equal up to floating-point noise (≤ 1e-9 relative).
      expect(Number(diff) <= Math.max(1, Number(ts.amountOut) * 1e-9), `out ${chain.out} vs ${ts.amountOut}`).to.equal(true);
      expect(chain.fee).to.equal(ts.fee);
      expect(Math.abs(Number(chain.p) / 1e6 - ts.pYesAfter)).to.be.lessThan(1e-6);
      expect(chain.l).to.be.closeTo(ts.poolL, 1e-6 * ts.poolL);
    }
  });

  it("buying YES raises P(YES) and keeps the invariant", async () => {
    const e0 = await h.fetchEvent(id);
    const p0 = pm.poolPrice(e0 as any);
    const q = await tsQuote(id, 0, 10_000n * USD);
    const r = h.ok(await h.swap(ann, id, 0, 10_000n * USD, q.amountOut));
    const ev = h.event(r, "Swapped");
    expect(big(ev.amountOut) >= q.amountOut - 1n && big(ev.amountOut) <= q.amountOut + 1n).to.equal(true);
    const e = await h.checkEvent(id, [ann.publicKey]);
    const p1 = pm.poolPrice(e as any);
    expect(p1).to.be.greaterThan(p0);
    const L = e.poolLLast;
    const u = (Number(big(e.poolY)) - Number(big(e.poolX))) / L;
    expect(Number(big(e.poolY)) / L).to.be.closeTo(pm.g(u), 1e-9);
    expect(Number(big(e.poolX)) / L).to.be.closeTo(pm.h(u), 1e-9);
  });

  it("buying NO lowers P(YES)", async () => {
    const p0 = pm.poolPrice((await h.fetchEvent(id)) as any);
    h.ok(await h.swap(ann, id, 1, 20_000n * USD));
    const e = await h.checkEvent(id, [ann.publicKey]);
    expect(pm.poolPrice(e as any)).to.be.lessThan(p0);
  });

  it("time decay keeps the price and releases reserves to the vault", async () => {
    const e0 = await h.fetchEvent(id);
    const p0 = pm.poolPrice(e0 as any);
    await h.advance(6 * HOUR);
    const lT = pm.liquidityAt(e0.poolL0, Number(big(e0.poolT0)), Number(big(e0.resolveTs)), h.now);
    const d = pm.decay(big(e0.poolX), big(e0.poolY), e0.poolLLast, lT);
    expect(pm.price(d.x, d.y, d.l)).to.be.closeTo(p0, 1e-9);
    expect(lT).to.be.closeTo(e0.poolL0 * Math.sqrt(18 / 24), 1e-6 * e0.poolL0);
    const r = h.ok(await h.swap(ann, id, 0, 1n * USD));
    const ev = h.event(r, "Swapped");
    expect(big(ev.releasedYes)).to.equal(d.releasedX);
    expect(big(ev.releasedNo)).to.equal(d.releasedY);
    expect(ev.poolL).to.be.closeTo(lT, 1e-6);
    const e = await h.checkEvent(id, [ann.publicKey]);
    // Vault NO ledger grew by the released NO$ plus its 70% fee share (the swap paid NO$).
    const fee = big(ev.fee);
    const feeVault = fee - (fee * 20n) / 100n - (fee * 10n) / 100n;
    expect(big(e.vaultBal[1]) - big(e0.vaultBal[1])).to.equal(d.releasedY + feeVault);
    expect(big(e.vaultBal[0]) - big(e0.vaultBal[0])).to.equal(d.releasedX);
  });

  it("enforces min_out", async () => {
    const q = await tsQuote(id, 1, 5_000n * USD);
    h.fails(await h.swap(ann, id, 1, 5_000n * USD, q.amountOut + 10n), "MinOutNotMet");
  });

  it("swapping the other world into your world gives about 1/p of margin", async () => {
    const big2 = await h.createEvent({ assets: [0], p0: 620_000, l0: 1_500_000n * USD, alloc: 1_000_000n * USD, resolveIn: 24 * HOUR });
    const ben = await h.trader();
    await h.openAndSplit(ben, big2, 100n * USD);
    h.ok(await h.swap(ben, big2, 0, 100n * USD)); // all NO$ into YES$
    const a = await h.fetchAcct(big2, ben.publicKey);
    expect(big(a!.bal[1])).to.equal(0n);
    const yes = Number(big(a!.bal[0])) / 1e6;
    expect(yes / 100).to.be.closeTo(1 / 0.62, 0.01);
    await h.checkEvent(big2, [ben.publicKey]);
  });

  it("stops swaps at close_ts and rejects overdrawn swaps", async () => {
    h.fails(await h.swap(ann, id, 0, 10_000_000n * USD), "InsufficientBalance");
    const e = await h.fetchEvent(id);
    await h.setTime(Number(big(e.closeTs)));
    h.fails(await h.swap(ann, id, 0, 1n * USD), "TradingClosed");
  });
});
