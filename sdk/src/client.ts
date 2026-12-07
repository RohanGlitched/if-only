import * as anchor from "@coral-xyz/anchor";
import { BN, Program, IdlAccounts, IdlTypes } from "@coral-xyz/anchor";
import { AccountMeta, ComputeBudgetProgram, Connection, Keypair, PublicKey, TransactionInstruction } from "@solana/web3.js";
import { getAssociatedTokenAddressSync, TOKEN_2022_PROGRAM_ID } from "@solana/spl-token";
import idl from "../idl/if_only.json";
import type { IfOnly } from "../idl/if_only";
import {
  accountPda,
  configPda,
  escrowPda,
  eventPda,
  lpPda,
  oraclePda,
  PROGRAM_ID,
  REALITY_ID,
  vaultPda,
  vaultUsdcPda,
} from "./pda";

export type { IfOnly };
export type ConfigAccount = IdlAccounts<IfOnly>["config"];
export type VaultAccount = IdlAccounts<IfOnly>["vault"];
export type OracleAccount = IdlAccounts<IfOnly>["oracle"];
export type EventAccount = IdlAccounts<IfOnly>["event"];
export type WorldAccount = IdlAccounts<IfOnly>["worldAccount"];
export type LpPositionAccount = IdlAccounts<IfOnly>["lpPosition"];
export type CreateEventArgs = IdlTypes<IfOnly>["createEventArgs"];
export type ParamsArgs = IdlTypes<IfOnly>["paramsArgs"];
export type GuardsArgs = IdlTypes<IfOnly>["guardsArgs"];
export type MarketArgs = IdlTypes<IfOnly>["marketArgs"];

type Num = number | bigint | BN;
const bn = (v: Num) => (BN.isBN(v) ? (v as BN) : new BN(v.toString()));
const big = (v: any): bigint => BigInt(v.toString());

/** Decodes a fixed-size, zero-padded UTF-8 byte array (question, source_url, symbol). */
export function decodeText(bytes: number[] | Uint8Array): string {
  const b = Buffer.from(bytes as any);
  const end = b.indexOf(0);
  return b.subarray(0, end < 0 ? b.length : end).toString("utf8");
}

/** Read-only wallet for clients that only fetch and build instructions. */
class ReadonlyWallet {
  publicKey = Keypair.generate().publicKey;
  async signTransaction<T>(tx: T): Promise<T> {
    throw new Error("read-only wallet");
  }
  async signAllTransactions<T>(txs: T[]): Promise<T[]> {
    throw new Error("read-only wallet");
  }
}

/** A wrapper around the Anchor program with PDA-aware fetchers and instruction builders. */
export class IfOnlyClient {
  readonly program: Program<IfOnly>;
  private cfgCache: ConfigAccount | null = null;
  /** asset id → Pyth account, filled by loadOracles() or setPythAccounts(). */
  pyth = new Map<number, PublicKey>();

  constructor(program: Program<IfOnly>) {
    this.program = program;
  }

  /** Builds a client from a connection. Pass a wallet (anchor.Wallet or adapter) to send transactions through the provider. */
  static connect(connection: Connection, wallet?: any, programId: PublicKey = PROGRAM_ID): IfOnlyClient {
    const provider = new anchor.AnchorProvider(connection, wallet ?? (new ReadonlyWallet() as any), { commitment: "confirmed" });
    const i = { ...(idl as any), address: programId.toBase58() };
    return new IfOnlyClient(new Program<IfOnly>(i as IfOnly, provider));
  }

  get programId() {
    return this.program.programId;
  }

  // ---------------------------------------------------------------- decoders

  /** Decodes raw account data, e.g. from a websocket subscription. name: "config" | "vault" | "oracle" | "event" | "worldAccount" | "lpPosition". */
  decodeAccount<N extends "config" | "vault" | "oracle" | "event" | "worldAccount" | "lpPosition">(name: N, data: Buffer): IdlAccounts<IfOnly>[N] {
    return this.program.coder.accounts.decode(name, data);
  }

