// Regression tests for program pass v3 (judging/R2-risk.md, R2-security.md, R2-business.md).
import { expect } from "chai";
import { Keypair, PublicKey } from "@solana/web3.js";
import { Harness, USD, HOUR } from "./helpers/harness";
import { guardsFromConfig } from "../sdk/src/client";
import * as perp from "../sdk/src/perp";
import { swapFeeAt, swapCutoff } from "../sdk/src/pmamm";

const big = (v: any): bigint => BigInt(v.toString());
const SOL = 1_000_000n;

async function lamports(h: Harness, k: PublicKey): Promise<bigint> {
  const a = await h.ctx.banksClient.getAccount(k);
  return a ? BigInt(a.lamports) : 0n;
}

async function setGuards(h: Harness, o: Partial<ReturnType<typeof guardsFromConfig>>) {
  const g = { ...guardsFromConfig(await h.sdk.config(true)), ...o };
  h.ok(await h.send([await h.sdk.setGuardsIx(h.admin.publicKey, g)], [h.admin]));
}

describe("v3 fix 1: sponsored rent, refunded to the payer only", () => {
  let h: Harness;
  let id: bigint;
  const relayer = Keypair.generate();

  before(async () => {
    h = await Harness.create();
    await h.seedVault();
    id = await h.createEvent({ assets: [0] });
    h.ctx.setAccount(relayer.publicKey, { lamports: 10_000_000_000, data: Buffer.alloc(0), owner: PublicKey.default, executable: false });
  });

  it("a wallet with no SOL opens an account, splits, trades and closes; the rent goes back to the relayer", async () => {
    const owner = Keypair.generate(); // never holds SOL
    await h.mintTo(owner.publicKey, 1_000n * USD);
    expect(await lamports(h, owner.publicKey)).to.equal(0n);
    const r0 = await lamports(h, relayer.publicKey);
    const r = h.ok(
      await h.send([await h.sdk.openAccountV2Ix(owner.publicKey, relayer.publicKey, id), await h.sdk.splitIx(owner.publicKey, id, 200n * USD)], [relayer, owner]),
    );
    expect(h.event(r, "AccountOpened").payer.toBase58()).to.equal(relayer.publicKey.toBase58());
    const a = await h.fetchAcct(id, owner.publicKey);
    expect((a as any).rentPayer.toBase58()).to.equal(relayer.publicKey.toBase58());
    const rent = await lamports(h, h.sdk.accountPda(id, owner.publicKey));
    expect(r0 - (await lamports(h, relayer.publicKey))).to.equal(rent + 10_000n);
    // Trade and close with trade_v2, still with no SOL in the wallet.
    h.setPrice(0, 150);
    const ev = await h.fetchEvent(id);
    const q = perp.quoteFill(ev as any, 0, 0, 2n * SOL, h.price6(0), await h.sdk.config(true));
    h.ok(await h.send([await h.sdk.tradeV2Ix(owner.publicKey, id, { world: 0, marketIdx: 0, sizeDelta: 2n * SOL, worstPrice: perp.worstPrice(q.fill, 2n * SOL, 50) })], [relayer, owner]));
    h.ok(await h.send([await h.sdk.tradeV2Ix(owner.publicKey, id, { world: 0, marketIdx: 0, sizeDelta: -2n * SOL, worstPrice: 0n })], [relayer, owner]));
    expect(await lamports(h, owner.publicKey)).to.equal(0n);
    // The close checks on a fresh empty account.
    const idle = Keypair.generate();
    h.ok(await h.send([await h.sdk.openAccountV2Ix(idle.publicKey, relayer.publicKey, id)], [relayer, idle]));
    const attacker = h.wallet();
    // Without the payer, or with another account as the refund target: rejected.
    h.fails(await h.send([await h.sdk.closeAccountIx(idle.publicKey, id, idle.publicKey)], [relayer, idle]), "RentPayerMismatch");
    h.fails(await h.send([await h.sdk.closeAccountIx(idle.publicKey, id, attacker.publicKey)], [relayer, idle]), "RentPayerMismatch");
    const before = await lamports(h, relayer.publicKey);
    const rc = h.ok(await h.send([await h.sdk.closeAccountIx(idle.publicKey, id)], [relayer, idle]));
    expect(h.event(rc, "AccountClosed").refundTo.toBase58()).to.equal(relayer.publicKey.toBase58());
    // The relayer paid this transaction's fee (10,000 lamports for 2 signatures) and got the rent back.
    expect((await lamports(h, relayer.publicKey)) - before).to.equal(rent - 10_000n);
    expect(await lamports(h, idle.publicKey)).to.equal(0n);
    await h.checkEvent(id, [owner.publicKey]);
  });

  it("reclaim_rent: only the recorded payer takes back the rent of an empty account", async () => {
    const owner = Keypair.generate();
    h.ok(await h.send([await h.sdk.openAccountV2Ix(owner.publicKey, relayer.publicKey, id)], [relayer, owner]));
    const attacker = h.wallet();
    h.fails(await h.send([await h.sdk.reclaimRentIx(attacker.publicKey, id, owner.publicKey)], [attacker]), "NotRentPayer");
    // An owner-paid (open_account) account cannot be reclaimed by anyone else.
    const self = h.wallet();
    h.ok(await h.send([await h.sdk.openAccountIx(self.publicKey, id)], [self]));
    expect(((await h.fetchAcct(id, self.publicKey)) as any).rentPayer.toBase58()).to.equal(self.publicKey.toBase58());
    h.fails(await h.send([await h.sdk.reclaimRentIx(relayer.publicKey, id, self.publicKey)], [relayer]), "NotRentPayer");
    // A funded account is not empty.
    const funded = Keypair.generate();
    await h.mintTo(funded.publicKey, 10n * USD);
    h.ok(await h.send([await h.sdk.openAccountV2Ix(funded.publicKey, relayer.publicKey, id), await h.sdk.splitIx(funded.publicKey, id, 5n * USD)], [relayer, funded]));
    h.fails(await h.send([await h.sdk.reclaimRentIx(relayer.publicKey, id, funded.publicKey)], [relayer]), "AccountNotEmpty");
    const b = await lamports(h, relayer.publicKey);
    h.ok(await h.send([await h.sdk.reclaimRentIx(relayer.publicKey, id, owner.publicKey)], [relayer]));
    expect((await lamports(h, relayer.publicKey)) > b).to.equal(true);
    expect(await h.fetchAcct(id, owner.publicKey)).to.equal(null);
  });

  it("land_v2: the relayer pays the Reality account of a wallet with no SOL; a keeper land records the keeper", async () => {
    const lid = await h.createEvent({ assets: [0] });
    const o1 = Keypair.generate();
    const o2 = Keypair.generate();
    const dusty = Keypair.generate();
    for (const [o, amt] of [[o1, 100n * USD], [o2, 50n * USD], [dusty, USD / 2n]] as const) {
      await h.mintTo(o.publicKey, 1_000n * USD);
      h.ok(await h.send([await h.sdk.openAccountV2Ix(o.publicKey, relayer.publicKey, lid), await h.sdk.splitIx(o.publicKey, lid, amt)], [relayer, o]));
    }
    await h.advance(2 * HOUR);
    h.ok(await h.send([await h.sdk.resolveManualIx(h.admin.publicKey, lid, 0)], [h.admin]));
    // Owner window: o1 lands itself with the relayer paying the new Reality account.
    h.ok(await h.send([await h.sdk.landV2Ix(o1.publicKey, relayer.publicKey, lid, o1.publicKey)], [relayer, o1]));
    expect(await lamports(h, o1.publicKey)).to.equal(0n);
    const ra = await h.fetchAcct(0n, o1.publicKey);
    expect((ra as any).rentPayer.toBase58()).to.equal(relayer.publicKey.toBase58());
    expect(big(ra!.bal[0])).to.equal(100n * USD - (100n * USD * 2n) / 10_000n);
    // After the window the keeper lands the rest and is the recorded payer of what it creates.
    await h.advance(601);
    h.ok(await h.send([await h.sdk.landIx(h.keeper.publicKey, lid, o2.publicKey)], [h.keeper]));
    expect(((await h.fetchAcct(0n, o2.publicKey)) as any).rentPayer.toBase58()).to.equal(h.keeper.publicKey.toBase58());
    // Fix 5: dust (no positions, under $1) opens no Reality account; it goes to the event vault.
    const e0 = await h.fetchEvent(lid);
    const k0 = await lamports(h, h.keeper.publicKey);
    const r = h.ok(await h.send([await h.sdk.landIx(h.keeper.publicKey, lid, dusty.publicKey)], [h.keeper]));
    expect(big(h.event(r, "Landed").dustSwept)).to.equal(USD / 2n);
    expect(await h.fetchAcct(0n, dusty.publicKey)).to.equal(null);
    expect(big((await h.fetchEvent(lid)).vaultBal[0])).to.equal(big(e0.vaultBal[0]) + USD / 2n);
    expect(k0 - (await lamports(h, h.keeper.publicKey))).to.equal(5_000n); // the fee only, no rent
    await h.checkEvent(lid, [o1.publicKey, o2.publicKey, dusty.publicKey]);
    h.ok(await h.send([await h.sdk.landVaultIx(lid)], [h.admin]));
    await h.checkEvent(0n, [o1.publicKey, o2.publicKey]);
  });
});

