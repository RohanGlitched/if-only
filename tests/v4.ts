// Regression tests for program pass v4 (judging/R3-risk.md, R3-security.md, R3-business.md, R3-foundation.md).
import { expect } from "chai";
import { Keypair, PublicKey } from "@solana/web3.js";
import { Harness, USD, HOUR } from "./helpers/harness";
import { guardsFromConfig, flagsFromConfig, canonicalSample, oracleHistoryRaw, ORACLE_SPACE } from "../sdk/src/client";
import * as perp from "../sdk/src/perp";
import { poolPrice, swapFeeAt } from "../sdk/src/pmamm";

const big = (v: any): bigint => BigInt(v.toString());
const SOL = 1_000_000n;
const SS = 1_000n * SOL; // 100 SOL of skew = a 10% premium; the 15% cap is 150 SOL
const usd = (v: bigint) => (Number(v) / 1e6).toFixed(2);

async function lamports(h: Harness, k: PublicKey): Promise<bigint> {
  const a = await h.ctx.banksClient.getAccount(k);
  return a ? BigInt(a.lamports) : 0n;
}

async function setGuards(h: Harness, o: Partial<ReturnType<typeof guardsFromConfig>>) {
  const g = { ...guardsFromConfig(await h.sdk.config(true)), ...o };
  h.ok(await h.send([await h.sdk.setGuardsIx(h.admin.publicKey, g)], [h.admin]));
}

async function setFlags(h: Harness, o: Partial<ReturnType<typeof flagsFromConfig>>) {
  const f = { ...flagsFromConfig(await h.sdk.config(true)), ...o };
  h.ok(await h.send([await h.sdk.setFlagsIx(h.admin.publicKey, f)], [h.admin]));
}

/** A manual event with one shallow SOL market (the R3 judges' world). */
async function shallowWorld(h: Harness, o: { alloc?: bigint; l0?: bigint; p0?: number } = {}) {
  const { ix, eventId } = await h.sdk.createEventIx(h.admin.publicKey, {
    question: "v4",
    category: 4,
    sourceUrl: "",
    kind: 1,
    condAsset: 1,
    condCmp: 0,
    condThreshold: 1n,
    resolver: h.admin.publicKey,
    closeTs: h.now + 2 * HOUR,
    resolveTs: h.now + 2 * HOUR,
    markets: [{ assetId: 0, skewScale: SS }],
    alloc: o.alloc ?? 300_000n * USD,
    p0: o.p0 ?? 500_000,
    l0: o.l0 ?? 100_000n * USD,
  });
  h.ok(await h.send([ix], [h.admin]));
  return eventId;
}

/** The vault's claim in an event, valued at P(YES) = p: p·(vault + pool)[YES] + (1 − p)·(vault + pool)[NO]. */
function vaultValueAt(e: any, p: number): number {
  const y = Number(big(e.vaultBal[0]) + big(e.poolX));
  const n = Number(big(e.vaultBal[1]) + big(e.poolY));
  return (p * y + (1 - p) * n) / 1e6;
}

// ---------------------------------------------------------------------------------------------------- fix 1