  /**
   * Program events from transaction logs, with camelCase field names.
   * Names: Traded, Swapped, Split, Merged, Liquidated, Resolved, Landed, VaultLanded, EventCreated,
   * AccountOpened, AccountClosed, PricePosted, VaultDeposited, VaultWithdrawn, VaultAllocated, FeesClaimed,
   * BondClaimed, BondSlashed, ConfigUpdated, OracleUpdated.
   */
  parseEvents(logs: string[]): { name: string; data: Record<string, any> }[] {
    const parser = new anchor.EventParser(this.programId, new anchor.BorshCoder(this.program.idl as any));
    const out: { name: string; data: Record<string, any> }[] = [];
    for (const e of parser.parseLogs(logs)) {
      const data: Record<string, any> = {};
      for (const [k, v] of Object.entries(e.data)) data[k.replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase())] = v;
      out.push({ name: e.name, data });
    }
    return out;
  }

  // ---------------------------------------------------------------- PDAs

  configPda() { return configPda(this.programId); }
  vaultPda() { return vaultPda(this.programId); }
  vaultUsdcPda() { return vaultUsdcPda(this.programId); }
  oraclePda(assetId: number) { return oraclePda(assetId, this.programId); }
  eventPda(eventId: Num) { return eventPda(big(eventId), this.programId); }
  escrowPda(eventId: Num) { return escrowPda(big(eventId), this.programId); }
  accountPda(eventId: Num, owner: PublicKey) { return accountPda(big(eventId), owner, this.programId); }
  lpPda(owner: PublicKey) { return lpPda(owner, this.programId); }

  // ---------------------------------------------------------------- fetchers

  async config(refresh = false): Promise<ConfigAccount> {
    if (!this.cfgCache || refresh) this.cfgCache = await this.program.account.config.fetch(this.configPda());
    return this.cfgCache;
  }
  vault() { return this.program.account.vault.fetch(this.vaultPda()); }
  oracle(assetId: number) { return this.program.account.oracle.fetch(this.oraclePda(assetId)); }
  event(eventId: Num) { return this.program.account.event.fetch(this.eventPda(eventId)); }
  eventOrNull(eventId: Num) { return this.program.account.event.fetchNullable(this.eventPda(eventId)); }
  worldAccount(eventId: Num, owner: PublicKey) { return this.program.account.worldAccount.fetchNullable(this.accountPda(eventId, owner)); }
  lp(owner: PublicKey) { return this.program.account.lpPosition.fetchNullable(this.lpPda(owner)); }
  allEvents() { return this.program.account.event.all(); }
  allOracles() { return this.program.account.oracle.all(); }

  /** All WorldAccounts of an event (memcmp on event_id at offset 8 + 1 + 1 + 32). */
  accountsForEvent(eventId: Num) {
    return this.program.account.worldAccount.all([{ memcmp: { offset: 42, bytes: anchor.utils.bytes.bs58.encode(bn(eventId).toArrayLike(Buffer, "le", 8)) } }]);
  }
  /** All WorldAccounts of an owner (memcmp on owner at offset 10). */
  accountsOf(owner: PublicKey) {
    return this.program.account.worldAccount.all([{ memcmp: { offset: 10, bytes: owner.toBase58() } }]);
  }

  /** Fetches the three oracles and caches their Pyth accounts for priceAccounts(). */
  async loadOracles() {
    const all = await this.allOracles();
    for (const o of all) this.pyth.set(o.account.assetId, o.account.pythAccount);
    return all;
  }
  setPythAccounts(map: Record<number, PublicKey>) {
    for (const [k, v] of Object.entries(map)) this.pyth.set(Number(k), v);
  }

  /**
   * Remaining accounts the program needs for prices: [oracle, pyth] per event market, in order.
   * writable: true lets the program cache the price and sample history; false reads without a write lock.
   */
  async priceAccounts(event: { nMarkets: number; markets: { assetId: number }[] }, writable = true): Promise<AccountMeta[]> {
    const metas: AccountMeta[] = [];
    for (let m = 0; m < event.nMarkets; m++) {
      const a = event.markets[m].assetId;
      if (!this.pyth.has(a)) await this.loadOracles();
      const p = this.pyth.get(a);
      if (!p) throw new Error(`no oracle for asset ${a}`);
      metas.push({ pubkey: this.oraclePda(a), isSigner: false, isWritable: writable });
      metas.push({ pubkey: p, isSigner: false, isWritable: false });
    }
    return metas;
  }

  /** The owner's USDC associated token account. */
  async usdcAta(owner: PublicKey) {
    const c = await this.config();
    return getAssociatedTokenAddressSync(c.usdcMint, owner, true, c.tokenProgram);
  }

  private async tokenAccounts() {
    const c = await this.config();
    return { usdcMint: c.usdcMint, tokenProgram: c.tokenProgram, vaultUsdc: c.vaultUsdc };
  }

  private async ev(eventId: Num, event?: EventAccount) {
    return event ?? (await this.event(eventId));
  }

  // ---------------------------------------------------------------- admin

  async initConfigIx(p: {
    admin: PublicKey;
    usdcMint: PublicKey;
    keeper: PublicKey;
    protocol: PublicKey;
    bondUsdc: Num;
    maxAllocPublic: Num;
    allowManualOracle: boolean;
    tokenProgram?: PublicKey;
  }): Promise<TransactionInstruction> {
    return this.program.methods
      .initConfig({
        keeper: p.keeper,
        protocol: p.protocol,
        bondUsdc: bn(p.bondUsdc),
        maxAllocPublic: bn(p.maxAllocPublic),
        allowManualOracle: p.allowManualOracle,
      })
      .accountsPartial({
        admin: p.admin,
        config: this.configPda(),
        vault: this.vaultPda(),
        usdcMint: p.usdcMint,
        vaultUsdc: this.vaultUsdcPda(),
        tokenProgram: p.tokenProgram ?? TOKEN_2022_PROGRAM_ID,
      })
      .instruction();
  }

  /** Full parameter set; start from paramsFromConfig(await config()) and change fields. */
  async setParamsIx(admin: PublicKey, args: ParamsArgs) {
    return this.program.methods.setParams(args).accountsPartial({ admin, config: this.configPda() }).instruction();
  }

  /**
   * v2/v3 guards. Zero values mean the defaults (120 s, 200 bps, 60,000 USDC); resolverAllow default = none.
   * v3: minFreeBps (vault free-USDC floor, bps of book), swapFeeRampPct + swapFeeMaxBps (swap fee rising to
   * resolution) and swapCutoffMin (seconds); all 0 = off. set_guards writes every field: start from guardsFromConfig().
   */
  async setGuardsIx(
    admin: PublicKey,
    args: {
      maxStalenessRisk: Num;
      maxConfBps: number;
      maxAllocKeeper: Num;
      resolverAllow?: PublicKey;
      minFreeBps?: number;
      swapFeeRampPct?: number;
      swapFeeMaxBps?: number;
      swapCutoffMin?: number;
    },
  ) {
    return this.program.methods
      .setGuards({
        maxStalenessRisk: bn(args.maxStalenessRisk),
        maxConfBps: args.maxConfBps,
        maxAllocKeeper: bn(args.maxAllocKeeper),
        resolverAllow: args.resolverAllow ?? PublicKey.default,
        minFreeBps: args.minFreeBps ?? 0,
        swapFeeRampPct: args.swapFeeRampPct ?? 0,
        swapFeeMaxBps: args.swapFeeMaxBps ?? 0,
        swapCutoffMin: args.swapCutoffMin ?? 0,
      })
      .accountsPartial({ admin, config: this.configPda() })
      .instruction();
  }

  async initOracleIx(p: { admin: PublicKey; assetId: number; symbol: string; feedIdHex: string; source: number; pythAccount: PublicKey }) {
    const sym = Buffer.alloc(8);
    sym.write(p.symbol);
    return this.program.methods
      .initOracle(p.assetId, [...sym], [...Buffer.from(p.feedIdHex, "hex")], p.source)
      .accountsPartial({ admin: p.admin, config: this.configPda(), oracle: this.oraclePda(p.assetId), pythAccount: p.pythAccount })
      .instruction();
  }

  async setOracleIx(p: { admin: PublicKey; assetId: number; source: number; feedIdHex: string; pythAccount: PublicKey }) {
    return this.program.methods
      .setOracle(p.source, [...Buffer.from(p.feedIdHex, "hex")])
      .accountsPartial({ admin: p.admin, config: this.configPda(), oracle: this.oraclePda(p.assetId), pythAccount: p.pythAccount })
      .instruction();
  }

  async postPriceIx(p: { signer: PublicKey; assetId: number; price: Num; conf: Num; ts: Num }) {
    return this.program.methods
      .postPrice(bn(p.price), bn(p.conf), bn(p.ts))
      .accountsPartial({ signer: p.signer, config: this.configPda(), oracle: this.oraclePda(p.assetId) })
      .instruction();
  }

  /** Permissionless: refresh an oracle from Pyth and append to its history (keeper every ~10 s). */
  async sampleIx(assetId: number, pythAccount?: PublicKey) {
    let p = pythAccount ?? this.pyth.get(assetId);
    if (!p) {
      await this.loadOracles();
      p = this.pyth.get(assetId);
    }
    return this.program.methods.sample().accountsPartial({ oracle: this.oraclePda(assetId), pythAccount: p! }).instruction();
  }

  // ---------------------------------------------------------------- vault

  async vaultDepositIx(owner: PublicKey, usdc: Num, ownerUsdc?: PublicKey) {
    const t = await this.tokenAccounts();
    return this.program.methods
      .vaultDeposit(bn(usdc))
      .accountsPartial({
        owner,
        config: this.configPda(),
        vault: this.vaultPda(),
        lp: this.lpPda(owner),
        usdcMint: t.usdcMint,
        ownerUsdc: ownerUsdc ?? (await this.usdcAta(owner)),
        vaultUsdc: t.vaultUsdc,
        tokenProgram: t.tokenProgram,
      })
      .instruction();
  }

  async vaultWithdrawIx(owner: PublicKey, shares: Num, ownerUsdc?: PublicKey) {
    const t = await this.tokenAccounts();
    return this.program.methods
      .vaultWithdraw(bn(shares))
      .accountsPartial({
        owner,
        config: this.configPda(),
        vault: this.vaultPda(),
        lp: this.lpPda(owner),
        usdcMint: t.usdcMint,
        ownerUsdc: ownerUsdc ?? (await this.usdcAta(owner)),
        vaultUsdc: t.vaultUsdc,
        tokenProgram: t.tokenProgram,
      })
      .instruction();
  }

  private async allocAccounts(admin: PublicKey, eventId: Num) {
    const t = await this.tokenAccounts();
    return {
      admin,
      config: this.configPda(),
      vault: this.vaultPda(),
      event: this.eventPda(eventId),
      escrow: this.escrowPda(eventId),
      vaultUsdc: t.vaultUsdc,
      usdcMint: t.usdcMint,
      tokenProgram: t.tokenProgram,
    };
  }

  async vaultAllocateIx(admin: PublicKey, eventId: Num, amount: Num) {
    return this.program.methods.vaultAllocate(bn(amount)).accountsPartial(await this.allocAccounts(admin, eventId)).instruction();
  }

  async vaultReclaimIx(admin: PublicKey, eventId: Num, amount: Num, event?: EventAccount) {
    const e = await this.ev(eventId, event);
    return this.program.methods
      .vaultReclaim(bn(amount))
      .accountsPartial(await this.allocAccounts(admin, eventId))
      .remainingAccounts(await this.priceAccounts(e))
      .instruction();
  }

  // ---------------------------------------------------------------- events

  async createRealityIx(admin: PublicKey, args: { question: string; markets: { assetId: number; skewScale: Num }[]; alloc: Num }) {
    const t = await this.tokenAccounts();
    return this.program.methods
      .createReality({
        question: args.question,
        markets: args.markets.map((m) => ({ assetId: m.assetId, skewScale: bn(m.skewScale) })),
        alloc: bn(args.alloc),
      })
      .accountsPartial({
        admin,
        config: this.configPda(),
        vault: this.vaultPda(),
        event: this.eventPda(REALITY_ID),
        escrow: this.escrowPda(REALITY_ID),
        usdcMint: t.usdcMint,
        vaultUsdc: t.vaultUsdc,
        tokenProgram: t.tokenProgram,
      })
      .instruction();
  }

  /**
   * Creates the next event. The event id is config.next_event_id at send time; it is returned so you
   * can find the PDA (re-read config if several creators race).
   * Oracle events pass the condition asset's Oracle as a remaining account (the keeper's at-the-money check).
   * Creators other than the admin and keeper pay the bond and `alloc` from their own USDC ATA.
   */
  async createEventIx(
    creator: PublicKey,
    args: {
      question: string;
      category: number;
      sourceUrl: string;
      kind: number;
      condAsset?: number;
      condCmp?: number;
      condThreshold?: Num;
      resolver?: PublicKey;
      closeTs: Num;
      resolveTs: Num;
      markets: { assetId: number; skewScale: Num }[];
      alloc: Num;
      /** P(YES) 6dp, e.g. 500_000. */
      p0: number;
      /** Pool liquidity L0, USD 6dp. */
      l0: Num;
    },
  ): Promise<{ ix: TransactionInstruction; eventId: bigint }> {
    const c = await this.config(true);
    const id = big(c.nextEventId);
    const isAdmin = creator.equals(c.admin) || creator.equals(c.keeper);
    const ix = await this.program.methods
      .createEvent({
        question: args.question,
        category: args.category,
        sourceUrl: args.sourceUrl,
        kind: args.kind,
        condAsset: args.condAsset ?? 0,
        condCmp: args.condCmp ?? 0,
        condThreshold: bn(args.condThreshold ?? 0),
        resolver: args.resolver ?? PublicKey.default,
        closeTs: bn(args.closeTs),
        resolveTs: bn(args.resolveTs),
        markets: args.markets.map((m) => ({ assetId: m.assetId, skewScale: bn(m.skewScale) })),
        alloc: bn(args.alloc),
        p0: args.p0,
        l0: bn(args.l0),
      })
      .accountsPartial({
        creator,
        config: this.configPda(),
        vault: this.vaultPda(),
        event: this.eventPda(id),
        escrow: this.escrowPda(id),
        usdcMint: c.usdcMint,
        vaultUsdc: c.vaultUsdc,
        creatorUsdc: isAdmin ? null : getAssociatedTokenAddressSync(c.usdcMint, creator, true, c.tokenProgram),
        tokenProgram: c.tokenProgram,
      })
      .remainingAccounts(
        args.kind === 0 ? [{ pubkey: this.oraclePda(args.condAsset ?? 0), isSigner: false, isWritable: false }] : [],
      )
      .instruction();
    return { ix, eventId: id };
  }

  async openAccountIx(owner: PublicKey, eventId: Num) {
    return this.program.methods
      .openAccount()
      .accountsPartial({ owner, event: this.eventPda(eventId), acct: this.accountPda(eventId, owner) })
      .instruction();
  }

  /** v3: open_account with a separate rent payer (e.g. a fee relayer). Both sign; the rent goes back to the payer on close. */
  async openAccountV2Ix(owner: PublicKey, payer: PublicKey, eventId: Num) {
    return this.program.methods
      .openAccountV2()
      .accountsPartial({ owner, payer, event: this.eventPda(eventId), acct: this.accountPda(eventId, owner) })
      .instruction();
  }

  /**
   * Permissionless after resolve_ts. `priceUpdate` is a Full-verified PriceUpdateV2 account for the condition
   * feed holding the first Pyth update at or after resolve_ts (prev_publish_time < resolve_ts <= publish_time),
   * e.g. posted from Hermes `/v2/updates/price/{resolve_ts}` through the Pyth receiver.
   */
  async resolveOracleIx(eventId: Num, priceUpdate?: PublicKey, event?: EventAccount) {
    const e = await this.ev(eventId, event);
    return this.program.methods
      .resolveOracle()
      .accountsPartial({ event: this.eventPda(eventId), oracle: this.oraclePda(e.condAsset), vault: this.vaultPda() })
      .remainingAccounts(priceUpdate ? [{ pubkey: priceUpdate, isSigner: false, isWritable: false }] : [])
      .instruction();
  }

  async resolveManualIx(resolver: PublicKey, eventId: Num, outcome: 0 | 1) {
    return this.program.methods
      .resolveManual(outcome)
      .accountsPartial({ resolver, config: this.configPda(), event: this.eventPda(eventId), vault: this.vaultPda() })
      .instruction();
  }

  /** Admin: takes a creator's bond into the vault (open event, or within a day of resolution). */
  async slashBondIx(admin: PublicKey, eventId: Num) {
    return this.program.methods
      .slashBond()
      .accountsPartial({ admin, config: this.configPda(), vault: this.vaultPda(), event: this.eventPda(eventId) })
      .instruction();
  }

  /**
   * Owner: closes an empty (or landed) WorldAccount and refunds its rent to whoever paid it (v3). Pass
   * `rentPayer` (WorldAccount.rentPayer) or let it be read from chain; it is appended when it is not the owner.
   */
  async closeAccountIx(owner: PublicKey, eventId: Num, rentPayer?: PublicKey) {
    let payer = rentPayer;
    if (!payer) {
      const a = await this.program.account.worldAccount.fetchNullable(this.accountPda(eventId, owner));
      payer = (a as any)?.rentPayer as PublicKey | undefined;
    }
    const extra = payer && !payer.equals(PublicKey.default) && !payer.equals(owner) ? [{ pubkey: payer, isSigner: false, isWritable: true }] : [];
    return this.program.methods
      .closeAccount()
      .accountsPartial({ owner, event: this.eventPda(eventId), acct: this.accountPda(eventId, owner) })
      .remainingAccounts(extra)
      .instruction();
  }

  /**
   * v4: closes an account someone else paid the rent for and sends the rent to that payer. `cranker` is the
   * payer itself or the keeper (the keeper may sweep landed accounts, accounts of resolved events, and idle
   * accounts an hour old). `payer` defaults to the account's recorded rent payer.
   */
  async sweepRentIx(cranker: PublicKey, eventId: Num, owner: PublicKey, payer?: PublicKey) {
    let p = payer;
    if (!p) {
      const a = await this.program.account.worldAccount.fetch(this.accountPda(eventId, owner));
      p = (a as any).rentPayer as PublicKey;
    }
    return this.program.methods
      .sweepRent()
      .accountsPartial({ cranker, config: this.configPda(), payer: p, event: this.eventPda(eventId), acct: this.accountPda(eventId, owner) })
      .instruction();
  }

  /** v3, the rent payer: closes an empty or landed account it paid for and takes the rent back. */
  async reclaimRentIx(payer: PublicKey, eventId: Num, owner: PublicKey) {
    return this.program.methods
      .reclaimRent()
      .accountsPartial({ payer, event: this.eventPda(eventId), acct: this.accountPda(eventId, owner) })
      .instruction();
  }

  async claimFeesIx(claimant: PublicKey, eventId: Num, claimantUsdc?: PublicKey) {
    const t = await this.tokenAccounts();
    return this.program.methods
      .claimFees()
      .accountsPartial({
        claimant,
        config: this.configPda(),
        event: this.eventPda(eventId),
        escrow: this.escrowPda(eventId),
        claimantUsdc: claimantUsdc ?? (await this.usdcAta(claimant)),
        usdcMint: t.usdcMint,
        tokenProgram: t.tokenProgram,
      })
      .instruction();
  }

  async claimBondIx(creator: PublicKey, eventId: Num, creatorUsdc?: PublicKey) {
    const t = await this.tokenAccounts();
    return this.program.methods
      .claimBond()
      .accountsPartial({
        creator,
        config: this.configPda(),
        vault: this.vaultPda(),
        event: this.eventPda(eventId),
        vaultUsdc: t.vaultUsdc,
        creatorUsdc: creatorUsdc ?? (await this.usdcAta(creator)),
        usdcMint: t.usdcMint,
        tokenProgram: t.tokenProgram,
      })
      .instruction();
  }

  // ---------------------------------------------------------------- trading

  private async moveAccounts(owner: PublicKey, eventId: Num, ownerUsdc?: PublicKey) {
    const t = await this.tokenAccounts();
    return {
      owner,
      config: this.configPda(),
      event: this.eventPda(eventId),
      acct: this.accountPda(eventId, owner),
      escrow: this.escrowPda(eventId),
      ownerUsdc: ownerUsdc ?? (await this.usdcAta(owner)),
      usdcMint: t.usdcMint,
      tokenProgram: t.tokenProgram,
    };
  }

  /** Deposit USDC: +usdc in both worlds (open event) or the winning world (resolved event / Reality). */
  async splitIx(owner: PublicKey, eventId: Num, usdc: Num, ownerUsdc?: PublicKey) {
    return this.program.methods.split(bn(usdc)).accountsPartial(await this.moveAccounts(owner, eventId, ownerUsdc)).instruction();
  }

  /** Withdraw USDC: −usdc in both worlds (open event) or the winning world. */
  async mergeIx(owner: PublicKey, eventId: Num, usdc: Num, opts: { ownerUsdc?: PublicKey; event?: EventAccount } = {}) {
    const e = await this.ev(eventId, opts.event);
    return this.program.methods
      .merge(bn(usdc))
      .accountsPartial(await this.moveAccounts(owner, eventId, opts.ownerUsdc))
      .remainingAccounts(await this.priceAccounts(e))
      .instruction();
  }

  /** dir 0 = pay NO$, get YES$ (bet YES); dir 1 = pay YES$, get NO$ (bet NO). */
  async swapIx(owner: PublicKey, eventId: Num, dir: 0 | 1, amountIn: Num, minOut: Num, event?: EventAccount) {
    const e = await this.ev(eventId, event);
    return this.program.methods
      .swap(dir, bn(amountIn), bn(minOut))
      .accountsPartial({ owner, config: this.configPda(), event: this.eventPda(eventId), acct: this.accountPda(eventId, owner) })
      .remainingAccounts(await this.priceAccounts(e))
      .instruction();
  }

  /** On-chain swap quote via simulation (needs a connection that can simulate). */
  async quoteSwap(eventId: Num, dir: 0 | 1, amountIn: Num) {
    return this.program.methods
      .quoteSwap(dir, bn(amountIn))
      .accountsPartial({ config: this.configPda(), event: this.eventPda(eventId) })
      .view();
  }

  /** Opens, adds, reduces or flips a branch perp. sizeDelta is signed asset 6dp (1_000_000 = 1 SOL). */
  async tradeIx(
    owner: PublicKey,
    eventId: Num,
    p: { world: 0 | 1; marketIdx: number; sizeDelta: Num; maxSlippageBps: number },
    event?: EventAccount,
  ) {
    const e = await this.ev(eventId, event);
    return this.program.methods
      .trade(p.world, p.marketIdx, bn(p.sizeDelta), p.maxSlippageBps)
      .accountsPartial({ owner, config: this.configPda(), event: this.eventPda(eventId), acct: this.accountPda(eventId, owner) })
      .remainingAccounts(await this.priceAccounts(e))
      .instruction();
  }

  /**
   * v3: a trade bounded by the worst acceptable fill price (6dp): the highest fill for a buy, the lowest for a sell.
   * Compute it with perp.quoteFill at signing and perp.worstPrice(fill, sizeDelta, toleranceBps).
   */
  async tradeV2Ix(
    owner: PublicKey,
    eventId: Num,
    p: { world: 0 | 1; marketIdx: number; sizeDelta: Num; worstPrice: Num },
    event?: EventAccount,
  ) {
    const e = await this.ev(eventId, event);
    return this.program.methods
      .tradeV2(p.world, p.marketIdx, bn(p.sizeDelta), bn(p.worstPrice))
      .accountsPartial({ owner, config: this.configPda(), event: this.eventPda(eventId), acct: this.accountPda(eventId, owner) })
      .remainingAccounts(await this.priceAccounts(e))
      .instruction();
  }

  /**
   * v4, keeper: re-centres the event's pm-AMM at `targetPBps` (P(YES) in bps, 100..9900) inside the vault's
   * books, at most config.repriceMaxBps (default 1000) away from the current price per call. Open vault-funded
   * events before the swap cut-off only.
   */
  async repricePoolIx(keeper: PublicKey, eventId: Num, targetPBps: number) {
    return this.program.methods
      .repricePool(targetPBps)
      .accountsPartial({ keeper, config: this.configPda(), event: this.eventPda(eventId) })
      .instruction();
  }

  /** v4, anyone: USDC into the vault's free balance, no shares minted (every LP's share price rises). */
  async vaultDonateIx(donor: PublicKey, usdc: Num, donorUsdc?: PublicKey) {
    const t = await this.tokenAccounts();
    return this.program.methods
      .vaultDonate(bn(usdc))
      .accountsPartial({
        donor,
        config: this.configPda(),
        vault: this.vaultPda(),
        usdcMint: t.usdcMint,
        donorUsdc: donorUsdc ?? (await this.usdcAta(donor)),
        vaultUsdc: t.vaultUsdc,
        tokenProgram: t.tokenProgram,
      })
      .instruction();
  }

  /**
   * v4, keeper: shrinks the vault backstop's implicit position (perp.backstopSize(market.worlds[w])) by
   * `sizeDelta`, which must have the opposite sign and at most its size. Moves the skew, no balances.
   */
  async unwindBackstopIx(keeper: PublicKey, eventId: Num, world: 0 | 1, marketIdx: number, sizeDelta: Num) {
    return this.program.methods
      .unwindBackstop(world, marketIdx, bn(sizeDelta))
      .accountsPartial({ keeper, config: this.configPda(), event: this.eventPda(eventId) })
      .instruction();
  }

  /** v4, admin: flags. Every field is written: start from flagsFromConfig(). */
  async setFlagsIx(admin: PublicKey, args: { legacyTradeOff: boolean; liqEmaSecs?: number; repriceMaxBps?: number }) {
    return this.program.methods
      .setFlags({ legacyTradeOff: args.legacyTradeOff, liqEmaSecs: args.liqEmaSecs ?? 0, repriceMaxBps: args.repriceMaxBps ?? 0 })
      .accountsPartial({ admin, config: this.configPda() })
      .instruction();
  }

  /** v4, admin: adds the prev_publish_time history extension to an Oracle created before v4. */
  async growOracleIx(admin: PublicKey, assetId: number) {
    return this.program.methods
      .growOracle()
      .accountsPartial({ admin, config: this.configPda(), oracle: this.oraclePda(assetId) })
      .instruction();
  }

  async liquidateIx(liquidator: PublicKey, eventId: Num, owner: PublicKey, world: 0 | 1, event?: EventAccount) {
    const e = await this.ev(eventId, event);
    return this.program.methods
      .liquidate(world)
      .accountsPartial({
        liquidator,
        config: this.configPda(),
        event: this.eventPda(eventId),
        acct: this.accountPda(eventId, owner),
        liquidatorAcct: this.accountPda(eventId, liquidator),
      })
      .remainingAccounts(await this.priceAccounts(e))
      .instruction();
  }

  // ---------------------------------------------------------------- landing

  /**
   * Lands `owner`'s winning-world balance and positions into Reality. The owner can land at once; anyone
   * else 10 minutes after resolution. Reality's price accounts are appended (read-only) for the guards.
   * v4: `cashTo` (the owner's USDC token account, e.g. await usdcAta(owner)) for an account with no positions
   * in the winning world: the balance is paid straight to it and no Reality account is created.
   */
  async landIx(cranker: PublicKey, eventId: Num, owner: PublicKey, reality?: EventAccount, event?: EventAccount, opts: { cashTo?: PublicKey } = {}) {
    return this.landAny(cranker, null, eventId, owner, reality, event, opts.cashTo);
  }

  /**
   * v3: land with a separate payer for the owner's Reality account (e.g. a fee relayer for a wallet with no SOL).
   * The payer is recorded as the account's rent payer and gets the rent back on close. v4: `cashTo` as landIx.
   */
  async landV2Ix(cranker: PublicKey, payer: PublicKey, eventId: Num, owner: PublicKey, reality?: EventAccount, event?: EventAccount, opts: { cashTo?: PublicKey } = {}) {
    return this.landAny(cranker, payer, eventId, owner, reality, event, opts.cashTo);
  }

  /**
   * v4: the cash landing destination for an account, or undefined when positions must move: the owner's USDC
   * ATA if the account has no winning-world positions and a positive balance, and the ATA exists.
   */
  async cashLandTarget(eventId: Num, owner: PublicKey, event?: EventAccount): Promise<PublicKey | undefined> {
    const e = await this.ev(eventId, event);
    const a: any = await this.worldAccount(eventId, owner);
    if (!a || e.status !== 1) return undefined;
    const w = e.outcome;
    const hasPos = a.pos[w].some((p: any) => big(p.size) !== 0n);
    if (hasPos || big(a.bal[w]) <= 0n) return undefined;
    const ata = await this.usdcAta(owner);
    const info = await this.program.provider.connection.getAccountInfo(ata);
    return info ? ata : undefined;
  }

  /** Remaining accounts of land: Reality's prices, or (v3) the event's own prices for a creator-funded event. */
  async landPriceAccounts(eventId: Num, reality?: EventAccount, event?: EventAccount) {
    const e = await this.ev(eventId, event);
    if ((e as any).creatorFunded) return this.priceAccounts(e, false);
    return this.priceAccounts(reality ?? (await this.event(REALITY_ID)), false);
  }

  private async landAny(cranker: PublicKey, payer: PublicKey | null, eventId: Num, owner: PublicKey, reality?: EventAccount, event?: EventAccount, cashTo?: PublicKey) {
    const t = await this.tokenAccounts();
    const rem = cashTo ? [{ pubkey: cashTo, isSigner: false, isWritable: true }] : await this.landPriceAccounts(eventId, reality, event);
    const m = payer ? this.program.methods.landV2() : this.program.methods.land();
    return (m as any)
      .accountsPartial({
        cranker,
        ...(payer ? { payer } : {}),
        config: this.configPda(),
        event: this.eventPda(eventId),
        acct: this.accountPda(eventId, owner),
        owner,
        reality: this.eventPda(REALITY_ID),
        realityAcct: this.accountPda(REALITY_ID, owner),
        escrow: this.escrowPda(eventId),
        realityEscrow: this.escrowPda(REALITY_ID),
        usdcMint: t.usdcMint,
        tokenProgram: t.tokenProgram,
      })
      .remainingAccounts(rem)
      .instruction() as Promise<TransactionInstruction>;
  }

  /** Permissionless, once every account has landed: moves the vault/protocol ledgers into Reality. */
  async landVaultIx(eventId: Num) {
    const t = await this.tokenAccounts();
    return this.program.methods
      .landVault()
      .accountsPartial({
        config: this.configPda(),
        vault: this.vaultPda(),
        event: this.eventPda(eventId),
        reality: this.eventPda(REALITY_ID),
        escrow: this.escrowPda(eventId),
        realityEscrow: this.escrowPda(REALITY_ID),
        usdcMint: t.usdcMint,
        tokenProgram: t.tokenProgram,
      })
      .instruction();
  }
}

