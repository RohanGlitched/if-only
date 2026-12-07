// Regression tests for the R1 security and risk findings (judging/R1-security.md, R1-risk.md, R1-foundation.md).
import { expect } from "chai";
import { Keypair, PublicKey } from "@solana/web3.js";
import { Harness, USD, HOUR, SKEW_SCALES, SendResult } from "./helpers/harness";
import { paramsFromConfig } from "../sdk/src/client";
import * as perp from "../sdk/src/perp";

const big = (v: any): bigint => BigInt(v.toString());
const SOL = 1_000_000n;
const U64_MAX = (1n << 64n) - 1n;

type EvOpts = {
  creator?: Keypair;
  kind?: number;
  markets?: { assetId: number; skewScale: bigint }[];
  condAsset?: number;
  condThreshold?: bigint;
  resolver?: PublicKey;
  p0?: number;
  alloc?: bigint;
  l0?: bigint;
  closeIn?: number;
  resolveIn?: number;
  sourceUrl?: string;
};

async function tryCreate(h: Harness, o: EvOpts = {}): Promise<{ r: SendResult; id: bigint }> {
  const creator = o.creator ?? h.admin;
  const { ix, eventId } = await h.sdk.createEventIx(creator.publicKey, {
    question: "Security test event",
    category: 4,
    sourceUrl: o.sourceUrl ?? "https://example.com",
    kind: o.kind ?? 1,
    condAsset: o.condAsset ?? 1,
    condCmp: 0,
    condThreshold: o.condThreshold ?? 60_000n * USD,
    resolver: o.resolver ?? h.admin.publicKey,
    closeTs: h.now + (o.closeIn ?? 2 * HOUR),
    resolveTs: h.now + (o.resolveIn ?? 2 * HOUR),
    markets: o.markets ?? [{ assetId: 0, skewScale: SKEW_SCALES[0] }],
    alloc: o.alloc ?? 200_000n * USD,
    p0: o.p0 ?? 500_000,
    l0: o.l0 ?? 100_000n * USD,
  });
  return { r: await h.send([ix], [creator]), id: eventId };
}

async function quoteIx(h: Harness, id: bigint, dir: number, amount: bigint) {
  return h.program.methods
    .quoteSwap(dir, new (require("bn.js"))(amount.toString()))
    .accountsPartial({ config: h.sdk.configPda(), event: h.sdk.eventPda(id) })
    .instruction();
}

describe("C1: u64 amounts never wrap into negative balances", () => {
  let h: Harness;
  let id: bigint;
  let eve: Keypair;

  before(async () => {
    h = await Harness.create();
    await h.seedVault();
    id = await h.createEvent({ assets: [0, 1] });
    eve = await h.trader();
    await h.openAndSplit(eve, id, 1_000n * USD);
  });

  it("rejects the 2^64 - 1e12 swap that drained the FOMC pool on devnet", async () => {
    const e0 = await h.fetchEvent(id);
    const a0 = await h.fetchAcct(id, eve.publicKey);
    const exploit = U64_MAX + 1n - 1_000_000_000_000n;
    h.fails(await h.swap(eve, id, 0, exploit), "Overflow");
    h.fails(await h.swap(eve, id, 1, exploit), "Overflow");
    h.fails(await h.swap(eve, id, 0, 1n << 63n), "Overflow");
    h.fails(await h.swap(eve, id, 0, U64_MAX), "Overflow");
    // The read-only quote no longer returns a fake fill either.
    h.fails(await h.send([await quoteIx(h, id, 0, exploit)], [h.admin]), "SwapTooLarge");
    const e1 = await h.fetchEvent(id);
    const a1 = await h.fetchAcct(id, eve.publicKey);
    expect(big(e1.poolX)).to.equal(big(e0.poolX));
    expect(big(e1.poolY)).to.equal(big(e0.poolY));
    expect(big(a1!.bal[0])).to.equal(big(a0!.bal[0]));
    expect(big(a1!.bal[1])).to.equal(big(a0!.bal[1]));
    await h.checkEvent(id, [eve.publicKey]);
  });

  it("rejects split and merge amounts of 2^63 and above", async () => {
    h.fails(await h.send([await h.sdk.splitIx(eve.publicKey, id, 1n << 63n)], [eve]), "Overflow");
    h.fails(await h.send([await h.sdk.mergeIx(eve.publicKey, id, 1n << 63n)], [eve]), "Overflow");
    h.fails(await h.send([await h.sdk.mergeIx(eve.publicKey, id, U64_MAX)], [eve]), "Overflow");
    await h.checkEvent(id, [eve.publicKey]);
  });

  it("caps a swap at 4x the pool reserves", async () => {
    const whale = await h.trader(5_000_000n * USD);
    await h.openAndSplit(whale, id, 2_000_000n * USD);
    const e = await h.fetchEvent(id);
    const reserves = big(e.poolX) + big(e.poolY);
    h.fails(await h.swap(whale, id, 0, 4n * reserves + 1_000n * USD), "SwapTooLarge");
    h.ok(await h.swap(whale, id, 0, reserves));
    await h.checkEvent(id, [eve.publicKey, whale.publicKey]);
  });
});