describe("v4 fix 1: the vault re-prices its own pool, and house profits go back to LPs", () => {
  let h: Harness;
  const ids: bigint[] = [];
  before(async () => {
    h = await Harness.create();
    await h.seedVault();
  });

  it("reprice_pool moves the pool to the target inside the vault's books: every world ledger and the escrow are unchanged", async () => {
    const id = await shallowWorld(h);
    ids.push(id);
    const e0 = await h.fetchEvent(id);
    const esc0 = await h.tokenAmount(h.sdk.escrowPda(id));
    // Keeper only, at most 10 points per call by default, within 1%-99%.
    const mallory = h.wallet();
    h.fails(await h.send([await h.sdk.repricePoolIx(mallory.publicKey, id, 5_800)], [mallory]), "NotKeeper");
    h.fails(await h.send([await h.sdk.repricePoolIx(h.keeper.publicKey, id, 6_200)], [h.keeper]), "RepriceTooFar");
    h.fails(await h.send([await h.sdk.repricePoolIx(h.keeper.publicKey, id, 50)], [h.keeper]), "BadProbability");
    const r = h.ok(await h.send([await h.sdk.repricePoolIx(h.keeper.publicKey, id, 5_800)], [h.keeper]));
    const ev = h.event(r, "PoolRepriced");
    const e1 = await h.fetchEvent(id);
    expect(Math.abs(poolPrice(e1 as any) - 0.58)).to.be.below(1e-6);
    expect(Number(big(ev.pAfter))).to.equal(580_000);
    // Per world: reserve + vault ledger unchanged (no time passed, so no decay release either).
    expect(big(e1.poolX) + big(e1.vaultBal[0])).to.equal(big(e0.poolX) + big(e0.vaultBal[0]));
    expect(big(e1.poolY) + big(e1.vaultBal[1])).to.equal(big(e0.poolY) + big(e0.vaultBal[1]));
    expect(big(e1.totalSplit)).to.equal(big(e0.totalSplit));
    expect(await h.tokenAmount(h.sdk.escrowPda(id))).to.equal(esc0);
    await h.checkEvent(id, []);
    // A second step goes further; the config can tighten the step.
    await setFlags(h, { repriceMaxBps: 200 });
    h.fails(await h.send([await h.sdk.repricePoolIx(h.keeper.publicKey, id, 6_100)], [h.keeper]), "RepriceTooFar");
    h.ok(await h.send([await h.sdk.repricePoolIx(h.keeper.publicKey, id, 6_000)], [h.keeper]));
    await setFlags(h, { repriceMaxBps: 0 });
    await h.checkEvent(id, []);
  });

  it("the value an arbitrageur takes by trading the pool to fair stays with the vault when the vault re-prices", async () => {
    // Two identical pools at 50%; the fair odds move to about 58%.
    const a = await shallowWorld(h);
    const b = await shallowWorld(h);
    ids.push(a, b);
    const arb = await h.trader(1_000_000n * USD);
    await h.openAndSplit(arb, a, 100_000n * USD);
    // Pool A: the arbitrageur buys YES until the pool shows the new odds.
    const ea0 = await h.fetchEvent(a);
    h.ok(await h.swap(arb, a, 0, 18_000n * USD));
    const ea1 = await h.fetchEvent(a);
    const fair = poolPrice(ea1 as any);
    expect(fair > 0.52 && fair < 0.75).to.equal(true);
    const lossA = vaultValueAt(ea0, fair) - vaultValueAt(ea1, fair);
    // Pool B: the keeper re-prices it to the same odds; nothing is left to arbitrage.
    const eb0 = await h.fetchEvent(b);
    for (let p = poolPrice(eb0 as any); Math.abs(p - fair) > 1e-4; ) {
      const step = Math.round(Math.min(fair, p + 0.1) * 10_000);
      h.ok(await h.send([await h.sdk.repricePoolIx(h.keeper.publicKey, b, step)], [h.keeper]));
      p = poolPrice((await h.fetchEvent(b)) as any);
      if (step === Math.round(fair * 10_000)) break;
    }
    const eb1 = await h.fetchEvent(b);
    const lossB = vaultValueAt(eb0, fair) - vaultValueAt(eb1, fair);
    console.log(`      vault loss to the arbitrageur: pool A $${lossA.toFixed(2)} (swap fee earned included), pool B (re-priced) $${lossB.toFixed(2)}`);
    expect(lossA).to.be.above(100);
    expect(Math.abs(lossB)).to.be.below(0.01);
    await h.checkEvent(a, [arb.publicKey]);
    await h.checkEvent(b, []);
  });

  it("reprice_pool stops at the swap cut-off, and never on creator-funded or resolved events", async () => {
    const id = await h.createEvent({ kind: 0, assets: [0], condAsset: 1, condThreshold: 60_000n * USD, resolveIn: HOUR, closeIn: HOUR });
    ids.push(id);
    const e = await h.fetchEvent(id);
    await h.setTime(Number(big(e.resolveTs)) - 899); // inside the last quarter
    h.fails(await h.send([await h.sdk.repricePoolIx(h.keeper.publicKey, id, 5_200)], [h.keeper]), "RepriceNotAllowed");
    const creator = await h.trader(30_000n * USD);
    const cf = await h.createEvent({ kind: 1, assets: [0], creator, alloc: 20_000n * USD, l0: 5_000n * USD });
    ids.push(cf);
    h.fails(await h.send([await h.sdk.repricePoolIx(h.keeper.publicKey, cf, 5_200)], [h.keeper]), "RepriceNotAllowed");
  });

  it("vault_donate adds to the LP book without minting shares, so the share price rises", async () => {
    const v0 = await h.sdk.vault();
    const house = await h.trader(10_000n * USD);
    const r = h.ok(await h.send([await h.sdk.vaultDonateIx(house.publicKey, 10_000n * USD)], [house]));
    const d = h.event(r, "VaultDonated");
    const v1 = await h.sdk.vault();
    expect(big(v1.totalShares)).to.equal(big(v0.totalShares));
    expect(big(v1.freeUsdc)).to.equal(big(v0.freeUsdc) + 10_000n * USD);
    expect(big((v1 as any).donated)).to.equal(10_000n * USD);
    expect(big(d.bookValue)).to.equal(big(v1.freeUsdc) + big(v1.allocated) + big(v1.pendingPnl));
    expect(await h.fetchAcct(0n, house.publicKey)).to.equal(null);
    let lpExists = true;
    try {
      lpExists = (await h.sdk.lp(house.publicKey)) !== null;
    } catch {
      lpExists = false;
    }
    expect(lpExists).to.equal(false); // no LP position, no shares
    await h.checkGlobal(ids);
  });

  it("vault_donate needs shares to donate to", async () => {
    const h2 = await Harness.create();
    const d = await h2.trader(100n * USD);
    h2.fails(await h2.send([await h2.sdk.vaultDonateIx(d.publicKey, 10n * USD)], [d]), "VaultNoShares");
  });
});

// ---------------------------------------------------------------------------------------------------- fix 2

type Path = "liquidate" | "close" | "push-liquidate";