describe("v3 fix 2: premium cap exemptions, liquidation at the oracle, no same-slot sandwich", () => {
  let h: Harness;
  let id: bigint;
  const owners: PublicKey[] = [];
  // Shallow book: 100 SOL of skew is a 10% premium; the cap (15%) is 150 SOL.
  const SS = 1_000n * SOL;

  before(async () => {
    h = await Harness.create();
    await h.seedVault();
    const { ix, eventId } = await h.sdk.createEventIx(h.admin.publicKey, {
      question: "v3",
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
      alloc: 300_000n * USD,
      p0: 500_000,
      l0: 100_000n * USD,
    });
    h.ok(await h.send([ix], [h.admin]));
    id = eventId;
    h.setPrice(0, 150);
  });

  it("a minority position closes even with the skew pinned at the cap (N2 lock)", async () => {
    const house = await h.trader();
    const minority = await h.trader();
    const pinner = await h.trader(1_000_000n * USD);
    await h.openAndSplit(house, id, 20_000n * USD);
    await h.openAndSplit(minority, id, 20_000n * USD);
    await h.openAndSplit(pinner, id, 200_000n * USD);
    h.ok(await h.trade(house, id, 0, 0, 100n * SOL, 5_000)); // skew +100
    h.ok(await h.trade(minority, id, 0, 0, -30n * SOL, 5_000)); // skew +70
    h.ok(await h.trade(pinner, id, 0, 0, 80n * SOL, 5_000)); // skew +150: at the cap
    // Risk-increasing trades that grow the skew past the cap are still refused...
    h.fails(await h.trade(pinner, id, 0, 0, 1n * SOL, 5_000), "PremiumCap");
    // ...but closing the minority short (a buy that grows the skew to +180) is not: 1% first, then the rest.
    h.ok(await h.trade(minority, id, 0, 0, (30n * SOL) / 100n, 5_000));
    h.ok(await h.trade(minority, id, 0, 0, 30n * SOL - (30n * SOL) / 100n, 5_000));
    expect(big((await h.fetchAcct(id, minority.publicKey))!.pos[0][0].size)).to.equal(0n);
    // Unwind for the next test.
    h.ok(await h.trade(pinner, id, 0, 0, -80n * SOL, 5_000));
    h.ok(await h.trade(house, id, 0, 0, -100n * SOL, 5_000));
    owners.push(house.publicKey, minority.publicKey, pinner.publicKey);
    await h.checkEvent(id, owners);
  });

  it("push, liquidate and unwind in one transaction fails; in later slots the push does not move the victim's fill", async () => {
    const victim = await h.trader();
    const attacker = await h.trader(1_000_000n * USD);
    await h.openAndSplit(victim, id, 1_200n * USD);
    await h.openAndSplit(attacker, id, 100_000n * USD);
    h.setPrice(0, 150);
    h.ok(await h.trade(victim, id, 0, 0, 50n * SOL, 5_000));
    const entry = big((await h.fetchAcct(id, victim.publicKey))!.pos[0][0].entry);
    h.setPrice(0, 135);
    const cfg = await h.sdk.config(true);
    expect(perp.worldRisk((await h.fetchEvent(id)) as any, (await h.fetchAcct(id, victim.publicKey)) as any, 0, [h.price6(0)], cfg).liquidatable).to.equal(true);
    const push = await h.sdk.tradeIx(attacker.publicKey, id, { world: 0, marketIdx: 0, sizeDelta: -140n * SOL, maxSlippageBps: 5_000 });
    const liq = await h.sdk.liquidateIx(attacker.publicKey, id, victim.publicKey, 0);
    const unwind = await h.sdk.tradeIx(attacker.publicKey, id, { world: 0, marketIdx: 0, sizeDelta: 140n * SOL, maxSlippageBps: 5_000 });
    h.fails(await h.send([push, liq, unwind], [attacker]), "LiquidationSameSlot");
    // Even a risk-increasing trade by someone else earlier in the slot blocks it.
    const other = await h.trader();
    await h.openAndSplit(other, id, 10_000n * USD);
    const nudge = await h.sdk.tradeIx(other.publicKey, id, { world: 0, marketIdx: 0, sizeDelta: SOL, maxSlippageBps: 5_000 });
    h.fails(await h.send([nudge, liq], [attacker, other]), "LiquidationSameSlot");
    // v4: a reducing trade earlier in the slot blocks it too (every trade marks the slot).
    const nudgeBack = await h.sdk.tradeIx(other.publicKey, id, { world: 0, marketIdx: 0, sizeDelta: -SOL, maxSlippageBps: 5_000 });
    h.ok(await h.send([nudge], [other]));
    await h.setTime(h.now + 1);
    h.fails(await h.send([nudgeBack, liq], [attacker, other]), "LiquidationSameSlot");
    // The push in its own slot. v4: the liquidation fills no better than the live curve or the time-weighted
    // one, and it leaves the skew where it is (the vault backstop takes the position), so the unwind right
    // after it is just the closed loop of the push.
    h.ok(await h.send([push], [attacker]));
    const e1 = await h.fetchEvent(id);
    const fill = perp.liquidationFill(e1 as any, 0, 0, 50n * SOL, h.price6(0), cfg, h.now);
    const r = h.ok(await h.send([liq], [attacker]));
    const l = h.event(r, "Liquidated");
    expect(big(l.notionalClosed)).to.equal((50n * SOL * fill) / 1_000_000n);
    expect(big(l.realizedPnl)).to.equal(perp.divFloor(50n * SOL * (fill - entry), 1_000_000n));
    expect(big((await h.fetchEvent(id)).markets[0].worlds[0].skew)).to.equal(big(e1.markets[0].worlds[0].skew));
    h.ok(await h.send([nudgeBack], [other]));
    owners.push(victim.publicKey, attacker.publicKey, other.publicKey);
    await h.checkEvent(id, owners);
  });
});