describe("C2 and M3/M4: who can create what", () => {
  let h: Harness;

  before(async () => {
    h = await Harness.create();
    await h.seedVault();
  });

  it("public creators cannot set extreme odds, pick themselves as resolver or post a non-https source", async () => {
    const mallory = await h.trader(100_000n * USD);
    h.fails((await tryCreate(h, { creator: mallory, p0: 10_000, alloc: 20_000n * USD, l0: 5_000n * USD })).r, "BadProbability");
    h.fails((await tryCreate(h, { creator: mallory, p0: 50_000, alloc: 20_000n * USD, l0: 5_000n * USD })).r, "BadProbability");
    h.fails((await tryCreate(h, { creator: mallory, resolver: mallory.publicKey, alloc: 20_000n * USD, l0: 5_000n * USD })).r, "ResolverNotAllowed");
    h.fails((await tryCreate(h, { creator: mallory, sourceUrl: "http://phish.example", alloc: 20_000n * USD, l0: 5_000n * USD })).r, "BadSourceUrl");
    // Oracle event on an already-certain threshold: allowed, but it is the creator's own money in the pool.
    const free0 = big((await h.sdk.vault()).freeUsdc);
    const w0 = await h.usdc(mallory.publicKey);
    const { r, id } = await tryCreate(h, { creator: mallory, kind: 0, condAsset: 0, condThreshold: 1n * USD, markets: [{ assetId: 1, skewScale: SKEW_SCALES[1] }], p0: 100_000, alloc: 20_000n * USD, l0: 5_000n * USD });
    h.ok(r);
    expect(big((await h.sdk.vault()).freeUsdc)).to.equal(free0);
    expect(w0 - (await h.usdc(mallory.publicKey))).to.equal(20_100n * USD);
    expect((await h.fetchEvent(id)).creatorFunded).to.equal(true);
    // The vault cannot be pointed at it afterwards either.
    h.fails(await h.send([await h.sdk.vaultAllocateIx(h.admin.publicKey, id, 1_000n * USD)], [h.admin]), "CreatorFundedEvent");
  });

  it("max_alloc_public = 0 disables public events", async () => {
    const p = paramsFromConfig(await h.sdk.config(true));
    h.ok(await h.send([await h.sdk.setParamsIx(h.admin.publicKey, { ...p, maxAllocPublic: new (require("bn.js"))(0) })], [h.admin]));
    const mallory = await h.trader(100_000n * USD);
    h.fails((await tryCreate(h, { creator: mallory, alloc: 20_000n * USD, l0: 5_000n * USD })).r, "AllocTooLarge");
    h.ok(await h.send([await h.sdk.setParamsIx(h.admin.publicKey, p)], [h.admin]));
  });

  it("an oracle event cannot list a branch market on its own condition asset", async () => {
    h.fails((await tryCreate(h, { kind: 0, condAsset: 0, condThreshold: 150n * USD, markets: [{ assetId: 0, skewScale: SKEW_SCALES[0] }] })).r, "CondAssetMarket");
  });

  it("bounds resolve_ts", async () => {
    h.fails((await tryCreate(h, { closeIn: HOUR, resolveIn: 91 * 24 * HOUR })).r, "BadTimes");
    h.fails((await tryCreate(h, { closeIn: HOUR, resolveIn: 9 * 24 * HOUR })).r, "BadTimes");
    h.ok((await tryCreate(h, { closeIn: 80 * 24 * HOUR, resolveIn: 81 * 24 * HOUR })).r);
  });

  it("keeper events stay within the admin's limits", async () => {
    h.setPrice(0, 150);
    h.ok(await h.send([await h.sdk.sampleIx(0)], [h.admin]));
    const k = { creator: h.keeper, kind: 0, condAsset: 0, condThreshold: 150n * USD, markets: [{ assetId: 1, skewScale: SKEW_SCALES[1] }], alloc: 20_000n * USD, l0: 5_000n * USD, closeIn: HOUR, resolveIn: HOUR };
    h.fails((await tryCreate(h, { ...k, kind: 1, resolver: h.admin.publicKey })).r, "KeeperLimits");
    h.fails((await tryCreate(h, { ...k, p0: 800_000 })).r, "KeeperLimits");
    h.fails((await tryCreate(h, { ...k, condThreshold: 151n * USD })).r, "KeeperLimits");
    h.fails((await tryCreate(h, { ...k, alloc: 70_000n * USD })).r, "KeeperLimits");
    h.fails((await tryCreate(h, { ...k, closeIn: 2 * 24 * HOUR, resolveIn: 3 * 24 * HOUR })).r, "KeeperLimits");
    h.ok((await tryCreate(h, { ...k, condThreshold: 150_500_000n, p0: 600_000 })).r);
    // The admin can lower the keeper's cap.
    h.ok(await h.send([await h.sdk.setGuardsIx(h.admin.publicKey, { maxStalenessRisk: 0, maxConfBps: 0, maxAllocKeeper: 10_000n * USD })], [h.admin]));
    h.fails((await tryCreate(h, k)).r, "KeeperLimits");
    h.ok(await h.send([await h.sdk.setGuardsIx(h.admin.publicKey, { maxStalenessRisk: 0, maxConfBps: 0, maxAllocKeeper: 0 })], [h.admin]));
  });

  it("the admin slashes a bond within the dispute window, not after", async () => {
    const creator = await h.trader(100_000n * USD);
    const a = await tryCreate(h, { creator, alloc: 10_000n * USD, l0: 3_000n * USD, closeIn: HOUR, resolveIn: HOUR });
    h.ok(a.r);
    const b = await tryCreate(h, { creator, alloc: 10_000n * USD, l0: 3_000n * USD, closeIn: HOUR, resolveIn: HOUR });
    h.ok(b.r);
    const v0 = await h.sdk.vault();
    h.fails(await h.send([await h.sdk.slashBondIx(creator.publicKey, a.id)], [creator]), "NotAdmin");
    h.ok(await h.send([await h.sdk.slashBondIx(h.admin.publicKey, a.id)], [h.admin]));
    const v1 = await h.sdk.vault();
    expect(big(v1.bondsHeld)).to.equal(big(v0.bondsHeld) - 100n * USD);
    expect(big(v1.freeUsdc)).to.equal(big(v0.freeUsdc) + 100n * USD);
    await h.advance(HOUR);
    h.ok(await h.send([await h.sdk.resolveManualIx(h.admin.publicKey, a.id, 0)], [h.admin]));
    h.ok(await h.send([await h.sdk.resolveManualIx(h.admin.publicKey, b.id, 0)], [h.admin]));
    await h.advance(24 * HOUR + 1);
    h.fails(await h.send([await h.sdk.claimBondIx(creator.publicKey, a.id)], [creator]), "NothingToClaim");
    h.fails(await h.send([await h.sdk.slashBondIx(h.admin.publicKey, b.id)], [h.admin]), "DisputeWindowOver");
    h.ok(await h.send([await h.sdk.claimBondIx(creator.publicKey, b.id)], [creator]));
  });

  it("the admin resolves a manual event whose resolver never acts, a day late", async () => {
    const { r, id } = await tryCreate(h, { resolver: h.keeper.publicKey, closeIn: HOUR, resolveIn: HOUR });
    h.ok(r);
    await h.advance(HOUR + 60);
    h.fails(await h.send([await h.sdk.resolveManualIx(h.admin.publicKey, id, 1)], [h.admin]), "TooEarlyToResolve");
    await h.advance(24 * HOUR);
    h.ok(await h.send([await h.sdk.resolveManualIx(h.admin.publicKey, id, 1)], [h.admin]));
  });
});