/**
 * Compute budget to prepend to transactions. The default 200k CU per instruction is enough for
 * trades, splits, merges and lands, but a swap (f64 pm-AMM math) can use ~280k CU on devnet's SBPF v3:
 * use computeBudgetIx(400_000) before swapIx.
 */
export function computeBudgetIx(units = 400_000): TransactionInstruction {
  return ComputeBudgetProgram.setComputeUnitLimit({ units });
}

/** ParamsArgs from a decoded config, to edit and pass to setParamsIx. */
export function paramsFromConfig(c: ConfigAccount): ParamsArgs {
  return {
    admin: c.admin,
    keeper: c.keeper,
    protocol: c.protocol,
    takerFeeBps: c.takerFeeBps,
    swapFeeBps: c.swapFeeBps,
    landFeeBps: c.landFeeBps,
    feeVaultPct: c.feeVaultPct,
    feeProtocolPct: c.feeProtocolPct,
    feeCreatorPct: c.feeCreatorPct,
    imBps: c.imBps,
    mmBps: c.mmBps,
    imBpsReality: c.imBpsReality,
    mmBpsReality: c.mmBpsReality,
    liqPenaltyBps: c.liqPenaltyBps,
    liqCallerPct: c.liqCallerPct,
    maxPremiumBps: c.maxPremiumBps,
    maxStaleness: c.maxStaleness,
    bondUsdc: c.bondUsdc,
    maxAllocPublic: c.maxAllocPublic,
    allowManualOracle: c.allowManualOracle,
    paused: c.paused,
  };
}

