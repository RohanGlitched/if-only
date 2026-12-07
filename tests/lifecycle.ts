import { expect } from "chai";
import { Keypair, PublicKey } from "@solana/web3.js";
import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { Harness, USD, HOUR } from "./helpers/harness";
import { paramsFromConfig } from "../sdk/src/client";

const big = (v: any): bigint => BigInt(v.toString());
const SOL = 1_000_000n;

describe("resolution", () => {
  let h: Harness;

  before(async () => {
    h = await Harness.create();
    await h.seedVault();
  });

  it("oracle resolution takes the first Pyth update at or after resolve_ts, and only that one", async () => {
    // YES if BTC >= 61,000 one hour from now.
    const id = await h.createEvent({ kind: 0, assets: [0], condAsset: 1, condCmp: 0, condThreshold: 61_000n * USD, resolveIn: HOUR, closeIn: HOUR });
    const e0 = await h.fetchEvent(id);
    const R = Number(big(e0.resolveTs));
    const resolve = async (pu: PublicKey) => h.send([await h.sdk.resolveOracleIx(id, pu)], [h.admin]);

    await h.setTime(R - 30);
    h.fails(await resolve(h.priceUpdate(1, 62_000, R - 31, R - 32)), "TooEarlyToResolve");

    await h.setTime(R + 30);
    // Before resolve_ts: not the resolution update.
    h.fails(await resolve(h.priceUpdate(1, 62_000, R - 2, R - 3)), "NotResolutionUpdate");
    // A later update (its predecessor is already past resolve_ts): rejected, so nobody can pick a favourable one.
    h.fails(await resolve(h.priceUpdate(1, 63_000, R + 20, R + 3)), "NotResolutionUpdate");
    // Not Full-verified, wrong feed, or not owned by the receiver.
    h.fails(await resolve(h.priceUpdate(1, 60_000, R + 3, R - 1, { partial: true })), "PythNotVerified");
    h.fails(await resolve(h.priceUpdate(1, 60_000, R + 3, R - 1, { feedHex: "11".repeat(32) })), "PythFeedMismatch");
    h.fails(await resolve(h.priceUpdate(1, 60_000, R + 3, R - 1, { owner: Keypair.generate().publicKey })), "PythNotPriceUpdate");
    // Nothing passed: the history fallback only opens 300 s after resolve_ts (v3).
    h.fails(await h.send([await h.sdk.resolveOracleIx(id)], [h.admin]), "FallbackTooEarly");

    // The unique update with prev_publish_time < R <= publish_time decides (NO).
    const r = h.ok(await resolve(h.priceUpdate(1, 60_000, R + 3, R - 1)));
    const ev = h.event(r, "Resolved");
    expect(ev.outcome).to.equal(1);
    expect(big(ev.resolvedPrice)).to.equal(60_000n * USD);
    expect(Number(big(ev.sampleTs))).to.equal(R + 3);
    const e = await h.fetchEvent(id);
    expect(e.status).to.equal(1);
    expect(e.outcome).to.equal(1);
    // The pool's NO reserve went to the vault; both pool reserves are now zero.
    expect(big(e.poolX)).to.equal(0n);
    expect(big(e.poolY)).to.equal(0n);
    expect(big(e.vaultBal[1])).to.equal(big(e0.vaultBal[1]) + big(e0.poolY));
    // The expected vault pnl joins the LP book value until land_vault.
    expect(big((await h.sdk.vault()).pendingPnl)).to.equal(big(e.vaultBal[1]) - big(e.vaultAlloc));
    await h.checkEvent(id, []);
    // An update published exactly at resolve_ts also qualifies, but the event is already resolved.
    h.fails(await resolve(h.priceUpdate(1, 62_000, R, R - 1)), "EventNotOpen");
  });

  it("without the canonical update, the earliest sample at or after resolve_ts decides, from resolve_ts + 300 s", async () => {
    const id = await h.createEvent({ kind: 0, assets: [0], condAsset: 1, condCmp: 0, condThreshold: 61_000n * USD, resolveIn: HOUR, closeIn: HOUR });
    const R = Number(big((await h.fetchEvent(id)).resolveTs));
    const sample = async () => h.ok(await h.send([await h.sdk.sampleIx(1)], [h.admin]));
    await h.setTime(R - 30);
    h.setPrice(1, 62_000); // before the window: ignored
    await sample();
    await h.setTime(R + 10);
    h.setPrice(1, 60_000); // first in-window sample: decides (NO)
    await sample();
    await h.setTime(R + 20);
    h.setPrice(1, 63_000); // later sample: ignored
    await sample();
    // v3: before resolve_ts + 300 the fallback is closed, whoever cranks.
    h.fails(await h.send([await h.sdk.resolveOracleIx(id)], [h.admin]), "FallbackTooEarly");
    await h.setTime(R + 299);
    h.fails(await h.send([await h.sdk.resolveOracleIx(id)], [h.admin]), "FallbackTooEarly");
    await h.setTime(R + 300);
    h.setPrice(1, 64_000); // a sample taken while resolving: still ignored, the earliest one decides
    await sample();
    const ev = h.event(h.ok(await h.send([await h.sdk.resolveOracleIx(id)], [h.admin])), "Resolved");
    expect(ev.outcome).to.equal(1);
    expect(Number(big(ev.sampleTs))).to.equal(R + 10);
  });

  it("inside the 300 s window only the canonical update resolves, even when a sample exists", async () => {
    const id = await h.createEvent({ kind: 0, assets: [0], condAsset: 1, condCmp: 0, condThreshold: 61_000n * USD, resolveIn: HOUR, closeIn: HOUR });
    const R = Number(big((await h.fetchEvent(id)).resolveTs));
    await h.setTime(R + 5);
    h.setPrice(1, 60_000); // a sampled reading that would say NO
    h.ok(await h.send([await h.sdk.sampleIx(1)], [h.admin]));
    h.fails(await h.send([await h.sdk.resolveOracleIx(id)], [h.admin]), "FallbackTooEarly");
    // The canonical update says YES, and it wins.
    const pu = h.priceUpdate(1, 62_000, R + 1, R - 1);
    const ev = h.event(h.ok(await h.send([await h.sdk.resolveOracleIx(id, pu)], [h.admin])), "Resolved");
    expect(ev.outcome).to.equal(0);
    expect(Number(big(ev.sampleTs))).to.equal(R + 1);
  });

  it("with neither, only the admin resolves, an hour later", async () => {
    const id = await h.createEvent({ kind: 0, assets: [1], condAsset: 0, condThreshold: 150n * USD, resolveIn: HOUR, closeIn: HOUR });
    await h.advance(HOUR + 400);
    h.fails(await h.send([await h.sdk.resolveOracleIx(id)], [h.admin]), "NoResolutionSample");
    // The admin fallback only opens an hour after resolve_ts.
    h.fails(await h.send([await h.sdk.resolveManualIx(h.admin.publicKey, id, 0)], [h.admin]), "TooEarlyToResolve");
    await h.advance(HOUR);
    h.ok(await h.send([await h.sdk.resolveManualIx(h.admin.publicKey, id, 0)], [h.admin]));
  });

  it("manual resolution: only the resolver, only after resolve_ts", async () => {
    const resolver = h.wallet();
    // Only allowlisted resolvers (admin, keeper, config.resolver_allow) can be named.
    let named = false;
    try {
      await h.createEvent({ kind: 1, assets: [0], resolver: resolver.publicKey, resolveIn: HOUR, closeIn: HOUR });
      named = true;
    } catch (e: any) {
      expect(String(e.message)).to.contain("ResolverNotAllowed");
    }
    expect(named).to.equal(false);
    await h.allowResolver(resolver.publicKey);
    const id = await h.createEvent({ kind: 1, assets: [0], resolver: resolver.publicKey, resolveIn: HOUR, closeIn: HOUR });
    h.fails(await h.send([await h.sdk.resolveManualIx(resolver.publicKey, id, 0)], [resolver]), "TooEarlyToResolve");
    await h.advance(HOUR);
    // The admin is only a fallback, a day after resolve_ts.
    h.fails(await h.send([await h.sdk.resolveManualIx(h.admin.publicKey, id, 0)], [h.admin]), "TooEarlyToResolve");
    const stranger = h.wallet();
    h.fails(await h.send([await h.sdk.resolveManualIx(stranger.publicKey, id, 0)], [stranger]), "NotResolver");
    h.fails(await h.send([await h.sdk.resolveManualIx(resolver.publicKey, id, 2 as any)], [resolver]), "BadOutcome");
    h.ok(await h.send([await h.sdk.resolveManualIx(resolver.publicKey, id, 0)], [resolver]));
    expect((await h.fetchEvent(id)).outcome).to.equal(0);
  });
});