/**
 * The R3 judges' hedged-pair paths (judging/sims/risk/r3/bankrun-r3.ts), on the v4 binary. House H holds an
 * optional standing long; B is thin, A fat on the other side, same size; the oracle moves to s1 (in `steps`
 * equal steps, with C trying to liquidate B after each one); B exits by `path`; A closes last. `settle`
 * waits that long after the pair opens, so the time-weighted premium has caught up with the book.
 */
async function pairPath(label: string, o: { house: bigint; q: bigint; bSide: 1n | -1n; bBal: bigint; s1: number; path: Path; push?: bigint; steps?: number; settle?: number }) {
  const h = await Harness.create();
  await h.seedVault();
  const id = await shallowWorld(h);
  h.setPrice(0, 150);
  const tr = (k: Keypair, q: bigint) => h.sdk.tradeIx(k.publicKey, id, { world: 0, marketIdx: 0, sizeDelta: q, maxSlippageBps: 9_000 });
  const bal = async (k: Keypair) => {
    const a = await h.fetchAcct(id, k.publicKey);
    return a ? big(a.bal[0]) : 0n;
  };
  const H = await h.trader(1_000_000n * USD), A = await h.trader(1_000_000n * USD), B = await h.trader(1_000_000n * USD), C = await h.trader(1_000n * USD);
  await h.openAndSplit(H, id, 100_000n * USD);
  await h.openAndSplit(A, id, 100_000n * USD);
  await h.openAndSplit(B, id, o.bBal);
  await h.openAndSplit(C, id, 1n * USD);
  if (o.house) h.ok(await h.send([await tr(H, o.house)], [H]));
  const v0 = big((await h.fetchEvent(id)).vaultBal[0]);
  const a0 = await bal(A), b0 = await bal(B), c0 = await bal(C);
  if (o.bSide === -1n) {
    h.ok(await h.send([await tr(A, o.q)], [A]));
    h.ok(await h.send([await tr(B, -o.q)], [B]));
  } else {
    h.ok(await h.send([await tr(B, o.q)], [B]));
    h.ok(await h.send([await tr(A, -o.q)], [A]));
  }
  if (o.settle) await h.advance(o.settle);
  await h.advance(5);
  let liqEv: any = null;
  const steps = o.steps ?? 1;
  // In steps, the keeper (C) tries to liquidate after each one; A closes right after (the pair stays hedged).
  for (let i = 1; i <= steps && !(steps > 1 && liqEv); i++) {
    h.setPrice(0, 150 + ((o.s1 - 150) * i) / steps);
    if (steps > 1) {
      const r = await h.send([await h.sdk.liquidateIx(C.publicKey, id, B.publicKey, 0)], [C]);
      if (r.ok) liqEv = h.event(r, "Liquidated");
      await h.advance(5);
    }
  }
  if (!liqEv) {
    if (o.path === "close") {
      h.ok(await h.send([await tr(B, -o.bSide * o.q)], [B]));
    } else {
      if (o.path === "push-liquidate" && o.push) h.ok(await h.send([await tr(A, o.push)], [A])); // slot n
      const r = h.ok(await h.send([await h.sdk.liquidateIx(C.publicKey, id, B.publicKey, 0)], [C])); // slot n+1
      liqEv = h.event(r, "Liquidated");
    }
  }
  const aPos = big((await h.fetchAcct(id, A.publicKey))!.pos[0][0].size);
  h.ok(await h.send([await tr(A, -aPos)], [A])); // A closes everything
  const e2 = await h.fetchEvent(id);
  const dA = (await bal(A)) - a0, dB = (await bal(B)) - b0, dC = (await bal(C)) - c0;
  const pair = dA + dB + dC;
  const dV = big(e2.vaultBal[0]) - v0;
  const extra = liqEv ? ` | liq notional ${usd(big(liqEv.notionalClosed))} bad debt ${usd(big(liqEv.badDebt))}` : "";
  console.log(`      ${label}: PAIR ${usd(pair)} (A ${usd(dA)} B ${usd(dB)} C ${usd(dC)}) | world vault ${usd(dV)} | backstop ${usd(perp.backstopSize(e2.markets[0].worlds[0] as any))} SOL${extra}`);
  await h.checkEvent(id, [H.publicKey, A.publicKey, B.publicKey, C.publicKey]);
  return { pair, vault: dV, liq: liqEv };
}

