// Shared Bankrun harness for the If Only program tests.
//
// Every test file starts its own bank with the prebuilt program in tests/fixtures/if_only.so.
// Pyth prices are fake PriceUpdateV2 accounts written with setAccount (owned by the receiver
// program), so tests control prices and publish times. Instructions are built with the SDK.
import * as anchor from "@coral-xyz/anchor";
import { BorshCoder, EventParser, Program } from "@coral-xyz/anchor";
import { BankrunProvider } from "anchor-bankrun";
import { Clock, ProgramTestContext, start } from "solana-bankrun";
import { Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction, TransactionInstruction, ComputeBudgetProgram } from "@solana/web3.js";
import {
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  getMintLen,
  createInitializeMintInstruction,
  createAssociatedTokenAccountIdempotentInstruction,
  createMintToInstruction,
  getAssociatedTokenAddressSync,
  unpackAccount,
} from "@solana/spl-token";
import { expect } from "chai";
import idl from "../../sdk/idl/if_only.json";
import { IfOnlyClient, EventAccount, WorldAccount } from "../../sdk/src/client";
import { PYTH_RECEIVER, PYTH_DEVNET, REALITY_ID } from "../../sdk/src/pda";

export const USD = 1_000_000n;
export const HOUR = 3_600;
export const T0 = 1_800_000_000;
export const PRICE_DISC = Buffer.from([34, 241, 35, 99, 157, 126, 244, 205]);
export const SYMBOLS = ["SOL", "BTC", "ETH"] as const;
export const START_PRICES = [150, 60_000, 3_000];
/** Skew scales (asset 6dp): a $50k trade moves the premium about 0.2%. */
export const SKEW_SCALES = [166_666n * USD, 416n * USD, 8_333n * USD];

export type SendResult = { ok: boolean; err: string | null; logs: string[]; cu: bigint };

/** mulberry32: a small seeded PRNG so property tests are reproducible. */
export function prng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1)),
    chance: (p: number) => next() < p,
    pick: <T>(xs: T[]) => xs[Math.floor(next() * xs.length)],
  };
}

const big = (v: any): bigint => BigInt(v.toString());

export class Harness {
  ctx!: ProgramTestContext;
  provider!: BankrunProvider;
  program!: Program<any>;
  sdk!: IfOnlyClient;
  coder!: BorshCoder;
  admin = Keypair.generate();
  keeper = Keypair.generate();
  protocol = Keypair.generate();
  mint!: PublicKey;
  now = 0;
  private slot = 1n;
  /** Fake Pyth accounts per asset. */
  pyth: PublicKey[] = [];
  prices: number[] = [...START_PRICES];
  /** Total USDC minted to anyone (for the global conservation check). */
  minted = 0n;
  /** Every wallet that ever got USDC. */
  holders = new Set<string>();

  static async create(o: { manualOracle?: boolean } = {}): Promise<Harness> {
    const h = new Harness();
    const programId = new PublicKey((idl as any).address);
    h.ctx = await start(
      [{ name: "if_only", programId }],
      [h.admin, h.keeper, h.protocol].map((k) => ({
        address: k.publicKey,
        info: { lamports: 1_000 * LAMPORTS_PER_SOL, data: Buffer.alloc(0), owner: SystemProgram.programId, executable: false },
      })),
    );
    h.provider = new BankrunProvider(h.ctx, new anchor.Wallet(h.admin));
    anchor.setProvider(h.provider);
    h.program = new Program(idl as any, h.provider);
    h.sdk = new IfOnlyClient(h.program as any);
    h.coder = new BorshCoder(idl as any);
    await h.setTime(T0);
    h.pyth = SYMBOLS.map(() => Keypair.generate().publicKey);
    for (let a = 0; a < 3; a++) h.setPrice(a, h.prices[a]);
    h.sdk.setPythAccounts({ 0: h.pyth[0], 1: h.pyth[1], 2: h.pyth[2] });
    h.mint = await h.createMint(TOKEN_2022_PROGRAM_ID);
    h.ok(
      await h.send(
        [
          await h.sdk.initConfigIx({
            admin: h.admin.publicKey,
            usdcMint: h.mint,
            keeper: h.keeper.publicKey,
            protocol: h.protocol.publicKey,
            bondUsdc: 100n * USD,
            maxAllocPublic: 50_000n * USD,
            allowManualOracle: !!o.manualOracle,
          }),
        ],
        [h.admin],
      ),
    );
    for (let a = 0; a < 3; a++) {
      h.ok(
        await h.send(
          [
            await h.sdk.initOracleIx({
              admin: h.admin.publicKey,
              assetId: a,
              symbol: SYMBOLS[a],
              feedIdHex: PYTH_DEVNET[SYMBOLS[a]].feedId,
              source: 0,
              pythAccount: h.pyth[a],
            }),
          ],
          [h.admin],
        ),
      );
    }
    return h;
  }