describe("H1 / risk C2-C3: margin at the realizable price, liquidation at the oracle price", () => {
  let h: Harness;
  let id: bigint;
  let victim: Keypair, hunter: Keypair;
  // Shallow book: 100 SOL of skew is a 10% premium.
  const SS = 1_000n * SOL;

  before(async () => {
    h = await Harness.create();
    await h.seedVault();
    const c = await tryCreate(h, { markets: [{ assetId: 0, skewScale: SS }], alloc: 300_000n * USD });
    h.ok(c.r);
    id = c.id;
    victim = await h.trader();
    hunter = await h.trader(1_000_000n * USD);
    h.setPrice(0, 150);
  });

  it("no phantom equity: a position opened into its own premium needs real margin", async () => {
    // 100 SOL long from zero skew fills at 157.5; at the old skew mark it showed +$750 of unrealisable profit.
    await h.openAndSplit(victim, id, 2_000n * USD);
    h.fails(await h.trade(victim, id, 0, 0, 100n * SOL, 1_000), "InsufficientMargin");
    await h.openAndSplit(victim, id, 1_100n * USD);
    h.ok(await h.trade(victim, id, 0, 0, 100n * SOL, 1_000));
    // Withdrawing the phantom equity is blocked; only real headroom comes out.
    h.fails(await h.send([await h.sdk.mergeIx(victim.publicKey, id, 200n * USD)], [victim]), "InsufficientMargin");
    h.ok(await h.send([await h.sdk.mergeIx(victim.publicKey, id, 50n * USD)], [victim]));
    const e = await h.fetchEvent(id);
    const a = await h.fetchAcct(id, victim.publicKey);
    const risk = perp.worldRisk(e as any, a as any, 0, [h.price6(0)], await h.sdk.config(true));
    expect(risk.free >= 0n && risk.free < 100n * USD).to.equal(true);
    await h.checkEvent(id, [victim.publicKey]);
  });

  it("a second account cannot trade the victim into liquidation (the +$444 hunt)", async () => {
    await h.openAndSplit(hunter, id, 200_000n * USD);
    h.ok(await h.trade(hunter, id, 0, 0, -250n * SOL, 5_000)); // skew 100 -> -150, at the 15% cap
    h.fails(await h.send([await h.sdk.liquidateIx(hunter.publicKey, id, victim.publicKey, 0)], [hunter]), "NotLiquidatable");
    const e = await h.fetchEvent(id);
    const a = await h.fetchAcct(id, victim.publicKey);
    expect(perp.worldRisk(e as any, a as any, 0, [h.price6(0)], await h.sdk.config(true)).liquidatable).to.equal(false);
  });

  it("a real oracle move liquidates in full on the curve, even with the skew at the cap, and the skew stays (v4)", async () => {
    h.setPrice(0, 140);
    const e = await h.fetchEvent(id);
    const a = await h.fetchAcct(id, victim.publicKey);
    const cfg = await h.sdk.config(true);
    expect(perp.worldRisk(e as any, a as any, 0, [h.price6(0)], cfg, h.now).liquidatable).to.equal(true);
    // v4: the fill is the worse, for the victim, of the live curve exit and the time-weighted one (here the live
    // curve: the hunter's short sits at the cap), and the vault backstop takes the position, so the skew stays.
    const entry = big(a!.pos[0][0].entry);
    const fill = perp.liquidationFill(e as any, 0, 0, 100n * SOL, h.price6(0), cfg, h.now);
    const r = h.ok(await h.send([await h.sdk.liquidateIx(hunter.publicKey, id, victim.publicKey, 0)], [hunter]));
    const l = h.event(r, "Liquidated");
    expect(big(l.notionalClosed)).to.equal((100n * SOL * fill) / 1_000_000n);
    expect(big(l.realizedPnl)).to.equal(perp.divFloor(100n * SOL * (fill - entry), 1_000_000n));
    expect(big(l.haircut)).to.equal(0n);
    expect(big((await h.fetchAcct(id, victim.publicKey))!.pos[0][0].size)).to.equal(0n);
    const e2 = await h.fetchEvent(id);
    expect(big(e2.markets[0].worlds[0].skew)).to.equal(big(e.markets[0].worlds[0].skew));
    expect(perp.backstopSize(e2.markets[0].worlds[0] as any)).to.equal(100n * SOL);
    await h.checkEvent(id, [victim.publicKey, hunter.publicKey]);
  });
});