/** v4 flags from a decoded config, to edit and pass to setFlagsIx (set_flags writes every field). */
export function flagsFromConfig(c: ConfigAccount) {
  const x = c as any;
  return { legacyTradeOff: !!x.legacyTradeOff, liqEmaSecs: Number(x.liqEmaSecs ?? 0), repriceMaxBps: Number(x.repriceMaxBps ?? 0) };
}

/** Current guards from a decoded config, to edit and pass to setGuardsIx (set_guards writes every field). */
export function guardsFromConfig(c: ConfigAccount) {
  const x = c as any;
  return {
    maxStalenessRisk: x.maxStalenessRisk,
    maxConfBps: x.maxConfBps,
    maxAllocKeeper: x.maxAllocKeeper,
    resolverAllow: x.resolverAllow as PublicKey,
    minFreeBps: Number(x.minFreeBps ?? 0),
    swapFeeRampPct: Number(x.swapFeeRampPct ?? 0),
    swapFeeMaxBps: Number(x.swapFeeMaxBps ?? 0),
    swapCutoffMin: Number(x.swapCutoffMin ?? 0),
  };
}

/** v3: oracle events resolve from history only this long after resolve_ts (before that only the canonical update). */
export const RESOLVE_FALLBACK_DELAY = 300;
/** v3: at landing, a balance below this (6dp) with no positions and no Reality account goes to the event vault. */
export const LAND_DUST = 1_000_000n;