describe("losing world, landing and land_vault", () => {
  let h: Harness;
  let id: bigint;
  let resolver: Keypair;
  let alice: Keypair, bob: Keypair, liq: Keypair;
  const ids: bigint[] = [];

  before(async () => {
    h = await Harness.create();
    await h.seedVault();
    resolver = h.wallet();
    await h.allowResolver(resolver.publicKey);
    id = await h.createEvent({ kind: 1, assets: [0, 1], resolver: resolver.publicKey, resolveIn: 2 * HOUR, closeIn: 2 * HOUR });
    ids.push(id);
    alice = await h.trader();
    bob = await h.trader();
    liq = h.wallet();
    await h.openAndSplit(alice, id, 5_000n * USD);
    await h.openAndSplit(bob, id, 3_000n * USD);
    // Alice: long SOL if NO, short SOL if YES, plus a YES bet on the pool.
    h.ok(await h.trade(alice, id, 1, 0, 100n * SOL));
    h.ok(await h.trade(alice, id, 0, 0, -50n * SOL));
    h.ok(await h.swap(alice, id, 0, 500n * USD));
    // Bob: BTC long in the NO world.
    h.ok(await h.trade(bob, id, 1, 1, SOL / 10n));
    // Alice already holds a Reality SOL long that the landed long will net with.
    await h.openAndSplit(alice, 0n, 2_000n * USD);
    h.ok(await h.trade(alice, 0n, 0, 0, 20n * SOL));
  });

  const all = () => [alice, bob, liq].map((k) => k.publicKey);

  it("after NO wins, the YES world is void and the NO world is reduce-only", async () => {
    await h.advance(2 * HOUR);
    h.ok(await h.send([await h.sdk.resolveManualIx(resolver.publicKey, id, 1)], [resolver]));
    h.fails(await h.trade(alice, id, 0, 0, 50n * SOL), "LosingWorld");
    h.fails(await h.trade(alice, id, 1, 0, 10n * SOL), "ReduceOnly");
    h.fails(await h.swap(alice, id, 0, 1n * USD), "EventNotOpen");
    // Merge on a resolved event withdraws from the winning world only.
    const a0 = await h.fetchAcct(id, alice.publicKey);
    const w0 = await h.usdc(alice.publicKey);
    h.ok(await h.send([await h.sdk.mergeIx(alice.publicKey, id, 100n * USD)], [alice]));
    const a1 = await h.fetchAcct(id, alice.publicKey);
    expect(big(a1!.bal[1])).to.equal(big(a0!.bal[1]) - 100n * USD);
    expect(big(a1!.bal[0])).to.equal(big(a0!.bal[0]));
    expect(await h.usdc(alice.publicKey)).to.equal(w0 + 100n * USD);
    await h.checkEvent(id, all());
  });

  it("land_vault waits for every account", async () => {
    h.fails(await h.send([await h.sdk.landVaultIx(id)], [h.admin]), "AccountsNotLanded");
  });

  it("land moves balance and positions into Reality at entry price", async () => {
    // Only the owner may land in the first 10 minutes after resolution.
    h.fails(await h.send([await h.sdk.landIx(liq.publicKey, id, alice.publicKey)], [liq]), "LandOwnerWindow");
    await h.advance(600);
    const e0 = await h.fetchEvent(id);
    const re0 = await h.fetchEvent(0n);
    const a0 = await h.fetchAcct(id, alice.publicKey);
    const ra0 = await h.fetchAcct(0n, alice.publicKey);
    const entry = big(a0!.pos[1][0].entry);
    const bal = big(a0!.bal[1]);
    const fee = (bal * 2n) / 10_000n;

    const r = h.ok(await h.send([await h.sdk.landIx(liq.publicKey, id, alice.publicKey)], [liq]));
    const ev = h.event(r, "Landed");
    expect(big(ev.balMoved)).to.equal(bal - fee);
    expect(big(ev.fee)).to.equal(fee);

    const a = await h.fetchAcct(id, alice.publicKey);
    expect(a!.landed).to.equal(true);
    expect(big(a!.pos[1][0].size)).to.equal(0n);
    const ra = await h.fetchAcct(0n, alice.publicKey);
    // Netted with the existing 20 SOL long at weighted entry.
    const oldR = ra0!.pos[0][0];
    const wEntry = (big(oldR.size) * big(oldR.entry) + 100n * SOL * entry) / (big(oldR.size) + 100n * SOL);
    expect(big(ra!.pos[0][0].size)).to.equal(big(oldR.size) + 100n * SOL);
    expect(big(ra!.pos[0][0].entry)).to.equal(wEntry);
    expect(big(ra!.bal[0])).to.equal(big(ra0!.bal[0]) + bal - fee);
    // Skew left the event world and arrived in Reality.
    const e = await h.fetchEvent(id);
    const re = await h.fetchEvent(0n);
    expect(big(e.markets[0].worlds[1].skew)).to.equal(big(e0.markets[0].worlds[1].skew) - 100n * SOL);
    expect(big(re.markets[0].worlds[0].skew)).to.equal(big(re0.markets[0].worlds[0].skew) + 100n * SOL);
    // The YES-world short stays behind, void.
    expect(big(a!.pos[0][0].size)).to.equal(-50n * SOL);
    h.fails(await h.send([await h.sdk.landIx(liq.publicKey, id, alice.publicKey)], [liq]), "AlreadyLanded");
    await h.checkEvent(id, all());
    await h.checkEvent(0n, all());
    await h.checkGlobal(ids);
  });

  it("land_vault moves the world vault into Reality and conserves USDC", async () => {
    h.ok(await h.send([await h.sdk.landIx(liq.publicKey, id, bob.publicKey)], [liq]));
    // Opening an account on a resolved event is not allowed, so n_open is now 0.
    const e0 = await h.fetchEvent(id);
    expect(e0.nOpen).to.equal(0);
    const re0 = await h.fetchEvent(0n);
    const escrow0 = await h.tokenAmount(h.sdk.escrowPda(id));
    const r = h.ok(await h.send([await h.sdk.landVaultIx(id)], [h.admin]));
    const ev = h.event(r, "VaultLanded");
    const creator = big(e0.creatorBal[1]);
    expect(big(ev.creatorKept)).to.equal(creator);
    expect(big(ev.usdcMoved)).to.equal(escrow0 - creator);
    expect(big(ev.protocolCredit)).to.equal(big(e0.protocolBal[1]));
    const e = await h.fetchEvent(id);
    expect(e.status).to.equal(2);
    expect(await h.tokenAmount(h.sdk.escrowPda(id))).to.equal(creator);
    const re = await h.fetchEvent(0n);
    expect(big(re.vaultBal[0]) - big(re0.vaultBal[0])).to.equal(big(ev.vaultCredit));
    await h.checkEvent(0n, all());
    await h.checkGlobal(ids);
    // Landed accounts can be traded in Reality right away (here: close the landed long).
    h.ok(await h.trade(alice, 0n, 0, 0, -120n * SOL));
    await h.checkEvent(0n, all());
    h.fails(await h.send([await h.sdk.landVaultIx(id)], [h.admin]), "EventNotResolved");
  });

  it("creator and protocol claim their fees", async () => {
    const e = await h.fetchEvent(id);
    const creatorFees = big(e.creatorBal[1]);
    expect(creatorFees > 0n).to.equal(true);
    await h.mintTo(h.admin.publicKey, 0n);
    const w0 = await h.usdc(h.admin.publicKey);
    h.ok(await h.send([await h.sdk.claimFeesIx(h.admin.publicKey, id)], [h.admin]));
    expect(await h.usdc(h.admin.publicKey)).to.equal(w0 + creatorFees);
    h.fails(await h.send([await h.sdk.claimFeesIx(h.admin.publicKey, id)], [h.admin]), "NothingToClaim");
    // Protocol fees of the landed event now sit in Reality.
    await h.mintTo(h.protocol.publicKey, 0n);
    const re = await h.fetchEvent(0n);
    const p = big(re.protocolBal[0]);
    h.ok(await h.send([await h.sdk.claimFeesIx(h.protocol.publicKey, 0n)], [h.protocol]));
    expect(await h.usdc(h.protocol.publicKey)).to.equal(p);
    const stranger = h.wallet();
    await h.mintTo(stranger.publicKey, 0n);
    h.fails(await h.send([await h.sdk.claimFeesIx(stranger.publicKey, 0n)], [stranger]), "NotFeeClaimant");
    await h.checkEvent(0n, all());
    await h.checkGlobal(ids);
  });

  it("public events fund themselves, take a bond and return it after the dispute window", async () => {
    const creator = await h.trader(30_000n * USD);
    const free0 = big((await h.sdk.vault()).freeUsdc);
    const pubId = await h.createEvent({ kind: 1, assets: [0], creator, alloc: 20_000n * USD, l0: 5_000n * USD, resolveIn: HOUR, closeIn: HOUR });
    ids.push(pubId);
    // The creator paid the bond and the whole allocation; the LP vault put nothing in.
    expect(await h.usdc(creator.publicKey)).to.equal(30_000n * USD - 100n * USD - 20_000n * USD);
    expect(big((await h.sdk.vault()).freeUsdc)).to.equal(free0);
    const pe = await h.fetchEvent(pubId);
    expect(pe.creatorFunded).to.equal(true);
    expect(big(pe.vaultAlloc)).to.equal(0n);
    expect(big(pe.creatorAlloc)).to.equal(20_000n * USD);
    expect(big((await h.sdk.vault()).bondsHeld)).to.equal(100n * USD);
    await h.checkGlobal(ids);
    h.fails(await h.send([await h.sdk.claimBondIx(creator.publicKey, pubId)], [creator]), "EventNotResolved");
    await h.advance(HOUR);
    h.ok(await h.send([await h.sdk.resolveManualIx(h.admin.publicKey, pubId, 0)], [h.admin]));
    // No pending vault pnl for a creator-funded event.
    expect(big((await h.fetchEvent(pubId)).resVaultPnl)).to.equal(0n);
    h.fails(await h.send([await h.sdk.claimBondIx(creator.publicKey, pubId)], [creator]), "BondLocked");
    await h.advance(24 * HOUR);
    h.ok(await h.send([await h.sdk.claimBondIx(creator.publicKey, pubId)], [creator]));
    expect(await h.usdc(creator.publicKey)).to.equal(30_000n * USD - 20_000n * USD);
    // land_vault returns the creator's vault-role ledger to the creator, not to the LPs.
    h.ok(await h.send([await h.sdk.landVaultIx(pubId)], [h.admin]));
    const le = await h.fetchEvent(pubId);
    expect(big(le.creatorBal[0])).to.equal(20_000n * USD);
    h.ok(await h.send([await h.sdk.claimFeesIx(creator.publicKey, pubId)], [creator]));
    expect(await h.usdc(creator.publicKey)).to.equal(30_000n * USD);
    expect(big((await h.sdk.vault()).freeUsdc)).to.equal(free0);
    await h.checkGlobal(ids);
    // Public creators cannot over-allocate.
    const greedy = await h.trader(100_000n * USD);
    let failed = false;
    try {
      await h.createEvent({ kind: 1, assets: [0], creator: greedy, alloc: 60_000n * USD });
    } catch (e: any) {
      failed = String(e.message).includes("AllocTooLarge");
    }
    expect(failed).to.equal(true);
    // The keeper (rolling oracle events) creates vault-funded events without a bond, within its limits.
    const bonds = big((await h.sdk.vault()).bondsHeld);
    // Its at-the-money check reads the cached oracle price, so refresh it first.
    h.setPrice(0, 150);
    h.ok(await h.send([await h.sdk.sampleIx(0)], [h.admin]));
    const kId = await h.createEvent({ kind: 0, assets: [1], condAsset: 0, condThreshold: 150n * USD, creator: h.keeper, alloc: 60_000n * USD, l0: 20_000n * USD, resolveIn: HOUR, closeIn: HOUR });
    ids.push(kId);
    expect(big((await h.sdk.vault()).bondsHeld)).to.equal(bonds);
    expect((await h.fetchEvent(kId)).creator.toBase58()).to.equal(h.keeper.publicKey.toBase58());
    await h.checkGlobal(ids);
  });

  it("LP withdraws against free USDC at book value", async () => {
    const v0 = await h.sdk.vault();
    const lp = await h.sdk.lp(h.admin.publicKey);
    const shares = big(lp!.shares) / 10n;
    const book = big(v0.freeUsdc) + big(v0.allocated) + big(v0.pendingPnl);
    const expected = (shares * book) / big(v0.totalShares);
    const w0 = await h.usdc(h.admin.publicKey);
    h.ok(await h.send([await h.sdk.vaultWithdrawIx(h.admin.publicKey, shares)], [h.admin]));
    expect(await h.usdc(h.admin.publicKey)).to.equal(w0 + expected);
    await h.checkGlobal(ids);
  });
});

describe("hostile accounts", () => {
  let h: Harness;
  let id: bigint;
  let eve: Keypair;

  before(async () => {
    h = await Harness.create({ manualOracle: true });
    await h.seedVault();
    id = await h.createEvent({ assets: [0, 1] });
    eve = await h.trader();
    await h.openAndSplit(eve, id, 1_000n * USD);
  });

  it("rejects a token account of the wrong mint", async () => {
    const fake = await h.createMint(TOKEN_2022_PROGRAM_ID, h.admin.publicKey);
    const fakeAta = await h.mintTo(eve.publicKey, 1_000n * USD, fake, TOKEN_2022_PROGRAM_ID);
    const r = await h.send([await h.sdk.splitIx(eve.publicKey, id, 10n * USD, fakeAta)], [eve]);
    expect(r.ok).to.equal(false);
    h.fails(r, "ConstraintTokenMint");
    // The fake mint in the usdc_mint slot, with a matching token account: rejected by name.
    const ix = await h.sdk.splitIx(eve.publicKey, id, 10n * USD, fakeAta);
    const keys = ix.keys.map((k) => (k.pubkey.equals(h.mint) ? { ...k, pubkey: fake } : k));
    h.fails(await h.send([{ ...ix, keys } as any], [eve]), "WrongMint");
  });

  it("rejects a mismatched event, escrow or account PDA", async () => {
    // Reality's escrow passed with this event.
    const ix = await h.sdk.splitIx(eve.publicKey, id, 10n * USD);
    const escrow = h.sdk.escrowPda(id);
    const keys = ix.keys.map((k) => (k.pubkey.equals(escrow) ? { ...k, pubkey: h.sdk.escrowPda(0n) } : k));
    h.fails(await h.send([{ ...ix, keys } as any], [eve]), "WrongEscrow");
    // This event's account used against Reality.
    const ix2 = await h.sdk.splitIx(eve.publicKey, 0n, 10n * USD);
    const keys2 = ix2.keys.map((k) => (k.pubkey.equals(h.sdk.accountPda(0n, eve.publicKey)) ? { ...k, pubkey: h.sdk.accountPda(id, eve.publicKey) } : k));
    h.fails(await h.send([{ ...ix2, keys: keys2 } as any], [eve]), "ConstraintSeeds");
    // Someone else's account.
    const mallory = await h.trader();
    await h.openAndSplit(mallory, id, 0n);
    const ix3 = await h.sdk.mergeIx(mallory.publicKey, id, 10n * USD);
    const keys3 = ix3.keys.map((k) => (k.pubkey.equals(h.sdk.accountPda(id, mallory.publicKey)) ? { ...k, pubkey: h.sdk.accountPda(id, eve.publicKey) } : k));
    h.fails(await h.send([{ ...ix3, keys: keys3 } as any], [mallory]), "ConstraintSeeds");
  });

  it("rejects bad price accounts", async () => {
    // Oracles in the wrong order.
    const ix = await h.sdk.tradeIx(eve.publicKey, id, { world: 0, marketIdx: 0, sizeDelta: SOL, maxSlippageBps: 500 });
    const n = ix.keys.length;
    const swapped = [...ix.keys.slice(0, n - 4), ix.keys[n - 2], ix.keys[n - 1], ix.keys[n - 4], ix.keys[n - 3]];
    h.fails(await h.send([{ ...ix, keys: swapped } as any], [eve]), "OracleMismatch");
    // A Pyth account for another feed in SOL's slot.
    const keys2 = ix.keys.map((k) => (k.pubkey.equals(h.pyth[0]) ? { ...k, pubkey: h.pyth[1] } : k));
    h.fails(await h.send([{ ...ix, keys: keys2 } as any], [eve]), "PythAccountMismatch");
    // Partially verified update.
    h.setPrice(0, 150, h.now, { partial: true });
    h.fails(await h.trade(eve, id, 0, 0, SOL), "PythNotVerified");
    // Wrong feed id inside the right account.
    h.setPrice(0, 150, h.now, { feedHex: "11".repeat(32) });
    h.fails(await h.trade(eve, id, 0, 0, SOL), "PythFeedMismatch");
    // Not owned by the Pyth receiver.
    h.setPrice(0, 150, h.now, { owner: Keypair.generate().publicKey });
    h.fails(await h.trade(eve, id, 0, 0, SOL), "PythNotPriceUpdate");
    h.setPrice(0, 150);
    h.ok(await h.trade(eve, id, 0, 0, SOL));
    // Missing price accounts.
    const ix4 = await h.sdk.tradeIx(eve.publicKey, id, { world: 0, marketIdx: 0, sizeDelta: SOL, maxSlippageBps: 500 });
    h.fails(await h.send([{ ...ix4, keys: ix4.keys.slice(0, ix4.keys.length - 2) } as any], [eve]), "MissingPriceAccounts");
  });

  it("only the keeper or admin posts prices, and only to manual oracles", async () => {
    h.fails(await h.send([await h.sdk.postPriceIx({ signer: h.keeper.publicKey, assetId: 2, price: 3_100n * USD, conf: 0, ts: h.now })], [h.keeper]), "ManualOracleDisabled");
    h.ok(await h.send([await h.sdk.setOracleIx({ admin: h.admin.publicKey, assetId: 2, source: 1, feedIdHex: "00".repeat(32), pythAccount: h.pyth[2] })], [h.admin]));
    await h.advance(5);
    h.fails(await h.send([await h.sdk.postPriceIx({ signer: eve.publicKey, assetId: 2, price: 3_100n * USD, conf: 0, ts: h.now })], [eve]), "NotKeeper");
    h.fails(await h.send([await h.sdk.postPriceIx({ signer: h.keeper.publicKey, assetId: 2, price: 3_100n * USD, conf: 0, ts: h.now + 60 })], [h.keeper]), "BadPriceTimestamp");
    const r = h.ok(await h.send([await h.sdk.postPriceIx({ signer: h.keeper.publicKey, assetId: 2, price: 3_100n * USD, conf: 0, ts: h.now })], [h.keeper]));
    expect(big(h.event(r, "PricePosted").price)).to.equal(3_100n * USD);
    const o = await h.sdk.oracle(2);
    expect(big(o.price)).to.equal(3_100n * USD);
    // Non-admins cannot change params or oracles.
    const p = paramsFromConfig(await h.sdk.config(true));
    h.fails(await h.send([await h.sdk.setParamsIx(eve.publicKey, { ...p, paused: true })], [eve]), "NotAdmin");
    h.fails(await h.send([await h.sdk.setOracleIx({ admin: eve.publicKey, assetId: 0, source: 1, feedIdHex: "00".repeat(32), pythAccount: h.pyth[0] })], [eve]), "NotAdmin");
  });

  it("pausing blocks new risk but not risk reduction", async () => {
    const p = paramsFromConfig(await h.sdk.config(true));
    h.ok(await h.send([await h.sdk.setParamsIx(h.admin.publicKey, { ...p, paused: true })], [h.admin]));
    await h.advance(1);
    h.fails(await h.trade(eve, id, 0, 0, SOL), "Paused");
    h.ok(await h.trade(eve, id, 0, 0, -SOL));
    h.ok(await h.send([await h.sdk.setParamsIx(h.admin.publicKey, { ...p, paused: false })], [h.admin]));
    h.fails(await h.send([await h.sdk.setParamsIx(h.admin.publicKey, { ...p, feeVaultPct: 80 })], [h.admin]), "BadFeeSplit");
  });
});