describe("H2: oracle freshness for risk-increasing actions", () => {
  let h: Harness;
  let id: bigint;
  let t: Keypair;

  before(async () => {
    h = await Harness.create();
    await h.seedVault();
    const p = paramsFromConfig(await h.sdk.config(true));
    h.ok(await h.send([await h.sdk.setParamsIx(h.admin.publicKey, { ...p, maxStaleness: new (require("bn.js"))(600) })], [h.admin]));
    id = await h.createEvent({ assets: [0, 1] });
    t = await h.trader();
    await h.openAndSplit(t, id, 5_000n * USD);
    h.ok(await h.trade(t, id, 0, 0, 10n * SOL));
  });

  it("a 150 s old price blocks risk-increasing trades and merges, not reductions", async () => {
    await h.setTime(h.now + 150); // Pyth accounts not republished
    h.fails(await h.trade(t, id, 0, 0, 1n * SOL), "StalePrice");
    h.fails(await h.send([await h.sdk.mergeIx(t.publicKey, id, 10n * USD)], [t]), "StalePrice");
    h.ok(await h.trade(t, id, 0, 0, -1n * SOL));
    // A world without positions needs no prices: the merge only checks margin where positions are.
    h.ok(await h.send([await h.sdk.splitIx(t.publicKey, id, 1n * USD)], [t]));
    // The admin can widen the strict limit (up to max_staleness).
    h.ok(await h.send([await h.sdk.setGuardsIx(h.admin.publicKey, { maxStalenessRisk: 300, maxConfBps: 0, maxAllocKeeper: 0 })], [h.admin]));
    h.ok(await h.trade(t, id, 0, 0, 1n * SOL));
    h.ok(await h.send([await h.sdk.setGuardsIx(h.admin.publicKey, { maxStalenessRisk: 0, maxConfBps: 0, maxAllocKeeper: 0 })], [h.admin]));
    await h.setTime(h.now + 500);
    h.fails(await h.trade(t, id, 0, 0, -1n * SOL), "StalePrice"); // past max_staleness even reductions stop
  });

  it("a wide confidence interval blocks risk-increasing trades", async () => {
    await h.advance(1);
    h.setPrice(0, 150, h.now, { confBps: 300 });
    h.fails(await h.trade(t, id, 0, 0, 1n * SOL), "PriceTooUncertain");
    h.ok(await h.trade(t, id, 0, 0, -1n * SOL));
    h.setPrice(0, 150, h.now, { confBps: 100 });
    h.ok(await h.trade(t, id, 0, 0, 1n * SOL));
  });

  it("oracles passed read-only work without a write lock", async () => {
    const ix = await h.sdk.tradeIx(t.publicKey, id, { world: 1, marketIdx: 1, sizeDelta: SOL / 100n, maxSlippageBps: 500 });
    const keys = ix.keys.map((k) => (k.pubkey.equals(h.sdk.oraclePda(0)) || k.pubkey.equals(h.sdk.oraclePda(1)) ? { ...k, isWritable: false } : k));
    h.ok(await h.send([{ ...ix, keys } as any], [t]));
    await h.checkEvent(id, [t.publicKey]);
  });
});

