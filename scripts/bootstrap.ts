// Devnet bootstrap for If Only. Re-runnable: every step checks what already exists.
//
//   bash scripts/run.sh scripts/bootstrap.ts
//
// Env: IFONLY_RPC (default public devnet), ADMIN_KEYPAIR (default ~/.config/solana/id.json),
//      KEEPER_KEYPAIR (default keys/keeper.json).
// Writes deployments/devnet.json with every address.
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import {
  ComputeBudgetProgram,
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import {
  ExtensionType,
  TOKEN_2022_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  createInitializeMetadataPointerInstruction,
  createInitializeMintInstruction,
  createMintToInstruction,
  getAssociatedTokenAddressSync,
  getMintLen,
  LENGTH_SIZE,
  TYPE_SIZE,
} from "@solana/spl-token";
import { createInitializeInstruction, pack, TokenMetadata } from "@solana/spl-token-metadata";
import * as anchor from "@coral-xyz/anchor";
import { IfOnlyClient, decodeText, paramsFromConfig } from "../sdk/src/client";
import { ASSETS, PYTH_DEVNET, CATEGORY, KIND, CMP, REALITY_ID } from "../sdk/src/pda";

const ROOT = path.resolve(__dirname, "..");
const OUT = path.join(ROOT, "deployments", "devnet.json");
const USD = 1_000_000n;
const RPC = process.env.IFONLY_RPC ?? "https://api.devnet.solana.com";

const loadKey = (p: string) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(p, "utf8"))));
const admin = loadKey(process.env.ADMIN_KEYPAIR ?? path.join(os.homedir(), ".config/solana/id.json"));
const keeper = loadKey(process.env.KEEPER_KEYPAIR ?? path.join(ROOT, "keys", "keeper.json"));
const conn = new Connection(RPC, "confirmed");
const sdk = IfOnlyClient.connect(conn, new anchor.Wallet(admin));

type Deployment = Record<string, any>;
const dep: Deployment = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, "utf8")) : {};
const save = () => {
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(dep, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2) + "\n");
};

async function send(ixs: TransactionInstruction[], signers: Keypair[], label: string) {
  const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }), ...ixs);
  for (let attempt = 1; ; attempt++) {
    try {
      const sig = await sendAndConfirmTransaction(conn, tx, signers, { commitment: "confirmed" });
      console.log(`  ${label}: ${sig}`);
      return sig;
    } catch (e: any) {
      if (attempt >= 4) throw e;
      console.log(`  ${label}: retry ${attempt} (${String(e.message ?? e).split("\n")[0]})`);
      await new Promise((r) => setTimeout(r, 2000 * attempt));
    }
  }
}

const exists = async (k: PublicKey) => (await conn.getAccountInfo(k)) !== null;

/** Pyth price (6dp) straight from the sponsored PriceUpdateV2 account. */
async function pythPrice(sym: (typeof ASSETS)[number]): Promise<{ price: number; age: number }> {
  const acc = await conn.getAccountInfo(PYTH_DEVNET[sym].account);
  if (!acc) throw new Error(`no Pyth account for ${sym}`);
  const d = acc.data;
  const o = 8 + 32 + 1 + 32;
  const p = Number(d.readBigInt64LE(o));
  const expo = d.readInt32LE(o + 16);
  const ts = Number(d.readBigInt64LE(o + 20));
  return { price: p * 10 ** expo, age: Math.floor(Date.now() / 1000) - ts };
}

/** Skew scale (asset 6dp) so a $50k trade moves the premium by `move` (default 0.2%). */
const skewScaleFor = (price: number, move = 0.002) => {
  const units = 50_000 / price / move;
  const mag = 10 ** Math.max(0, Math.floor(Math.log10(units)) - 2); // 3 significant digits
  return BigInt(Math.round(units / mag) * mag) * USD;
};