describe("v3 fix 3: worst-price slippage (trade_v2)", () => {
  let h: Harness;
  let id: bigint;
  const SS = 1_000n * SOL;

  before(async () => {
    h = await Harness.create();
    await h.seedVault();
    const { ix, eventId } = await h.sdk.createEventIx(h.admin.publicKey, {
      question: "v3 slippage",
      category: 4,
      sourceUrl: "",
      kind: 1,
      condAsset: 1,
      condCmp: 0,
      condThreshold: 1n,
      resolver: h.admin.publicKey,
      closeTs: h.now + 2 * HOUR,
      resolveTs: h.now + 2 * HOUR,
      markets: [{ assetId: 0, skewScale: SS }, { assetId: 1, skewScale: 1_000n * SOL }],
      alloc: 300_000n * USD,
      p0: 500_000,
      l0: 100_000n * USD,
    });
    h.ok(await h.send([ix], [h.admin]));
    id = eventId;
    h.setPrice(0, 150);
  });

  it("a front-run cannot fill a user past the worst price signed for; the v1 bps check could not stop it", async () => {
    const user = await h.trader();
    const front = await h.trader(1_000_000n * USD);
    await h.openAndSplit(user, id, 10_000n * USD);
    await h.openAndSplit(front, id, 100_000n * USD);
    const cfg = await h.sdk.config(true);
    const q = perp.quoteFill((await h.fetchEvent(id)) as any, 0, 0, 10n * SOL, h.price6(0), cfg);
    const worst = perp.worstPrice(q.fill, 10n * SOL, 100);
    // The front-runner pushes the skew +100 SOL (a 10% premium) before the user's buy lands.
    h.ok(await h.trade(front, id, 0, 0, 100n * SOL, 5_000));
    const v2 = await h.sdk.tradeV2Ix(user.publicKey, id, { world: 0, marketIdx: 0, sizeDelta: 10n * SOL, worstPrice: worst });
    h.fails(await h.send([v2], [user]), "WorstPriceExceeded");
    // v1 (kept for old clients) measures from the already-moved mark, so the same 100 bps passes.
    h.ok(await h.trade(user, id, 0, 0, SOL, 100));
    h.ok(await h.trade(user, id, 0, 0, -SOL, 5_000));
    // Once the push is gone the signed price fills.
    h.ok(await h.trade(front, id, 0, 0, -100n * SOL, 5_000));
    const r = h.ok(await h.send([v2], [user]));
    expect(big(h.event(r, "Traded").fillPrice) <= worst).to.equal(true);
    // A sell is bounded from below.
    const qs = perp.quoteFill((await h.fetchEvent(id)) as any, 0, 0, -10n * SOL, h.price6(0), cfg);
    h.ok(await h.trade(front, id, 0, 0, -100n * SOL, 5_000));
    const sell = await h.sdk.tradeV2Ix(user.publicKey, id, { world: 0, marketIdx: 0, sizeDelta: -10n * SOL, worstPrice: perp.worstPrice(qs.fill, -10n * SOL, 100) });
    h.fails(await h.send([sell], [user]), "WorstPriceExceeded");
    await h.checkEvent(id, [user.publicKey, front.publicKey]);
  });

  it("risk-increasing trades need fresh prices for every market with a position in the world (N7)", async () => {
    const t = await h.trader();
    await h.openAndSplit(t, id, 10_000n * USD);
    h.setPrice(0, 150);
    h.setPrice(1, 60_000);
    h.ok(await h.trade(t, id, 1, 1, SOL / 100n, 5_000)); // BTC long in the NO world
    // 90 s later SOL is fresh, BTC is not (risk-increasing limit 60 s; every read still within max_staleness).
    await setGuards(h, { maxStalenessRisk: 60 });
    await h.setTime(h.now + 90);
    h.setPrice(0, 150);
    h.setPrice(1, 60_000, h.now - 90);
    h.fails(await h.trade(t, id, 1, 0, 2n * SOL, 5_000), "StalePrice");
    // A world without the stale position trades; risk reduction always does.
    h.ok(await h.trade(t, id, 0, 0, 2n * SOL, 5_000));
    h.ok(await h.trade(t, id, 1, 1, -SOL / 100n, 5_000));
    h.ok(await h.trade(t, id, 1, 0, 2n * SOL, 5_000));
    await setGuards(h, { maxStalenessRisk: 0 });
  });
});