describe("H4, M2, M5: landing", () => {
  let h: Harness;
  let id: bigint;
  let alice: Keypair, idler: Keypair, emptied: Keypair, busy: Keypair;

  before(async () => {
    h = await Harness.create();
    await h.seedVault();
    id = await h.createEvent({ assets: [0, 1] });
    alice = await h.trader();
    idler = h.wallet();
    emptied = await h.trader();
    await h.openAndSplit(alice, id, 1_000n * USD);
    h.ok(await h.send([await h.sdk.openAccountIx(idler.publicKey, id)], [idler]));
    await h.openAndSplit(emptied, id, 100n * USD);
    h.ok(await h.send([await h.sdk.mergeIx(emptied.publicKey, id, 100n * USD)], [emptied]));
  });

  it("debt is carried into Reality with the positions, not forgiven", async () => {
    h.setPrice(0, 150);
    h.setPrice(1, 60_000);
    h.ok(await h.trade(alice, id, 0, 0, 55n * SOL)); // ~$8.3k SOL long
    h.ok(await h.trade(alice, id, 0, 1, SOL / 100n)); // 0.01 BTC long
    h.setPrice(0, 128);
    h.setPrice(1, 66_000);
    h.ok(await h.trade(alice, id, 0, 0, -55n * SOL)); // reduce-only close: no margin check, balance goes negative
    const a0 = await h.fetchAcct(id, alice.publicKey);
    const debt = -big(a0!.bal[0]);
    expect(debt > 0n).to.equal(true);
    expect(big(a0!.pos[0][1].size)).to.equal(SOL / 100n);
    await h.advance(2 * HOUR);
    h.ok(await h.send([await h.sdk.resolveManualIx(h.admin.publicKey, id, 0)], [h.admin]));
    const e0 = await h.fetchEvent(id);
    h.ok(await h.send([await h.sdk.landIx(alice.publicKey, id, alice.publicKey)], [alice]));
    const e1 = await h.fetchEvent(id);
    const ra = await h.fetchAcct(0n, alice.publicKey);
    // The event vault paid nothing; the debt sits next to the landed BTC long in Reality.
    expect(big(e1.vaultBal[0])).to.equal(big(e0.vaultBal[0]));
    expect(big(ra!.bal[0])).to.equal(-debt);
    expect(big(ra!.pos[0][1].size)).to.equal(SOL / 100n);
    await h.checkEvent(id, [alice.publicKey, idler.publicKey, emptied.publicKey]);
    await h.checkEvent(0n, [alice.publicKey]);
    await h.checkGlobal([id]);
  });

  it("idle accounts never block land_vault, and empty accounts close for their rent", async () => {
    // Counted: alice (now landed) and emptied (funded once). The idle account never was.
    expect((await h.fetchEvent(id)).nOpen).to.equal(1);
    // Landing an idle account moves nothing and creates no Reality account.
    h.ok(await h.send([await h.sdk.landIx(idler.publicKey, id, idler.publicKey)], [idler]));
    expect(await h.fetchAcct(0n, idler.publicKey)).to.equal(null);
    expect((await h.fetchEvent(id)).nOpen).to.equal(1);
    h.fails(await h.send([await h.sdk.landVaultIx(id)], [h.admin]), "AccountsNotLanded");
    // An emptied account closes (refunding rent) and stops counting.
    const lamports0 = (await h.ctx.banksClient.getAccount(emptied.publicKey))!.lamports;
    h.ok(await h.send([await h.sdk.closeAccountIx(emptied.publicKey, id)], [emptied]));
    expect((await h.ctx.banksClient.getAccount(emptied.publicKey))!.lamports > lamports0).to.equal(true);
    expect(await h.fetchAcct(id, emptied.publicKey)).to.equal(null);
    expect((await h.fetchEvent(id)).nOpen).to.equal(0);
    h.ok(await h.send([await h.sdk.landVaultIx(id)], [h.admin]));
    h.ok(await h.send([await h.sdk.closeAccountIx(idler.publicKey, id)], [idler]));
    // An account with money in it cannot be closed.
    busy = await h.trader();
    await h.openAndSplit(busy, 0n, 10n * USD);
    h.fails(await h.send([await h.sdk.closeAccountIx(busy.publicKey, 0n)], [busy]), "AccountNotEmpty");
    await h.checkGlobal([id]);
  });

  it("Reality's premium cap holds at landing until the force delay", async () => {
    const deep = await tryCreate(h, { markets: [{ assetId: 0, skewScale: 1_000_000n * SOL }], alloc: 1_000_000n * USD, l0: 100_000n * USD });
    h.ok(deep.r);
    const whale = await h.trader(6_000_000n * USD);
    await h.openAndSplit(whale, deep.id, 5_000_000n * USD);
    h.setPrice(0, 150);
    h.ok(await h.trade(whale, deep.id, 0, 0, 26_000n * SOL, 5_000)); // above Reality's 25,000 SOL cap
    await h.advance(2 * HOUR);
    h.ok(await h.send([await h.sdk.resolveManualIx(h.admin.publicKey, deep.id, 0)], [h.admin]));
    h.fails(await h.send([await h.sdk.landIx(whale.publicKey, deep.id, whale.publicKey)], [whale]), "PremiumCap");
    // The position stays in the winning world (reduce-only) until it shrinks, or the force delay passes.
    await h.advance(24 * HOUR);
    h.ok(await h.send([await h.sdk.landIx(whale.publicKey, deep.id, whale.publicKey)], [whale]));
    await h.checkEvent(0n, [alice.publicKey, whale.publicKey, busy.publicKey]);
  });
});