describe("v4 fix 2: liquidation on the time-weighted curve, into the vault backstop (the R3 pair paths)", () => {
  const s1 = { house: 120n * SOL, q: 25n * SOL, bSide: -1n as const, bBal: 380n * USD, s1: 175 };
  const s2 = { house: 0n, q: 50n * SOL, bSide: 1n as const, bBal: 1_135n * USD, s1: 141 };

  it("S1: a liquidation adds nothing to what a 16.7% one-step gap already costs (S1a = S1b), and the control pays fees", async () => {
    const a = await pairPath("S1a B liquidated", { ...s1, path: "liquidate" });
    const b = await pairPath("S1b B closes itself", { ...s1, path: "close" });
    const c = await pairPath("S1c control (-16.7%)", { ...s1, s1: 125, path: "close" });
    // v3: S1a +$536.62 vs S1b +$322.29. In v4 the liquidation fills on the curve, so it is the gap's bad debt only.
    expect(a.pair <= b.pair + 1n * USD).to.equal(true);
    expect(a.vault >= b.vault - 1n * USD).to.equal(true);
    expect(c.pair <= 0n).to.equal(true);
  });

  it("S1 with the move in steps and the premium settled: the keeper liquidates before insolvency and the pair pays", async () => {
    const g = await pairPath("S1g steps of 1%", { ...s1, path: "liquidate", steps: 25, settle: 2 * HOUR });
    expect(g.liq).to.not.equal(null);
    expect(big(g.liq.badDebt)).to.equal(0n);
    expect(g.pair <= 0n).to.equal(true);
  });

  it("S2: a flat book; liquidation and push-liquidate-unwind cost the pair at least as much as closing (v3: +$106, +$1,141)", async () => {
    const a = await pairPath("S2a control", { ...s2, path: "close" });
    const b = await pairPath("S2b B liquidated", { ...s2, path: "liquidate" });
    const c = await pairPath("S2c push -150, liquidate, unwind", { ...s2, path: "push-liquidate", push: -150n * SOL });
    expect(a.pair <= 0n).to.equal(true);
    expect(b.pair <= 0n).to.equal(true);
    expect(c.pair <= 0n).to.equal(true);
  });

  it("S3: a reducing push cannot share a transaction with the liquidation any more", async () => {
    const h = await Harness.create();
    await h.seedVault();
    const id = await shallowWorld(h);
    h.setPrice(0, 150);
    const tr = (k: Keypair, q: bigint) => h.sdk.tradeIx(k.publicKey, id, { world: 0, marketIdx: 0, sizeDelta: q, maxSlippageBps: 9_000 });
    const A = await h.trader(1_000_000n * USD), B = await h.trader(1_000_000n * USD), C = await h.trader(1_000n * USD), D = await h.trader(1_000_000n * USD);
    await h.openAndSplit(A, id, 100_000n * USD);
    await h.openAndSplit(B, id, 1_135n * USD);
    await h.openAndSplit(C, id, 1n * USD);
    await h.openAndSplit(D, id, 100_000n * USD);
    h.ok(await h.send([await tr(B, 50n * SOL)], [B]));
    h.ok(await h.send([await tr(A, -50n * SOL)], [A]));
    h.ok(await h.send([await tr(D, 150n * SOL)], [D]));
    await h.advance(5);
    h.setPrice(0, 141);
    const liq = await h.sdk.liquidateIx(C.publicKey, id, B.publicKey, 0);
    h.fails(await h.send([await tr(A, -100n * SOL), liq], [A, C]), "LiquidationSameSlot");
    h.fails(await h.send([await tr(D, -150n * SOL), liq], [D, C]), "LiquidationSameSlot");
    // In its own slot the liquidation goes through, and leaves the skew where it was.
    const s0 = big((await h.fetchEvent(id)).markets[0].worlds[0].skew);
    h.ok(await h.send([liq], [C]));
    const e = await h.fetchEvent(id);
    expect(big(e.markets[0].worlds[0].skew)).to.equal(s0);
    expect(perp.backstopSize(e.markets[0].worlds[0] as any)).to.equal(50n * SOL);
    await h.checkEvent(id, [A.publicKey, B.publicKey, C.publicKey, D.publicKey]);
  });

  it("a push held for one slot barely moves the time-weighted premium; held for the time constant, it counts", async () => {
    const h = await Harness.create();
    await h.seedVault();
    const id = await shallowWorld(h);
    h.setPrice(0, 150);
    const P = await h.trader(1_000_000n * USD);
    await h.openAndSplit(P, id, 100_000n * USD);
    h.ok(await h.trade(P, id, 0, 0, 100n * SOL, 5_000)); // a 10% premium
    await h.setTime(h.now + 1);
    h.ok(await h.trade(P, id, 0, 0, -SOL, 5_000));
    const e1 = await h.fetchEvent(id);
    const p1 = Number((e1 as any).emaPrem[0][0]) / 1e8;
    expect(p1).to.be.below(0.001); // 1 s of a 600 s EMA
    await h.advance(600);
    h.ok(await h.trade(P, id, 0, 0, -SOL, 5_000));
    const e2 = await h.fetchEvent(id);
    const p2 = Number((e2 as any).emaPrem[0][0]) / 1e8;
    expect(p2 > 0.045 && p2 < 0.055).to.equal(true); // dt/(dt + tau) = 1/2 of the 9.9% held
    // The SDK projects the EMA exactly as the program's next touch does.
    await h.advance(120);
    const want = perp.emaSkewAt(e2 as any, 0, 0, h.now, 600);
    h.ok(await h.trade(P, id, 0, 0, -SOL, 5_000));
    const e3 = await h.fetchEvent(id);
    expect((BigInt((e3 as any).emaPrem[0][0]) * SS) / perp.EMA_SCALE).to.equal(want);
  });

  it("nothing opened now is liquidatable as soon as it opens: margin also counts the time-weighted curve", async () => {
    const h = await Harness.create();
    await h.seedVault();
    const id = await shallowWorld(h);
    h.setPrice(0, 150);
    const P = await h.trader(1_000_000n * USD);
    const U = await h.trader();
    await h.openAndSplit(P, id, 100_000n * USD);
    h.ok(await h.trade(P, id, 0, 0, 100n * SOL, 5_000)); // a 10% premium, held for 90 minutes
    await h.advance(90 * 60);
    h.ok(await h.trade(P, id, 0, 0, -100n * SOL, 5_000)); // and gone: the live curve is flat, the EMA still ~9%
    await h.openAndSplit(U, id, 200n * USD);
    // A 10 SOL short with $200 is ~7.5x on the live curve and at the oracle, but the time-weighted curve still
    // prices the buy-back ~9% higher: it would be liquidatable at once, so it needs more margin.
    h.fails(await h.trade(U, id, 0, 0, -10n * SOL, 5_000), "InsufficientMargin");
    await h.openAndSplit(U, id, 200n * USD);
    h.ok(await h.trade(U, id, 0, 0, -10n * SOL, 5_000));
    await h.advance(1);
    const r = perp.worldRisk((await h.fetchEvent(id)) as any, (await h.fetchAcct(id, U.publicKey)) as any, 0, [h.price6(0)], await h.sdk.config(true), h.now);
    expect(r.liquidatable).to.equal(false);
    h.fails(await h.send([await h.sdk.liquidateIx(P.publicKey, id, U.publicKey, 0)], [P]), "NotLiquidatable");
  });

  it("unwind_backstop: the keeper shrinks the backstop's position toward zero, moving only the skew", async () => {
    const h = await Harness.create();
    await h.seedVault();
    const id = await shallowWorld(h);
    h.setPrice(0, 150);
    const B = await h.trader(), C = await h.trader();
    await h.openAndSplit(B, id, 1_000n * USD);
    await h.openAndSplit(C, id, 1n * USD);
    h.ok(await h.trade(B, id, 0, 0, 40n * SOL, 5_000));
    await h.advance(5);
    h.setPrice(0, 130);
    h.ok(await h.send([await h.sdk.liquidateIx(C.publicKey, id, B.publicKey, 0)], [C]));
    const e0 = await h.fetchEvent(id);
    expect(perp.backstopSize(e0.markets[0].worlds[0] as any)).to.equal(40n * SOL);
    const mallory = h.wallet();
    h.fails(await h.send([await h.sdk.unwindBackstopIx(mallory.publicKey, id, 0, 0, -10n * SOL)], [mallory]), "NotKeeper");
    h.fails(await h.send([await h.sdk.unwindBackstopIx(h.keeper.publicKey, id, 0, 0, 5n * SOL)], [h.keeper]), "BackstopNotReducing");
    h.fails(await h.send([await h.sdk.unwindBackstopIx(h.keeper.publicKey, id, 0, 0, -50n * SOL)], [h.keeper]), "BackstopNotReducing");
    const vault0 = big(e0.vaultBal[0]);
    const r = h.ok(await h.send([await h.sdk.unwindBackstopIx(h.keeper.publicKey, id, 0, 0, -15n * SOL)], [h.keeper]));
    expect(big(h.event(r, "BackstopUnwound").backstopAfter)).to.equal(25n * SOL);
    h.ok(await h.send([await h.sdk.unwindBackstopIx(h.keeper.publicKey, id, 0, 0, -25n * SOL)], [h.keeper]));
    const e1 = await h.fetchEvent(id);
    expect(big(e1.markets[0].worlds[0].skew)).to.equal(0n);
    expect(big(e1.vaultBal[0])).to.equal(vault0);
    await h.checkEvent(id, [B.publicKey, C.publicKey]);
  });
});