  get programId() {
    return this.program.programId;
  }

  // ---------------------------------------------------------------- clock and prices

  async setTime(ts: number) {
    this.slot += 1n;
    this.ctx.warpToSlot(this.slot);
    const c = await this.ctx.banksClient.getClock();
    this.ctx.setClock(new Clock(this.slot, c.epochStartTimestamp, c.epoch, c.leaderScheduleEpoch, BigInt(ts)));
    this.now = ts;
  }

  /** Advances the clock and republishes every Pyth price at the new time. */
  async advance(secs: number) {
    await this.setTime(this.now + secs);
    for (let a = 0; a < 3; a++) this.setPrice(a, this.prices[a]);
  }

  /** Writes a fake PriceUpdateV2 (Full verification, expo −8) for an asset. */
  setPrice(asset: number, usd: number, publishTs = this.now, o: { partial?: boolean; feedHex?: string; owner?: PublicKey; confBps?: number } = {}) {
    this.prices[asset] = usd;
    this.ctx.setAccount(this.pyth[asset], {
      lamports: 1_000_000_000,
      data: pythData(o.feedHex ?? PYTH_DEVNET[SYMBOLS[asset]].feedId, BigInt(Math.round(usd * 1e8)), publishTs, o.partial, publishTs - 1, o.confBps),
      owner: o.owner ?? PYTH_RECEIVER,
      executable: false,
    });
  }

  /**
   * A standalone PriceUpdateV2 account (as posted through the Pyth receiver), e.g. the first update at or
   * after an event's resolve_ts for resolve_oracle. Returns its address.
   */
  priceUpdate(asset: number, usd: number, publishTs: number, prevTs: number, o: { partial?: boolean; feedHex?: string; owner?: PublicKey } = {}): PublicKey {
    const k = Keypair.generate().publicKey;
    this.ctx.setAccount(k, {
      lamports: 1_000_000_000,
      data: pythData(o.feedHex ?? PYTH_DEVNET[SYMBOLS[asset]].feedId, BigInt(Math.round(usd * 1e8)), publishTs, o.partial, prevTs),
      owner: o.owner ?? PYTH_RECEIVER,
      executable: false,
    });
    return k;
  }

  /** Allowlists a manual resolver (set_guards; other guards at their defaults). */
  async allowResolver(resolver: PublicKey) {
    this.ok(
      await this.send(
        [await this.sdk.setGuardsIx(this.admin.publicKey, { maxStalenessRisk: 0, maxConfBps: 0, maxAllocKeeper: 0, resolverAllow: resolver })],
        [this.admin],
      ),
    );
  }

  /** Resolves an oracle event from a fresh "first update after resolve_ts" at `usd`. */
  async resolveOracleAt(id: bigint | number, usd: number) {
    const e = await this.fetchEvent(id);
    const R = Number(big(e.resolveTs));
    if (this.now < R + 1) await this.setTime(R + 1);
    const pu = this.priceUpdate(e.condAsset, usd, R, R - 1);
    return this.send([await this.sdk.resolveOracleIx(id, pu)], [this.admin]);
  }

  /** The price the program will read for an asset (6dp). */
  price6(asset: number): bigint {
    return BigInt(Math.round(this.prices[asset] * 1e8)) / 100n;
  }