describe("M1: LP timing and swap cut-off", () => {
  let h: Harness;

  before(async () => {
    h = await Harness.create();
    await h.seedVault();
  });

  it("LP shares are locked for an hour after a deposit", async () => {
    const lp = await h.trader(10_000n * USD);
    h.ok(await h.send([await h.sdk.vaultDepositIx(lp.publicKey, 10_000n * USD)], [lp]));
    const shares = big((await h.sdk.lp(lp.publicKey))!.shares);
    h.fails(await h.send([await h.sdk.vaultWithdrawIx(lp.publicKey, shares)], [lp]), "LpLocked");
    await h.advance(HOUR);
    h.ok(await h.send([await h.sdk.vaultWithdrawIx(lp.publicKey, shares)], [lp]));
    await h.checkGlobal([]);
  });

  it("oracle-event swaps stop in the last quarter of the pool's life", async () => {
    const { r, id } = await tryCreate(h, { kind: 0, condAsset: 0, condThreshold: 150n * USD, markets: [{ assetId: 1, skewScale: SKEW_SCALES[1] }], closeIn: HOUR, resolveIn: HOUR });
    h.ok(r);
    const t = await h.trader();
    await h.openAndSplit(t, id, 1_000n * USD);
    const e = await h.fetchEvent(id);
    const R = Number(big(e.resolveTs));
    await h.setTime(R - 901);
    h.ok(await h.swap(t, id, 0, 10n * USD));
    await h.setTime(R - 899);
    h.fails(await h.swap(t, id, 0, 10n * USD), "SwapsClosed");
  });
});

