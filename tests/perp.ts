import { expect } from "chai";
import { Keypair } from "@solana/web3.js";
import { Harness, USD, SKEW_SCALES } from "./helpers/harness";
import * as perp from "../sdk/src/perp";

const big = (v: any): bigint => BigInt(v.toString());
const SOL = 1_000_000n; // 1 SOL in asset 6dp

describe("branch perps", () => {
  let h: Harness;
  let id: bigint;
  let alice: Keypair;
  let owners: Keypair[] = [];

  before(async () => {
    h = await Harness.create();
    await h.seedVault();
    id = await h.createEvent({ assets: [0, 1, 2] });
    alice = await h.trader();
    owners.push(alice);
    await h.openAndSplit(alice, id, 10_000n * USD);
  });

  const check = () => h.checkEvent(id, owners.map((o) => o.publicKey));

  it("prices fills with the skew premium and splits the taker fee 70/20/10", async () => {
    const before = await h.fetchEvent(id);
    const S = h.price6(0);
    const q = 10n * SOL;
    const r = h.ok(await h.trade(alice, id, 0, 0, q));
    const ev = h.event(r, "Traded");
    const fill = perp.fillPrice(S, 0n, q, SKEW_SCALES[0]);
    expect(big(ev.fillPrice)).to.equal(fill);
    expect(big(ev.oraclePrice)).to.equal(S);
    const notional = (q * fill) / USD;
    const fee = (notional * 6n) / 10_000n;
    expect(big(ev.fee)).to.equal(fee);
    expect(big(ev.postSkew)).to.equal(q);
    expect(big(ev.postPremium)).to.equal((q * USD) / SKEW_SCALES[0]);
    expect(big(ev.postMark)).to.equal(perp.mark(S, q, SKEW_SCALES[0]));

    const after = await h.fetchEvent(id);
    const p = (fee * 20n) / 100n;
    const c = (fee * 10n) / 100n;
    expect(big(after.protocolBal[0]) - big(before.protocolBal[0])).to.equal(p);
    expect(big(after.creatorBal[0]) - big(before.creatorBal[0])).to.equal(c);
    expect(big(after.vaultBal[0]) - big(before.vaultBal[0])).to.equal(fee - p - c);
    // The NO world is untouched.
    expect(big(after.markets[0].worlds[1].skew)).to.equal(0n);
    const a = await h.fetchAcct(id, alice.publicKey);
    expect(big(a!.bal[0])).to.equal(10_000n * USD - fee);
    expect(big(a!.bal[1])).to.equal(10_000n * USD);
    expect(big(a!.pos[0][0].size)).to.equal(q);
    expect(big(a!.pos[0][0].entry)).to.equal(fill);
    await check();
  });

  it("round-trips pnl when the price moves", async () => {
    const a0 = await h.fetchAcct(id, alice.publicKey);
    const entry = big(a0!.pos[0][0].entry);
    const bal0 = big(a0!.bal[0]);
    h.setPrice(0, 165); // +10%
    const S = h.price6(0);
    const q = -10n * SOL;
    const r = h.ok(await h.trade(alice, id, 0, 0, q));
    const ev = h.event(r, "Traded");
    const fill = perp.fillPrice(S, 10n * SOL, q, SKEW_SCALES[0]);
    expect(big(ev.fillPrice)).to.equal(fill);
    const pnl = perp.divFloor(10n * SOL * (fill - entry), USD);
    expect(big(ev.realizedPnl)).to.equal(pnl);
    const fee = ((10n * SOL * fill) / USD * 6n) / 10_000n;
    const a = await h.fetchAcct(id, alice.publicKey);
    expect(big(a!.bal[0])).to.equal(bal0 + pnl - fee);
    expect(big(a!.pos[0][0].size)).to.equal(0n);
    expect(pnl > 140n * USD).to.equal(true);
    await check();
  });

  it("flips a position through zero at the fill price", async () => {
    h.ok(await h.trade(alice, id, 1, 1, 1n * SOL / 10n)); // long 0.1 BTC in the NO world
    const r = h.ok(await h.trade(alice, id, 1, 1, -3n * SOL / 10n)); // to short 0.2
    const ev = h.event(r, "Traded");
    expect(big(ev.newSize)).to.equal(-2n * SOL / 10n);
    expect(big(ev.newEntry)).to.equal(big(ev.fillPrice));
    await check();
    h.ok(await h.trade(alice, id, 1, 1, 2n * SOL / 10n));
    await check();
  });

  it("rejects fills beyond the slippage limit", async () => {
    h.fails(await h.trade(alice, id, 0, 2, 5n * SOL, 0), "SlippageExceeded");
  });

  it("rejects trades that need more than the initial margin (10x)", async () => {
    // ~10,000 YES$ at 165: 10x is ~606 SOL.
    h.fails(await h.trade(alice, id, 0, 0, 650n * SOL), "InsufficientMargin");
    h.ok(await h.trade(alice, id, 0, 0, 550n * SOL));
    h.ok(await h.trade(alice, id, 0, 0, -550n * SOL));
    await check();
  });

  it("caps the skew premium", async () => {
    const whale = await h.trader(10_000_000n * USD);
    owners.push(whale);
    await h.openAndSplit(whale, id, 5_000_000n * USD);
    // 15% of the SOL skew scale is ~25,000 SOL.
    h.fails(await h.trade(whale, id, 0, 0, 26_000n * SOL, 5000), "PremiumCap");
  });

  it("liquidates an underwater world and pays the caller", async () => {
    const bob = await h.trader();
    const keeper = h.wallet();
    owners.push(bob, keeper);
    await h.openAndSplit(bob, id, 1_000n * USD);
    h.setPrice(0, 150);
    h.ok(await h.trade(bob, id, 0, 0, 60n * SOL)); // ~$9,000 at 9x
    // Healthy: cannot be liquidated.
    h.fails(await h.send([await h.sdk.liquidateIx(keeper.publicKey, id, bob.publicKey, 0)], [keeper]), "NotLiquidatable");
    // Own account: never.
    h.fails(await h.send([await h.sdk.liquidateIx(bob.publicKey, id, bob.publicKey, 0)], [bob]), "SelfLiquidation");
    h.setPrice(0, 139.5); // −7%
    const e = await h.fetchEvent(id);
    const a = await h.fetchAcct(id, bob.publicKey);
    const risk = perp.worldRisk(e as any, a as any, 0, [h.price6(0), h.price6(1), h.price6(2)], await h.sdk.config(true));
    expect(risk.liquidatable).to.equal(true);
    const liqPx = perp.liquidationPrice(e as any, a as any, 0, 0, [h.price6(0), h.price6(1), h.price6(2)], await h.sdk.config());
    expect(liqPx! / 1e6).to.be.within(139.5, 150);

    const r = h.ok(await h.send([await h.sdk.liquidateIx(keeper.publicKey, id, bob.publicKey, 0)], [keeper]));
    const ev = h.event(r, "Liquidated");
    expect(big(ev.penalty) > 0n).to.equal(true);
    const ka = await h.fetchAcct(id, keeper.publicKey);
    expect(big(ka!.bal[0])).to.equal(big(ev.callerReward));
    expect(big(ev.callerReward)).to.equal((big(ev.penalty) * 20n) / 100n);
    const b = await h.fetchAcct(id, bob.publicKey);
    expect(big(b!.pos[0][0].size)).to.equal(0n);
    // NO world untouched by a YES-world liquidation.
    expect(big(b!.bal[1])).to.equal(1_000n * USD);
    await check();
  });

  it("guards the world vault and haircuts profits it cannot pay", async () => {
    // A small event: the world vault holds ~46k after seeding the pool.
    const small = await h.createEvent({ assets: [0], alloc: 50_000n * USD, l0: 10_000n * USD });
    const carol = await h.trader(200_000n * USD);
    const dave = await h.trader();
    await h.openAndSplit(carol, small, 20_000n * USD);
    await h.openAndSplit(dave, small, 1_000n * USD);
    h.setPrice(0, 150);
    h.ok(await h.trade(carol, small, 0, 0, 1_000n * SOL)); // $150k at 7.5x
    h.setPrice(0, 210); // +40%: carol is up ~$60k, more than the world vault holds
    const e = await h.fetchEvent(small);
    const owed = perp.tradersUpnl(e as any, 0, [h.price6(0)]);
    expect(owed > big(e.vaultBal[0])).to.equal(true);
    h.fails(await h.trade(dave, small, 0, 0, 1n * SOL), "VaultGuard");
    // The NO world is a different world: its vault is fine.
    h.ok(await h.trade(dave, small, 1, 0, 1n * SOL));
    // Closing pays what the vault has; the rest is a haircut; the vault never goes negative.
    const r = h.ok(await h.trade(carol, small, 0, 0, -1_000n * SOL));
    const ev = h.event(r, "Traded");
    expect(big(ev.haircut) > 0n).to.equal(true);
    const e2 = await h.checkEvent(small, [carol.publicKey, dave.publicKey]);
    expect(big(e2.vaultBal[0])).to.equal((big(ev.fee) * 70n) / 100n + (big(ev.fee) - (big(ev.fee) * 70n) / 100n - (big(ev.fee) * 20n) / 100n - (big(ev.fee) * 10n) / 100n));
  });

  it("fits comfortably in the compute budget", async () => {
    await h.advance(1);
    const t = h.ok(await h.trade(alice, id, 0, 2, SOL));
    const s = h.ok(await h.swap(alice, id, 0, 100n * USD));
    console.log(`      CU: trade (3 markets) ${t.cu}, swap ${s.cu}`);
    expect(Number(t.cu)).to.be.lessThan(300_000);
    expect(Number(s.cu)).to.be.lessThan(400_000);
  });

  it("rejects stale prices", async () => {
    await h.setTime(h.now + 200); // Pyth accounts not republished
    h.fails(await h.trade(alice, id, 0, 0, 1n * SOL), "StalePrice");
    await h.advance(1);
    h.ok(await h.trade(alice, id, 0, 0, 1n * SOL));
    await check();
  });
});