/** v4: byte layout of the Oracle history extension (after the 2,232-byte Oracle account): magic, then prev_publish_time per slot. */
export const ORACLE_SPACE = 2232;
export const ORACLE_EXT_MAGIC = 0x3476564552504649n;
export const PREV_UNKNOWN = 9223372036854775807n;

/**
 * v4: oracle history in time order from the raw account data, with each sample's recorded
 * prev_publish_time (null when unknown or the account has no extension).
 */
export function oracleHistoryRaw(data: Buffer): { ts: number; price: bigint; prev: number | null }[] {
  const histHead = data.readUInt16LE(8 + 32 + 32 + 8 + 8 + 8 + 8);
  const histLen = data.readUInt16LE(8 + 32 + 32 + 8 + 8 + 8 + 8 + 2);
  const histOff = 8 + 32 + 32 + 8 + 8 + 8 + 8 + 2 + 2 + 4 + 8;
  const ext = data.length >= ORACLE_SPACE + 8 + 8 * 128 && data.readBigUInt64LE(ORACLE_SPACE) === ORACLE_EXT_MAGIC;
  const out: { ts: number; price: bigint; prev: number | null }[] = [];
  const start = histLen < 128 ? 0 : histHead;
  for (let i = 0; i < histLen; i++) {
    const j = (start + i) % 128;
    const ts = Number(data.readBigInt64LE(histOff + 16 * j));
    const price = data.readBigUInt64LE(histOff + 16 * j + 8);
    let prev: number | null = null;
    if (ext) {
      const p = data.readBigInt64LE(ORACLE_SPACE + 8 + 8 * j);
      prev = p === PREV_UNKNOWN ? null : Number(p);
    }
    out.push({ ts, price, prev });
  }
  return out;
}

/**
 * v4: the stored canonical sample for `resolveTs` (prev_publish_time < resolveTs <= publish time), if any.
 * When it exists, resolve_oracle resolves at once without a price-update account.
 */
export function canonicalSample(data: Buffer, resolveTs: number) {
  return oracleHistoryRaw(data)
    .filter((s) => s.prev !== null && s.prev < resolveTs && s.ts >= resolveTs && s.ts <= resolveTs + 300)
    .sort((a, b) => a.ts - b.ts)[0];
}

/** Oracle price history in time order. */
export function oracleHistory(o: OracleAccount): { ts: number; price: bigint }[] {
  const n = o.histLen;
  const out: { ts: number; price: bigint }[] = [];
  const start = n < 128 ? 0 : o.histHead;
  for (let i = 0; i < n; i++) {
    const s = o.history[(start + i) % 128];
    out.push({ ts: Number(s.ts.toString()), price: big(s.price) });
  }
  return out;
}

/** Oracle prices (6dp) for an event's market slots, from fetched oracles keyed by asset id. */
export function eventPrices(event: { nMarkets: number; markets: { assetId: number }[] }, oracles: Map<number, { price: any }>): bigint[] {
  const out: bigint[] = [];
  for (let m = 0; m < event.nMarkets; m++) {
    const o = oracles.get(event.markets[m].assetId);
    out.push(o ? big(o.price) : 0n);
  }
  return out;
}