describe("v3 fix 6: creator-funded events settle positions in cash at landing", () => {
  it("a hedged pair cannot hand its winning leg to Reality's LP vault (N3 straddle)", async () => {
    const h = await Harness.create();
    await h.seedVault();
    const creator = await h.trader(30_000n * USD);
    const id = await h.createEvent({ kind: 1, assets: [0], creator, alloc: 20_000n * USD, l0: 5_000n * USD, resolveIn: HOUR, closeIn: HOUR });
    expect((await h.fetchEvent(id)).creatorFunded).to.equal(true);
    const longA = await h.trader();
    const shortB = await h.trader();
    await h.openAndSplit(longA, id, 2_000n * USD);
    await h.openAndSplit(shortB, id, 2_000n * USD);
    h.setPrice(0, 150);
    h.ok(await h.trade(longA, id, 0, 0, 10n * SOL, 5_000));
    h.ok(await h.trade(shortB, id, 0, 0, -10n * SOL, 5_000));
    await h.advance(HOUR);
    h.setPrice(0, 165);
    h.ok(await h.send([await h.sdk.resolveManualIx(h.admin.publicKey, id, 0)], [h.admin]));
    const re0 = await h.fetchEvent(0n);
    const ev = await h.fetchEvent(id);
    const r = h.ok(await h.send([await h.sdk.landIx(longA.publicKey, id, longA.publicKey, undefined, ev)], [longA]));
    const l = h.event(r, "Landed");
    expect(l.settledN).to.equal(1);
    expect(l.positionsMoved).to.equal(0);
    expect(big(l.settledPnl) > 0n).to.equal(true);
    h.ok(await h.send([await h.sdk.landIx(shortB.publicKey, id, shortB.publicKey, undefined, ev)], [shortB]));
    const re1 = await h.fetchEvent(0n);
    // Reality took no position and its LP vault paid nothing: the creator's ledger settled both legs.
    expect(big(re1.markets[0].worlds[0].skew)).to.equal(big(re0.markets[0].worlds[0].skew));
    expect(big(re1.vaultBal[0])).to.equal(big(re0.vaultBal[0]));
    expect((await h.fetchAcct(0n, longA.publicKey))!.pos[0][0].size.toString()).to.equal("0");
    await h.checkEvent(id, [longA.publicKey, shortB.publicKey]);
    await h.checkEvent(0n, [longA.publicKey, shortB.publicKey]);
    h.ok(await h.send([await h.sdk.landVaultIx(id)], [h.admin]));
    await h.checkGlobal([id]);
  });
});