  // ---------------------------------------------------------------- wallets and tokens

  wallet(sol = 10): Keypair {
    const k = Keypair.generate();
    this.ctx.setAccount(k.publicKey, { lamports: sol * LAMPORTS_PER_SOL, data: Buffer.alloc(0), owner: SystemProgram.programId, executable: false });
    return k;
  }

  async createMint(programId: PublicKey, authority = this.admin.publicKey): Promise<PublicKey> {
    const kp = Keypair.generate();
    const len = getMintLen([]);
    const rent = (await this.ctx.banksClient.getRent()).minimumBalance(BigInt(len));
    this.ok(
      await this.send(
        [
          SystemProgram.createAccount({ fromPubkey: this.admin.publicKey, newAccountPubkey: kp.publicKey, space: len, lamports: Number(rent), programId }),
          createInitializeMintInstruction(kp.publicKey, 6, authority, null, programId),
        ],
        [this.admin, kp],
      ),
    );
    return kp.publicKey;
  }

  ata(owner: PublicKey, mint = this.mint, tp = TOKEN_2022_PROGRAM_ID) {
    return getAssociatedTokenAddressSync(mint, owner, true, tp);
  }

  async mintTo(owner: PublicKey, amount: bigint, mint = this.mint, tp = TOKEN_2022_PROGRAM_ID) {
    const ata = this.ata(owner, mint, tp);
    this.ok(
      await this.send(
        [
          createAssociatedTokenAccountIdempotentInstruction(this.admin.publicKey, ata, owner, mint, tp),
          createMintToInstruction(mint, ata, this.admin.publicKey, amount, [], tp),
        ],
        [this.admin],
      ),
    );
    if (mint.equals(this.mint)) {
      this.minted += amount;
      this.holders.add(owner.toBase58());
    }
    return ata;
  }

  async tokenAmount(addr: PublicKey, tp = TOKEN_2022_PROGRAM_ID): Promise<bigint> {
    const acc = await this.ctx.banksClient.getAccount(addr);
    if (!acc) return 0n;
    return unpackAccount(addr, { ...acc, data: Buffer.from(acc.data) } as any, tp).amount;
  }
  usdc(owner: PublicKey) {
    return this.tokenAmount(this.ata(owner));
  }

  /** A wallet with SOL and `usdc` test USDC in its ATA. */
  async trader(usdc = 100_000n * USD): Promise<Keypair> {
    const k = this.wallet();
    await this.mintTo(k.publicKey, usdc);
    return k;
  }

  // ---------------------------------------------------------------- transactions

  async send(ixs: TransactionInstruction[], signers: Keypair[], cu = 1_400_000): Promise<SendResult> {
    await this.setTime(this.now);
    const tx = new Transaction();
    tx.recentBlockhash = (await this.ctx.banksClient.getLatestBlockhash())![0];
    tx.feePayer = signers[0].publicKey;
    tx.add(ComputeBudgetProgram.setComputeUnitLimit({ units: cu }), ...ixs);
    tx.sign(...signers);
    const res = await this.ctx.banksClient.tryProcessTransaction(tx);
    const logs = res.meta?.logMessages ?? [];
    return { ok: res.result === null, err: res.result, logs, cu: res.meta?.computeUnitsConsumed ?? 0n };
  }

  ok(r: SendResult): SendResult {
    if (!r.ok) throw new Error(`transaction failed: ${r.err}\n${r.logs.join("\n")}`);
    return r;
  }

  /** Asserts failure with `code` (error name or message fragment) in the error or logs. */
  fails(r: SendResult, code: string) {
    expect(r.ok, `expected ${code}, but the transaction succeeded`).to.equal(false);
    expect(`${r.err}\n${r.logs.join("\n")}`).to.contain(code);
  }