// ---------------------------------------------------------------------------------------------------- fix 3

describe("v4 fix 3: margin and liquidation use the condition clamp on legacy condition-asset events", () => {
  it("a NO-world short of the condition asset is not liquidated when the oracle rises above the threshold", async () => {
    const h = await Harness.create();
    await h.seedVault();
    // An oracle event (BTC >= 61,000) trading SOL; then rewrite it to be conditioned on SOL >= 150, as events
    // created before v2 could be.
    const { ix, eventId: id } = await h.sdk.createEventIx(h.admin.publicKey, {
      question: "legacy", category: 0, sourceUrl: "", kind: 0, condAsset: 1, condCmp: 0, condThreshold: 61_000n * USD,
      closeTs: h.now + 2 * HOUR, resolveTs: h.now + 2 * HOUR, markets: [{ assetId: 0, skewScale: 166_666n * USD }],
      alloc: 200_000n * USD, p0: 500_000, l0: 100_000n * USD,
    });
    h.ok(await h.send([ix], [h.admin]));
    const pda = h.sdk.eventPda(id);
    const raw = await h.ctx.banksClient.getAccount(pda);
    const ev: any = h.coder.accounts.decode("Event", Buffer.from(raw!.data));
    ev.cond_asset = 0;
    ev.cond_threshold = new (require("bn.js"))((150n * USD).toString());
    const data = await h.coder.accounts.encode("Event", ev);
    const full = Buffer.alloc(raw!.data.length);
    data.copy(full);
    h.ctx.setAccount(pda, { ...raw!, data: full });
    const t = await h.trader();
    const k = await h.trader();
    await h.openAndSplit(t, id, 160n * USD);
    await h.openAndSplit(k, id, 1n * USD);
    h.setPrice(0, 145);
    h.ok(await h.trade(t, id, 1, 0, -10n * SOL, 5_000)); // NO world (SOL < 150): short 10 SOL at ~$145, ~9x
    await h.advance(5);
    h.setPrice(0, 159); // 6% above the threshold: unrealisable in the NO world
    const e = await h.fetchEvent(id);
    const a = await h.fetchAcct(id, t.publicKey);
    const r = perp.worldRisk(e as any, a as any, 1, [h.price6(0)], await h.sdk.config(true), h.now);
    // At the raw oracle the short would have lost $140 of $160; at the clamp it has lost about $50.
    expect(r.liquidatable).to.equal(false);
    expect(r.equityEma > 100n * USD).to.equal(true);
    h.fails(await h.send([await h.sdk.liquidateIx(k.publicKey, id, t.publicKey, 1)], [k]), "NotLiquidatable");
    await h.checkEvent(id, [t.publicKey, k.publicKey]);
  });
});

// ---------------------------------------------------------------------------------------------------- fix 4

describe("v4 fix 4: immediate resolution from the stored first update after resolve_ts", () => {
  it("resolves at once from a sample whose prev_publish_time < resolve_ts <= publish_time; otherwise the 300 s fallback", async () => {
    const h = await Harness.create();
    await h.seedVault();
    const R = Math.ceil((h.now + HOUR) / 60) * 60; // keeper events resolve on a whole minute
    const id = await h.createEvent({ kind: 0, assets: [0], condAsset: 1, condThreshold: 61_000n * USD, resolveIn: R - h.now, closeIn: R - h.now });
    const sample = async () => h.ok(await h.send([await h.sdk.sampleIx(1)], [h.admin]));
    // The keeper samples every second around resolve_ts.
    await h.setTime(R - 3);
    h.setPrice(1, 62_000, R - 3);
    await sample();
    h.fails(await h.send([await h.sdk.resolveOracleIx(id)], [h.admin]), "TooEarlyToResolve");
    // The first update at or after R (published at R, its predecessor at R - 1): stored even inside the 5 s
    // spacing, because it straddles the minute.
    await h.setTime(R + 1);
    h.setPrice(1, 60_000, R);
    await sample();
    const raw = await h.ctx.banksClient.getAccount(h.sdk.oraclePda(1));
    const c = canonicalSample(Buffer.from(raw!.data), R);
    expect(c && c.ts === R && c.prev === R - 1).to.equal(true);
    // A later sample cannot displace it.
    await h.setTime(R + 6);
    h.setPrice(1, 63_000, R + 6);
    await sample();
    const ev = h.event(h.ok(await h.send([await h.sdk.resolveOracleIx(id)], [h.admin])), "Resolved");
    expect(ev.outcome).to.equal(1);
    expect(Number(big(ev.sampleTs))).to.equal(R);
    expect(ev.path).to.equal(1);

    // Another event whose first update was never sampled: only the fallback, from R + 300.
    const R2 = R + 600;
    const id2 = await h.createEvent({ kind: 0, assets: [0], condAsset: 1, condThreshold: 61_000n * USD, resolveIn: R2 - h.now, closeIn: R2 - h.now });
    await h.setTime(R2 + 10);
    h.setPrice(1, 62_000, R2 + 10); // prev R2 + 9: not the first update after R2
    await sample();
    h.fails(await h.send([await h.sdk.resolveOracleIx(id2)], [h.admin]), "FallbackTooEarly");
    await h.setTime(R2 + 300);
    const ev2 = h.event(h.ok(await h.send([await h.sdk.resolveOracleIx(id2)], [h.admin])), "Resolved");
    expect(ev2.outcome).to.equal(0);
    expect(ev2.path).to.equal(2);
  });

  it("grow_oracle adds the history extension to an Oracle created before v4; old samples are never canonical", async () => {
    const h = await Harness.create();
    const pda = h.sdk.oraclePda(2);
    const raw = await h.ctx.banksClient.getAccount(pda);
    // Shrink it back to the v3 size, as the devnet oracles are.
    const rentOld = (await h.ctx.banksClient.getRent()).minimumBalance(BigInt(ORACLE_SPACE));
    h.ctx.setAccount(pda, { ...raw!, data: Buffer.from(raw!.data).subarray(0, ORACLE_SPACE), lamports: Number(rentOld) });
    const mallory = h.wallet();
    h.fails(await h.send([await h.sdk.growOracleIx(mallory.publicKey, 2)], [mallory]), "NotAdmin");
    h.ok(await h.send([await h.sdk.growOracleIx(h.admin.publicKey, 2)], [h.admin]));
    const grown = await h.ctx.banksClient.getAccount(pda);
    expect(grown!.data.length).to.equal(ORACLE_SPACE + 8 + 8 * 128);
    expect(oracleHistoryRaw(Buffer.from(grown!.data)).every((s) => s.prev === null)).to.equal(true);
    h.fails(await h.send([await h.sdk.growOracleIx(h.admin.publicKey, 2)], [h.admin]), "OracleAlreadyGrown");
    // The cache and samples still work, and new samples record their predecessor.
    await h.advance(10);
    h.ok(await h.send([await h.sdk.sampleIx(2)], [h.admin]));
    const hist = oracleHistoryRaw(Buffer.from((await h.ctx.banksClient.getAccount(pda))!.data));
    expect(hist[hist.length - 1].prev).to.equal(h.now - 1);
    expect(Number(big((await h.sdk.oracle(2)).publishTs))).to.equal(h.now);
  });
});