describe("v3 extras: vault free floor, swap fee ramp, swap cut-off lead", () => {
  let h: Harness;
  before(async () => {
    h = await Harness.create();
    await h.seedVault(); // book 2M, free 1.5M after Reality's 500k
  });

  it("allocations keep the vault's free-USDC floor", async () => {
    await setGuards(h, { minFreeBps: 5_000 }); // floor: 1M free
    let failed = "";
    try {
      await h.createEvent({ alloc: 600_000n * USD });
    } catch (e: any) {
      failed = String(e.message);
    }
    expect(failed).to.contain("VaultFreeFloor");
    const id = await h.createEvent({ alloc: 400_000n * USD }); // leaves 1.1M
    h.fails(await h.send([await h.sdk.vaultAllocateIx(h.admin.publicKey, id, 200_000n * USD)], [h.admin]), "VaultFreeFloor");
    h.ok(await h.send([await h.sdk.vaultAllocateIx(h.admin.publicKey, id, 100_000n * USD)], [h.admin]));
    await setGuards(h, { minFreeBps: 0 });
  });

  it("the swap fee rises toward resolution, as the SDK computes it, and swaps stop at least swap_cutoff_min before", async () => {
    await setGuards(h, { swapFeeRampPct: 200, swapFeeMaxBps: 90, swapCutoffMin: 300 });
    const cfg = await h.sdk.config(true);
    h.setPrice(1, 60_000);
    h.ok(await h.send([await h.sdk.sampleIx(1)], [h.admin]));
    // An 800 s oracle event: a quarter of its life is 200 s, so the 300 s minimum lead applies.
    const id = await h.createEvent({ kind: 0, assets: [0], condAsset: 1, condThreshold: 60_000n * USD, resolveIn: 800, closeIn: 800 });
    const e = await h.fetchEvent(id);
    const R = Number(big(e.resolveTs));
    expect(swapCutoff(e as any, cfg.swapCutoffMin)).to.equal(R - 300);
    const t = await h.trader();
    await h.openAndSplit(t, id, 10_000n * USD);
    const fees: number[] = [];
    for (const at of [0, 400, 499]) {
      await h.setTime(Number(big(e.poolT0)) + at);
      const r = h.ok(await h.swap(t, id, 0, 100n * USD));
      const want = swapFeeAt(cfg as any, e as any, h.now);
      expect(big(h.event(r, "Swapped").fee)).to.equal((100n * USD * BigInt(want)) / 10_000n);
      fees.push(want);
    }
    expect(fees[0]).to.equal(30);
    expect(fees[1]).to.equal(60); // half the life: 30 * (1 + 2 * 0.5)
    expect(fees[2] > fees[1] && fees[2] <= 90).to.equal(true);
    await h.setTime(R - 300);
    h.fails(await h.swap(t, id, 0, 100n * USD), "SwapsClosed");
    await setGuards(h, { swapFeeRampPct: 0, swapFeeMaxBps: 0, swapCutoffMin: 0 });
  });
});