describe("Foundation fix 4: legacy events on the condition asset", () => {
  it("clamps a YES-world fill to the YES side of the threshold", async () => {
    const h = await Harness.create();
    await h.seedVault();
    // An oracle event (BTC >= 61,000) trading SOL; then rewrite its market to BTC, as events created before v2 could be.
    const { r, id } = await tryCreate(h, { kind: 0, condAsset: 1, condThreshold: 61_000n * USD, markets: [{ assetId: 0, skewScale: SKEW_SCALES[0] }] });
    h.ok(r);
    const pda = h.sdk.eventPda(id);
    const raw = await h.ctx.banksClient.getAccount(pda);
    const ev: any = h.coder.accounts.decode("Event", Buffer.from(raw!.data));
    ev.markets[0].asset_id = 1;
    ev.markets[0].skew_scale = new (require("bn.js"))(SKEW_SCALES[1].toString());
    const data = await h.coder.accounts.encode("Event", ev);
    const full = Buffer.alloc(raw!.data.length);
    data.copy(full);
    h.ctx.setAccount(pda, { ...raw!, data: full });
    const t = await h.trader();
    await h.openAndSplit(t, id, 20_000n * USD);
    h.setPrice(1, 60_000);
    h.ok(await h.trade(t, id, 0, 0, SOL / 10n)); // YES world long: BTC must be >= 61,000 there
    h.ok(await h.trade(t, id, 1, 0, SOL / 10n)); // NO world long: unaffected
    const a = await h.fetchAcct(id, t.publicKey);
    expect(big(a!.pos[0][0].entry)).to.equal(61_000n * USD);
    expect(big(a!.pos[1][0].entry) < 61_000n * USD).to.equal(true);
    await h.checkEvent(id, [t.publicKey]);
  });
});