async function main() {
  console.log(`RPC ${RPC}`);
  console.log(`program ${sdk.programId.toBase58()}`);
  console.log(`admin ${admin.publicKey.toBase58()}  keeper ${keeper.publicKey.toBase58()}`);
  if (!(await exists(sdk.programId))) throw new Error("program is not deployed");
  dep.cluster = "devnet";
  dep.programId = sdk.programId.toBase58();
  dep.admin = admin.publicKey.toBase58();
  dep.keeper = keeper.publicKey.toBase58();
  dep.protocol = admin.publicKey.toBase58();
  dep.pythReceiver = "rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ";

  // 1. Keeper gas.
  if ((await conn.getBalance(keeper.publicKey)) < 0.2 * LAMPORTS_PER_SOL) {
    await send([SystemProgram.transfer({ fromPubkey: admin.publicKey, toPubkey: keeper.publicKey, lamports: 0.5 * LAMPORTS_PER_SOL })], [admin], "fund keeper");
  }

  // 2. Test USDC: Token-2022 with on-mint metadata; the keeper is the mint authority (faucet).
  let mint: PublicKey;
  if (dep.usdcMint && (await exists(new PublicKey(dep.usdcMint)))) {
    mint = new PublicKey(dep.usdcMint);
  } else {
    const mk = Keypair.generate();
    mint = mk.publicKey;
    const meta: TokenMetadata = { mint, name: "If Only test USDC", symbol: "USDC", uri: "", additionalMetadata: [], updateAuthority: admin.publicKey };
    const mintLen = getMintLen([ExtensionType.MetadataPointer]);
    const metaLen = TYPE_SIZE + LENGTH_SIZE + pack(meta).length;
    const lamports = await conn.getMinimumBalanceForRentExemption(mintLen + metaLen);
    await send(
      [
        SystemProgram.createAccount({ fromPubkey: admin.publicKey, newAccountPubkey: mint, space: mintLen, lamports, programId: TOKEN_2022_PROGRAM_ID }),
        createInitializeMetadataPointerInstruction(mint, admin.publicKey, mint, TOKEN_2022_PROGRAM_ID),
        createInitializeMintInstruction(mint, 6, keeper.publicKey, null, TOKEN_2022_PROGRAM_ID),
        createInitializeInstruction({
          programId: TOKEN_2022_PROGRAM_ID,
          metadata: mint,
          updateAuthority: admin.publicKey,
          mint,
          mintAuthority: keeper.publicKey,
          name: meta.name,
          symbol: meta.symbol,
          uri: meta.uri,
        }),
      ],
      [admin, mk, keeper],
      "create test USDC",
    );
    dep.usdcMint = mint.toBase58();
    save();
  }
  dep.tokenProgram = TOKEN_2022_PROGRAM_ID.toBase58();

  // 3. Config (admin = keeper = this wallet's choice; protocol fees to admin for now).
  if (!(await exists(sdk.configPda()))) {
    await send(
      [
        await sdk.initConfigIx({
          admin: admin.publicKey,
          usdcMint: mint,
          keeper: keeper.publicKey,
          protocol: admin.publicKey,
          bondUsdc: 100n * USD,
          maxAllocPublic: 50_000n * USD,
          allowManualOracle: false,
          tokenProgram: TOKEN_2022_PROGRAM_ID,
        }),
      ],
      [admin],
      "init config",
    );
  }
  let cfg = await sdk.config(true);
  // Devnet's sponsored ETH/BTC feeds often lag 1–5 minutes; allow 10 minutes until the keeper pushes fresher updates.
  if (Number(cfg.maxStaleness) !== 600) {
    await send([await sdk.setParamsIx(admin.publicKey, { ...paramsFromConfig(cfg), maxStaleness: new anchor.BN(600) })], [admin], "set staleness 600s");
    cfg = await sdk.config(true);
  }
  dep.config = sdk.configPda().toBase58();
  dep.vault = sdk.vaultPda().toBase58();
  dep.vaultUsdc = sdk.vaultUsdcPda().toBase58();
  save();

  // 4. Oracles.
  dep.oracles = dep.oracles ?? {};
  const prices: Record<string, number> = {};
  for (let a = 0; a < 3; a++) {
    const sym = ASSETS[a];
    const p = await pythPrice(sym);
    prices[sym] = p.price;
    console.log(`  ${sym} $${p.price.toFixed(2)} (age ${p.age}s)`);
    if (!(await exists(sdk.oraclePda(a)))) {
      await send(
        [await sdk.initOracleIx({ admin: admin.publicKey, assetId: a, symbol: sym, feedIdHex: PYTH_DEVNET[sym].feedId, source: 0, pythAccount: PYTH_DEVNET[sym].account })],
        [admin],
        `init oracle ${sym}`,
      );
    }
    dep.oracles[sym] = { assetId: a, oracle: sdk.oraclePda(a).toBase58(), pythAccount: PYTH_DEVNET[sym].account.toBase58(), feedId: PYTH_DEVNET[sym].feedId };
  }
  save();

  // 5. Vault: 2,000,000 test USDC from the admin as the first LP.
  const vault = await sdk.vault();
  if (BigInt(vault.totalDeposited.toString()) === 0n) {
    const ata = getAssociatedTokenAddressSync(mint, admin.publicKey, true, TOKEN_2022_PROGRAM_ID);
    await send(
      [
        createAssociatedTokenAccountIdempotentInstruction(admin.publicKey, ata, admin.publicKey, mint, TOKEN_2022_PROGRAM_ID),
        createMintToInstruction(mint, ata, keeper.publicKey, 2_000_000n * USD, [], TOKEN_2022_PROGRAM_ID),
        await sdk.vaultDepositIx(admin.publicKey, 2_000_000n * USD, ata),
      ],
      [admin, keeper],
      "seed vault 2,000,000",
    );
  }

  // 6. Reality.
  const scales = { SOL: skewScaleFor(prices.SOL), BTC: skewScaleFor(prices.BTC), ETH: skewScaleFor(prices.ETH) };
  if (!(await exists(sdk.eventPda(REALITY_ID)))) {
    await send(
      [
        await sdk.createRealityIx(admin.publicKey, {
          question: "Reality",
          markets: ASSETS.map((s, a) => ({ assetId: a, skewScale: scales[s] })),
          alloc: 800_000n * USD,
        }),
      ],
      [admin],
      "create Reality",
    );
  }
  const re = await sdk.event(REALITY_ID);
  dep.skewScales = Object.fromEntries(ASSETS.map((s, a) => [s, re.markets[a].skewScale.toString()]));
  dep.reality = { id: 0, event: sdk.eventPda(0).toBase58(), escrow: sdk.escrowPda(0).toBase58(), markets: ["SOL", "BTC", "ETH"] };
  save();

  // 7. Demo events (created once).
  dep.events = dep.events ?? [];
  const nowS = Math.floor(Date.now() / 1000);
  const scaleOf = (sym: (typeof ASSETS)[number]) => BigInt(dep.skewScales[sym]);
  type Spec = {
    key: string;
    question: string;
    category: number;
    sourceUrl: string;
    kind: number;
    condAsset?: number;
    condCmp?: number;
    condThreshold?: bigint;
    resolveTs: number;
    closeTs: number;
    markets: (typeof ASSETS)[number][];
    alloc: bigint;
    p0: number;
    l0: bigint;
  };
  const btcThreshold = Math.round((prices.BTC * 1.005) / 10) * 10;
  const btcResolve = Math.ceil((nowS + 3 * 3600) / 300) * 300;
  const hhmm = new Date(btcResolve * 1000).toISOString().slice(11, 16);
  const specs: Spec[] = [
    {
      key: "btc-3h",
      question: `BTC ≥ $${btcThreshold.toLocaleString("en-US")} at ${hhmm} UTC?`,
      category: CATEGORY.CRYPTO,
      sourceUrl: "https://pyth.network/price-feeds/crypto-btc-usd",
      kind: KIND.ORACLE,
      condAsset: 1,
      condCmp: CMP.GTE,
      condThreshold: BigInt(btcThreshold) * USD,
      resolveTs: btcResolve,
      closeTs: btcResolve - 300,
      markets: ["SOL", "ETH"],
      alloc: 300_000n * USD,
      p0: 450_000,
      l0: 100_000n * USD,
    },
    {
      key: "fomc-dec-2026",
      question: "Will the Fed raise rates at its December 8–9 meeting?",
      category: CATEGORY.MACRO,
      sourceUrl: "https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm",
      kind: KIND.MANUAL,
      resolveTs: Date.parse("2026-12-09T19:00:00Z") / 1000,
      closeTs: Date.parse("2026-12-09T18:55:00Z") / 1000,
      markets: ["SOL", "BTC", "ETH"],
      alloc: 300_000n * USD,
      p0: 500_000,
      l0: 100_000n * USD,
    },
    {
      key: "cpi-nov-2026",
      question: "Will US CPI rise 0.3% or more in November?",
      category: CATEGORY.MACRO,
      sourceUrl: "https://www.bls.gov/schedule/news_release/cpi.htm",
      kind: KIND.MANUAL,
      resolveTs: Date.parse("2026-12-10T13:30:00Z") / 1000,
      closeTs: Date.parse("2026-12-10T13:25:00Z") / 1000,
      markets: ["SOL", "BTC"],
      alloc: 200_000n * USD,
      p0: 500_000,
      l0: 80_000n * USD,
    },
  ];
  for (const s of specs) {
    if (dep.events.find((e: any) => e.key === s.key)) continue;
    const { ix, eventId } = await sdk.createEventIx(admin.publicKey, {
      question: s.question,
      category: s.category,
      sourceUrl: s.sourceUrl,
      kind: s.kind,
      condAsset: s.condAsset,
      condCmp: s.condCmp,
      condThreshold: s.condThreshold,
      resolver: admin.publicKey,
      closeTs: s.closeTs,
      resolveTs: s.resolveTs,
      markets: s.markets.map((m) => ({ assetId: ASSETS.indexOf(m), skewScale: scaleOf(m) })),
      alloc: s.alloc,
      p0: s.p0,
      l0: s.l0,
    });
    await send([ix], [admin], `create event ${eventId} (${s.key})`);
    const e = await sdk.event(eventId);
    dep.events.push({
      key: s.key,
      id: Number(eventId),
      question: decodeText(e.question),
      kind: s.kind === KIND.ORACLE ? "oracle" : "manual",
      resolver: s.kind === KIND.MANUAL ? admin.publicKey.toBase58() : null,
      condition: s.kind === KIND.ORACLE ? { asset: ASSETS[s.condAsset!], cmp: s.condCmp === CMP.GTE ? ">=" : "<", threshold: String(s.condThreshold) } : null,
      event: sdk.eventPda(eventId).toBase58(),
      escrow: sdk.escrowPda(eventId).toBase58(),
      markets: s.markets,
      closeTs: s.closeTs,
      resolveTs: s.resolveTs,
      closeIso: new Date(s.closeTs * 1000).toISOString(),
      resolveIso: new Date(s.resolveTs * 1000).toISOString(),
      alloc: String(s.alloc),
      p0: s.p0,
      l0: String(s.l0),
    });
    save();
  }

  const v = await sdk.vault();
  dep.vaultState = { freeUsdc: v.freeUsdc.toString(), allocated: v.allocated.toString(), totalShares: v.totalShares.toString() };
  dep.params = { maxStaleness: Number(cfg.maxStaleness), takerFeeBps: cfg.takerFeeBps, swapFeeBps: cfg.swapFeeBps, landFeeBps: cfg.landFeeBps, imBps: cfg.imBps, mmBps: cfg.mmBps, imBpsReality: cfg.imBpsReality, mmBpsReality: cfg.mmBpsReality };
  dep.updatedAt = new Date().toISOString();
  save();
  console.log(`wrote ${OUT}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