// ---------------------------------------------------------------------------------------------------- fix 5

describe("v4 fix 5: cash landing without a Reality account, and the keeper's rent sweep", () => {
  let h: Harness;
  const relayer = Keypair.generate();
  before(async () => {
    h = await Harness.create();
    await h.seedVault();
    h.ctx.setAccount(relayer.publicKey, { lamports: 10_000_000_000, data: Buffer.alloc(0), owner: PublicKey.default, executable: false });
  });

  it("an account with no positions lands straight to the owner's USDC, any size, and no Reality rent is spent", async () => {
    const id = await h.createEvent({ assets: [0] });
    const o1 = Keypair.generate(), o2 = Keypair.generate(), dust = Keypair.generate(), trader = Keypair.generate();
    for (const [o, amt] of [[o1, 100n * USD], [o2, 50n * USD], [dust, USD / 2n], [trader, 1_000n * USD]] as const) {
      await h.mintTo(o.publicKey, 2_000n * USD);
      h.ok(await h.send([await h.sdk.openAccountV2Ix(o.publicKey, relayer.publicKey, id), await h.sdk.splitIx(o.publicKey, id, amt)], [relayer, o]));
    }
    h.setPrice(0, 150);
    h.ok(await h.send([await h.sdk.tradeV2Ix(trader.publicKey, id, { world: 0, marketIdx: 0, sizeDelta: SOL, worstPrice: 200n * USD })], [relayer, trader]));
    await h.advance(2 * HOUR);
    h.ok(await h.send([await h.sdk.resolveManualIx(h.admin.publicKey, id, 0)], [h.admin]));
    // The owner lands with its own ATA as the destination.
    const u0 = await h.usdc(o1.publicKey);
    const r = h.ok(await h.send([await h.sdk.landV2Ix(o1.publicKey, relayer.publicKey, id, o1.publicKey, undefined, undefined, { cashTo: h.ata(o1.publicKey) })], [relayer, o1]));
    const fee = (100n * USD * 2n) / 10_000n;
    expect(big(h.event(r, "Landed").paidToOwner)).to.equal(100n * USD - fee);
    expect((await h.usdc(o1.publicKey)) - u0).to.equal(100n * USD - fee);
    expect(await h.fetchAcct(0n, o1.publicKey)).to.equal(null);
    // After the owner window the keeper does the same for others, paying the fee only; dust is paid too.
    await h.advance(601);
    h.fails(await h.send([await h.sdk.landIx(h.keeper.publicKey, id, o2.publicKey, undefined, undefined, { cashTo: h.ata(o1.publicKey) })], [h.keeper]), "OwnerUsdcMismatch");
    const k0 = await lamports(h, h.keeper.publicKey);
    for (const o of [o2, dust]) {
      const target = await h.sdk.cashLandTarget(id, o.publicKey);
      expect(target!.toBase58()).to.equal(h.ata(o.publicKey).toBase58());
      h.ok(await h.send([await h.sdk.landIx(h.keeper.publicKey, id, o.publicKey, undefined, undefined, { cashTo: target })], [h.keeper]));
      expect(await h.fetchAcct(0n, o.publicKey)).to.equal(null);
    }
    expect(k0 - (await lamports(h, h.keeper.publicKey))).to.equal(10_000n); // two fees, no rent
    expect(await h.usdc(dust.publicKey)).to.equal(2_000n * USD - (USD / 2n * 2n) / 10_000n); // the dust came back, less the 2 bp fee
    // Positions still go to Reality.
    expect(await h.sdk.cashLandTarget(id, trader.publicKey)).to.equal(undefined);
    h.ok(await h.send([await h.sdk.landIx(h.keeper.publicKey, id, trader.publicKey)], [h.keeper]));
    expect(big((await h.fetchAcct(0n, trader.publicKey))!.pos[0][0].size)).to.equal(SOL);
    await h.checkEvent(id, [o1.publicKey, o2.publicKey, dust.publicKey, trader.publicKey]);
    h.ok(await h.send([await h.sdk.landVaultIx(id)], [h.admin]));
    await h.checkGlobal([id]);
  });

  it("sweep_rent: the keeper returns relayer-paid rent of landed, resolved-event and long-idle accounts to the relayer", async () => {
    const id = await h.createEvent({ assets: [0] });
    const idle = Keypair.generate(), active = Keypair.generate(), mine = h.wallet();
    h.ok(await h.send([await h.sdk.openAccountV2Ix(idle.publicKey, relayer.publicKey, id)], [relayer, idle]));
    await h.mintTo(active.publicKey, 100n * USD);
    h.ok(await h.send([await h.sdk.openAccountV2Ix(active.publicKey, relayer.publicKey, id), await h.sdk.splitIx(active.publicKey, id, 10n * USD)], [relayer, active]));
    h.ok(await h.send([await h.sdk.mergeIx(active.publicKey, id, 10n * USD)], [relayer, active])); // empty but used
    h.ok(await h.send([await h.sdk.openAccountIx(mine.publicKey, id)], [mine]));
    const sweep = async (owner: PublicKey, cranker = h.keeper) => h.send([await h.sdk.sweepRentIx(cranker.publicKey, id, owner)], [cranker]);
    // Too early for the idle one; never for an account in use in an open event; never for self-paid rent.
    h.fails(await sweep(idle.publicKey), "SweepNotAllowed");
    h.fails(await sweep(active.publicKey), "SweepNotAllowed");
    h.fails(await h.send([await h.sdk.sweepRentIx(h.keeper.publicKey, id, mine.publicKey, mine.publicKey)], [h.keeper]), "NotRentPayer");
    const stranger = h.wallet();
    h.fails(await sweep(idle.publicKey, stranger), "NotRentPayer");
    // An hour later the idle account goes; the rent lands with the relayer, not the keeper.
    await h.advance(HOUR);
    const r0 = await lamports(h, relayer.publicKey);
    const rent = await lamports(h, h.sdk.accountPda(id, idle.publicKey));
    h.ok(await sweep(idle.publicKey));
    expect((await lamports(h, relayer.publicKey)) - r0).to.equal(rent);
    // After resolution the used-but-empty account can go too.
    await h.advance(2 * HOUR);
    h.ok(await h.send([await h.sdk.resolveManualIx(h.admin.publicKey, id, 1)], [h.admin]));
    h.ok(await sweep(active.publicKey));
    expect(await h.fetchAcct(id, active.publicKey)).to.equal(null);
    // The relayer can still sweep its own accounts itself (as reclaim_rent).
    const other = Keypair.generate();
    const id2 = await h.createEvent({ assets: [0] });
    h.ok(await h.send([await h.sdk.openAccountV2Ix(other.publicKey, relayer.publicKey, id2)], [relayer, other]));
    h.ok(await h.send([await h.sdk.sweepRentIx(relayer.publicKey, id2, other.publicKey)], [relayer]));
  });
});

// ---------------------------------------------------------------------------------------------------- fixes 6, 7

describe("v4 fixes 6 and 7: a higher late swap-fee cap, and switching legacy trade off", () => {
  it("set_guards takes a 300 bps late swap-fee cap and the swap charges it as the SDK computes", async () => {
    const h = await Harness.create();
    await h.seedVault();
    await setGuards(h, { swapFeeRampPct: 900, swapFeeMaxBps: 300 });
    const cfg = await h.sdk.config(true);
    expect(cfg.swapFeeMaxBps).to.equal(300);
    const id = await h.createEvent({ kind: 1, assets: [0] });
    const e = await h.fetchEvent(id);
    const t = await h.trader();
    await h.openAndSplit(t, id, 10_000n * USD);
    await h.setTime(Number(big(e.poolT0)) + Math.floor((2 * HOUR * 9) / 10));
    const want = swapFeeAt(cfg as any, e as any, h.now);
    expect(want > 250 && want <= 300).to.equal(true);
    const r = h.ok(await h.swap(t, id, 0, 100n * USD));
    expect(big(h.event(r, "Swapped").fee)).to.equal((100n * USD * BigInt(want)) / 10_000n);
  });

  it("legacy trade can be switched off; trade_v2 keeps working", async () => {
    const h = await Harness.create();
    await h.seedVault();
    const id = await h.createEvent({ assets: [0] });
    const t = await h.trader();
    await h.openAndSplit(t, id, 10_000n * USD);
    h.setPrice(0, 150);
    h.ok(await h.trade(t, id, 0, 0, SOL));
    const mallory = h.wallet();
    h.fails(await h.send([await h.sdk.setFlagsIx(mallory.publicKey, { legacyTradeOff: true })], [mallory]), "NotAdmin");
    await setFlags(h, { legacyTradeOff: true });
    h.fails(await h.trade(t, id, 0, 0, SOL), "LegacyTradeDisabled");
    h.fails(await h.trade(t, id, 0, 0, -SOL), "LegacyTradeDisabled");
    h.ok(await h.send([await h.sdk.tradeV2Ix(t.publicKey, id, { world: 0, marketIdx: 0, sizeDelta: -SOL, worstPrice: 0n })], [t]));
    h.fails(await h.send([await h.sdk.setFlagsIx(h.admin.publicKey, { legacyTradeOff: true, liqEmaSecs: 30 })], [h.admin]), "BadParams");
    await setFlags(h, { legacyTradeOff: false });
    h.ok(await h.trade(t, id, 0, 0, SOL));
  });
});