  events(r: SendResult) {
    const parser = new EventParser(this.programId, this.coder);
    return [...parser.parseLogs(r.logs)];
  }
  event(r: SendResult, name: string): any {
    const e = this.events(r).find((x) => x.name === name);
    if (!e) throw new Error(`no ${name} event`);
    // Event fields come back with their IDL (snake_case) names; tests use camelCase.
    const out: any = {};
    for (const [k, v] of Object.entries(e.data)) out[k.replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase())] = v;
    return out;
  }

  // ---------------------------------------------------------------- protocol setup

  async fetchEvent(id: bigint | number): Promise<EventAccount> {
    return (await this.sdk.event(id)) as any;
  }
  async fetchAcct(id: bigint | number, owner: PublicKey): Promise<WorldAccount | null> {
    // anchor-bankrun throws (instead of returning null) for missing accounts.
    try {
      return (await this.sdk.worldAccount(id, owner)) as any;
    } catch (e: any) {
      if (String(e?.message ?? e).includes("Could not find")) return null;
      throw e;
    }
  }

  /** LP deposit + Reality with SOL/BTC/ETH. */
  async seedVault(lpUsdc = 2_000_000n * USD, realityAlloc = 500_000n * USD) {
    await this.mintTo(this.admin.publicKey, lpUsdc);
    this.ok(await this.send([await this.sdk.vaultDepositIx(this.admin.publicKey, lpUsdc)], [this.admin]));
    this.ok(
      await this.send(
        [
          await this.sdk.createRealityIx(this.admin.publicKey, {
            question: "Reality",
            markets: [0, 1, 2].map((a) => ({ assetId: a, skewScale: SKEW_SCALES[a] })),
            alloc: realityAlloc,
          }),
        ],
        [this.admin],
      ),
    );
  }

  async createEvent(o: {
    kind?: number;
    assets?: number[];
    alloc?: bigint;
    p0?: number;
    l0?: bigint;
    closeIn?: number;
    resolveIn?: number;
    condAsset?: number;
    condCmp?: number;
    condThreshold?: bigint;
    resolver?: PublicKey;
    creator?: Keypair;
  } = {}): Promise<bigint> {
    const creator = o.creator ?? this.admin;
    const assets = o.assets ?? [0, 1];
    const { ix, eventId } = await this.sdk.createEventIx(creator.publicKey, {
      question: "Will it happen?",
      category: 1,
      sourceUrl: "https://example.com",
      kind: o.kind ?? 1,
      condAsset: o.condAsset ?? 1,
      condCmp: o.condCmp ?? 0,
      condThreshold: o.condThreshold ?? 61_000n * USD,
      resolver: o.resolver ?? this.admin.publicKey,
      closeTs: this.now + (o.closeIn ?? 2 * HOUR),
      resolveTs: this.now + (o.resolveIn ?? 2 * HOUR),
      markets: assets.map((a) => ({ assetId: a, skewScale: SKEW_SCALES[a] })),
      alloc: o.alloc ?? 200_000n * USD,
      p0: o.p0 ?? 500_000,
      l0: o.l0 ?? 100_000n * USD,
    });
    this.ok(await this.send([ix], [creator]));
    return eventId;
  }

  async openAndSplit(k: Keypair, id: bigint | number, usdc: bigint) {
    const ixs = [];
    if (!(await this.fetchAcct(id, k.publicKey))) ixs.push(await this.sdk.openAccountIx(k.publicKey, id));
    if (usdc > 0n) ixs.push(await this.sdk.splitIx(k.publicKey, id, usdc));
    return this.ok(await this.send(ixs, [k]));
  }

  async trade(k: Keypair, id: bigint | number, world: 0 | 1, m: number, size: bigint, slip = 500) {
    return this.send([await this.sdk.tradeIx(k.publicKey, id, { world, marketIdx: m, sizeDelta: size, maxSlippageBps: slip })], [k]);
  }

  async swap(k: Keypair, id: bigint | number, dir: 0 | 1, amount: bigint, minOut = 0n) {
    return this.send([await this.sdk.swapIx(k.publicKey, id, dir, amount, minOut)], [k]);
  }

  // ---------------------------------------------------------------- invariants

  /**
   * Per-world ledger conservation for an event: for each live world,
   * escrow == Σ bal + vault + protocol + creator + pool reserve. Also total_split == escrow.
   */
  async checkEvent(id: bigint | number, owners: PublicKey[]) {
    const e = await this.fetchEvent(id);
    const escrow = await this.tokenAmount(this.sdk.escrowPda(id));
    expect(big(e.totalSplit), `event ${id} total_split vs escrow`).to.equal(escrow);
    const worlds = e.status === 0 ? [0, 1] : e.status === 1 ? [e.outcome] : [];
    for (const w of worlds) {
      let sum = big(e.vaultBal[w]) + big(e.protocolBal[w]) + big(e.creatorBal[w]);
      sum += w === 0 ? big(e.poolX) : big(e.poolY);
      for (const o of owners) {
        const a = await this.fetchAcct(id, o);
        if (a && !(e.status === 1 && a.landed)) sum += big(a.bal[w]);
      }
      expect(sum, `event ${id} world ${w}: ledger sum vs escrow`).to.equal(escrow);
      expect(big(e.vaultBal[w]) >= 0n, `vault_bal[${w}] >= 0`).to.equal(true);
    }
    // Σ size == oi_long − oi_short (v4: the skew can also hold the vault backstop's position from
    // liquidations, skew − Σ size), and entry_sum == Σ size·entry.
    for (let m = 0; m < e.nMarkets; m++) {
      for (const w of [0, 1]) {
        let s = 0n;
        let lo = 0n;
        let es = 0n;
        for (const o of owners) {
          const a = await this.fetchAcct(id, o);
          if (!a) continue;
          const z = big(a.pos[w][m].size);
          s += z;
          if (z > 0n) lo += z;
          es += z * big(a.pos[w][m].entry);
        }
        const mw = e.markets[m].worlds[w];
        expect(big(mw.oiLong) - big(mw.oiShort), `net size ${id}/${w}/${m}`).to.equal(s);
        expect(big(mw.oiLong), `oi_long ${id}/${w}/${m}`).to.equal(lo);
        expect(big(mw.entrySum), `entry_sum ${id}/${w}/${m}`).to.equal(es);
      }
    }
    return e;
  }

  /** Σ escrows + vault_usdc == USDC minted − USDC still in wallets. */
  async checkGlobal(eventIds: (bigint | number)[]) {
    let inProgram = await this.tokenAmount(this.sdk.vaultUsdcPda());
    for (const id of [REALITY_ID, ...eventIds.map(BigInt)]) inProgram += await this.tokenAmount(this.sdk.escrowPda(id));
    let inWallets = 0n;
    for (const h of this.holders) inWallets += await this.usdc(new PublicKey(h));
    expect(inProgram, "program USDC == minted − wallets").to.equal(this.minted - inWallets);
    const v = await this.sdk.vault();
    expect(await this.tokenAmount(this.sdk.vaultUsdcPda()), "vault_usdc == free + bonds").to.equal(big(v.freeUsdc) + big(v.bondsHeld));
  }
}

/** PriceUpdateV2 bytes: disc, write_authority, Full, price_message, posted_slot. */
export function pythData(feedHex: string, price: bigint, publishTs: number, partial = false, prevTs = publishTs - 1, confBps = 10): Buffer {
  const parts: Buffer[] = [PRICE_DISC, Buffer.alloc(32)];
  parts.push(partial ? Buffer.from([0, 5]) : Buffer.from([1]));
  parts.push(Buffer.from(feedHex, "hex"));
  const b = Buffer.alloc(8 + 8 + 4 + 8 + 8 + 8 + 8 + 8);
  let o = 0;
  b.writeBigInt64LE(price, o); o += 8;
  b.writeBigUInt64LE((price * BigInt(confBps)) / 10_000n, o); o += 8;
  b.writeInt32LE(-8, o); o += 4;
  b.writeBigInt64LE(BigInt(publishTs), o); o += 8;
  b.writeBigInt64LE(BigInt(prevTs), o); o += 8;
  b.writeBigInt64LE(price, o); o += 8;
  b.writeBigUInt64LE(price / 1000n, o); o += 8;
  b.writeBigUInt64LE(1n, o); o += 8;
  parts.push(b);
  return Buffer.concat(parts);
}

export { TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID };
