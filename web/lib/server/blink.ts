/**
 * Solana Actions (Blinks) for If Only: one transaction that opens the wallet's account in an event if needed,
 * splits practice USDC into YES$ and NO$, and opens a position in the chosen world. Server only.
 *
 * The relayer is the fee payer and signs here; the practice-USDC faucet mints in the same transaction when the
 * wallet holds too little, and the relayer pays the rent of the wallet's account in the event (open_account_v2: the
 * program records the relayer as its rent payer, and the keeper sweeps it back) and, once per wallet ever, of its
 * USDC account. The wallet adds the owner's signature and sends it. Spec: https://solana.com/docs/advanced/actions
 *
 * Order (R4): build, simulate, check the relayer's simulated spend against the fee plus the rent it is allowed,
 * then claim and count the grants (the same Firestore budgets as the faucet and the relay, failing closed), and only
 * then sign. A transaction that would fail, or would cost the relayer more, is never counted or signed.
 */
import { AnchorProvider, BN, Program, type Idl } from "@coral-xyz/anchor";
import {
  ComputeBudgetProgram,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  VersionedTransaction,
  type AccountMeta,
  type TransactionInstruction,
} from "@solana/web3.js";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createMintToInstruction,
  getAssociatedTokenAddressSync,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import { connection, faucetKeypair, programId as envProgramId, relayerKeypair, RELAYER_POLICY } from "@/lib/server/env";
import { loadIdl } from "@/lib/server/idl";
import { chainSnapshot } from "@/lib/data/chain";

/** CAIP-2 id of Solana devnet (its genesis hash), for the X-Blockchain-Ids header. */
export const DEVNET_CAIP2 = "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1";
export const ACTION_VERSION = "2.4";

/** Headers every Actions response carries (CORS for any client, plus the version and chain). */
export const ACTIONS_HEADERS: Record<string, string> = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET,POST,PUT,OPTIONS",
  "access-control-allow-headers": "Content-Type, Authorization, Content-Encoding, Accept-Encoding, X-Action-Version, X-Blockchain-Ids",
  "access-control-expose-headers": "X-Action-Version, X-Blockchain-Ids",
  "x-action-version": ACTION_VERSION,
  "x-blockchain-ids": DEVNET_CAIP2,
  "content-type": "application/json; charset=utf-8",
};

export function actionJson(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...ACTIONS_HEADERS, ...extra } });
}

export interface BlinkParams {
  eventId: number;
  world: 0 | 1;
  side: "long" | "short";
  /** margin in dollars; the split is the same amount */
  usd: number;
  /** market index inside the event */
  m: number;
  lev: number;
}

export const BLINK_LIMITS = { minUsd: 5, maxUsd: 500, maxLev: 10, defaultLev: 3, mintAmount: 1000 };

/** Reads and checks ?event=&world=&side=&usd=&m=&lev= (world yes|no, side long|short). Returns an error sentence when invalid. */
export function parseBlinkParams(q: URLSearchParams, needUsd = true): BlinkParams | string {
  const eventId = Number(q.get("event"));
  if (!Number.isInteger(eventId) || eventId <= 0) return "Pass an event id as ?event=.";
  const w = (q.get("world") ?? "yes").toLowerCase();
  if (w !== "yes" && w !== "no") return "world must be yes or no.";
  const side = (q.get("side") ?? "long").toLowerCase();
  if (side !== "long" && side !== "short") return "side must be long or short.";
  const usd = Number(q.get("usd") ?? q.get("amount") ?? "");
  if (needUsd && !(usd >= BLINK_LIMITS.minUsd && usd <= BLINK_LIMITS.maxUsd))
    return `Enter an amount between $${BLINK_LIMITS.minUsd} and $${BLINK_LIMITS.maxUsd}.`;
  const m = Math.max(0, Math.floor(Number(q.get("m") ?? 0) || 0));
  const lev = Math.min(BLINK_LIMITS.maxLev, Math.max(1, Math.floor(Number(q.get("lev") ?? BLINK_LIMITS.defaultLev) || BLINK_LIMITS.defaultLev)));
  return { eventId, world: w === "yes" ? 0 : 1, side, usd: Math.round((usd || 0) * 100) / 100, m, lev };
}

const u64le = (v: number) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt(v));
  return b;
};

class ReadonlyWallet {
  publicKey = Keypair.generate().publicKey;
  async signTransaction<T>(): Promise<T> {
    throw new Error("read-only wallet");
  }
  async signAllTransactions<T>(): Promise<T[]> {
    throw new Error("read-only wallet");
  }
}

let progCache: { prog: Program; pid: PublicKey; idl: Idl } | null = null;

async function program(): Promise<{ prog: Program; pid: PublicKey; idl: Idl }> {
  if (progCache) return progCache;
  const idl = await loadIdl();
  if (!idl) throw new Error("The program IDL is not available on this server.");
  const pid = envProgramId() ?? new PublicKey((idl as Idl & { address: string }).address);
  const provider = new AnchorProvider(connection(), new ReadonlyWallet() as never, { commitment: "confirmed" });
  progCache = { prog: new Program({ ...idl, address: pid.toBase58() } as Idl, provider), pid, idl };
  return progCache;
}

const has = (idl: Idl, name: string) => (idl.instructions ?? []).some((i) => i.name === name);

export interface BuiltBlink {
  tx: Transaction;
  message: string;
  minted: boolean;
}

/** What one Blink transaction asks of the relayer and the faucet, known once it has simulated. */
export interface BlinkNeeds {
  /** mints practice USDC */
  mint: boolean;
  /** the relayer pays the rent of the wallet's USDC account (it does not exist yet) */
  ata: boolean;
  /** the relayer pays the rent of the wallet's account in the event (open_account_v2) */
  worldRent: boolean;
}

/**
 * Called after the simulation passed and the relayer's spend is within bounds: claims and counts every grant the
 * transaction uses. Returns null when allowed, else a plain sentence (and has given back anything it counted).
 */
export type BlinkAuthorize = (needs: BlinkNeeds) => Promise<string | null>;

/** Token-2022 USDC account with the ImmutableOwner extension (what the ATA program creates). */
const ATA_SPACE = 170;
const WORLD_ACCOUNT_SPACE = 259;
let rentCache: { ata: number; world: number } | null = null;

/**
 * Builds the transaction for one Blink: [compute] [USDC account] [mint practice USDC] [open account] split trade.
 * Throws plain sentences for anything the wallet should be told.
 */
export async function buildBlinkTx(p: BlinkParams, ownerStr: string, authorize: BlinkAuthorize): Promise<BuiltBlink> {
  const relayer = relayerKeypair();
  if (!relayer) throw new Error("Blinks are not configured on this server yet.");
  let owner: PublicKey;
  try {
    owner = new PublicKey(ownerStr);
  } catch {
    throw new Error("That is not a valid wallet address.");
  }
  const { prog, pid, idl } = await program();
  const pda = (seeds: Buffer[]) => PublicKey.findProgramAddressSync(seeds, pid)[0];
  const configPda = pda([Buffer.from("config")]);
  const eventPda = pda([Buffer.from("event"), u64le(p.eventId)]);
  const escrowPda = pda([Buffer.from("escrow"), u64le(p.eventId)]);
  const acctPda = pda([Buffer.from("acct"), u64le(p.eventId), owner.toBuffer()]);
  const conn = connection();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const methods = prog.methods as any;

  const [snap, acctInfo, relayerLamports, latest] = await Promise.all([
    chainSnapshot(),
    conn.getAccountInfo(acctPda, "confirmed"),
    conn.getBalance(relayer.publicKey, "confirmed"),
    conn.getLatestBlockhash("confirmed"),
  ]);
  const ev = snap.events.find((e) => e.id === p.eventId);
  if (!ev) throw new Error(`Event ${p.eventId} is not listed on devnet.`);
  const now = Math.floor(Date.now() / 1000);
  if (ev.status !== "open" || now >= ev.closeTs) throw new Error("This event has stopped trading. Open ifonlymarkets.xyz for an open one.");
  if (p.m >= ev.markets.length) throw new Error("That market is not in this event.");
  if (relayerLamports < RELAYER_POLICY.relayReserveSol * 1e9) throw new Error("Our fee helper is low on devnet SOL right now. Try again a little later.");

  const usdcMint = new PublicKey(snap.config.usdcMint);
  const tokenProgram = (await conn.getAccountInfo(usdcMint, "confirmed"))?.owner ?? TOKEN_2022_PROGRAM_ID;
  if (!tokenProgram.equals(TOKEN_2022_PROGRAM_ID) && !tokenProgram.equals(TOKEN_PROGRAM_ID)) throw new Error("Unknown token program for practice USDC.");
  const ownerUsdc = getAssociatedTokenAddressSync(usdcMint, owner, true, tokenProgram);
  const [ataInfo, rent] = await Promise.all([
    conn.getAccountInfo(ownerUsdc, "confirmed"),
    rentCache
      ? Promise.resolve(rentCache)
      : Promise.all([conn.getMinimumBalanceForRentExemption(ATA_SPACE), conn.getMinimumBalanceForRentExemption(WORLD_ACCOUNT_SPACE)]).then(([ata, world]) => (rentCache = { ata, world })),
  ]);
  const bal = ataInfo
    ? await conn
        .getTokenAccountBalance(ownerUsdc, "confirmed")
        .then((b) => Number(b.value.uiAmount ?? 0))
        .catch(() => 0)
    : 0;

  // Prices: [oracle PDA, Pyth account] per market of the event, in order.
  const priceMetas: AccountMeta[] = [];
  for (const mk of ev.markets) {
    const o = snap.oracles.find((x) => x.assetId === mk.assetId);
    if (!o) throw new Error("A price feed for this event is missing.");
    priceMetas.push({ pubkey: pda([Buffer.from("oracle"), Buffer.from([mk.assetId])]), isSigner: false, isWritable: true });
    priceMetas.push({ pubkey: new PublicKey(o.pythAccount), isSigner: false, isWritable: false });
  }
  const mk = ev.markets[p.m];
  const spot = snap.oracles.find((x) => x.assetId === mk.assetId)?.price ?? 0;
  if (!(spot > 0)) throw new Error("The price feed for this market is not ready. Try again in a moment.");
  const mark = spot * (1 + (mk.skewScale > 0 ? mk.worlds[p.world].skew / mk.skewScale : 0));
  const sign = p.side === "long" ? 1 : -1;
  const size = (sign * p.usd * p.lev) / mark;
  const ixs: TransactionInstruction[] = [ComputeBudgetProgram.setComputeUnitLimit({ units: 900_000 })];
  let minted = false;
  let ataPaid = false;
  if (bal + 1e-9 < p.usd) {
    const authority = faucetKeypair();
    if (!authority) throw new Error(`This wallet has $${bal.toFixed(2)} of practice USDC and the faucet is not configured. Get practice USDC at ifonlymarkets.xyz.`);
    // the USDC account only when it does not exist yet (a once-per-wallet relayer grant, counted after simulation)
    if (!ataInfo) {
      ixs.push(createAssociatedTokenAccountIdempotentInstruction(relayer.publicKey, ownerUsdc, owner, usdcMint, tokenProgram));
      ataPaid = true;
    }
    ixs.push(createMintToInstruction(usdcMint, ownerUsdc, authority.publicKey, BigInt(BLINK_LIMITS.mintAmount) * BigInt(1_000_000), [], tokenProgram));
    minted = true;
  }

  let worldRent = false;
  if (!acctInfo) {
    if (!has(idl, "open_account_v2")) throw new Error("This wallet needs an account in the event first. Open the event at ifonlymarkets.xyz.");
    ixs.push(
      await methods
        .openAccountV2()
        .accountsPartial({ owner, payer: relayer.publicKey, event: eventPda, acct: acctPda, systemProgram: SystemProgram.programId })
        .instruction(),
    );
    worldRent = true;
  }

  const toBN = (v: number) => new BN(Math.round(v * 1_000_000).toString());
  ixs.push(
    await methods
      .split(toBN(p.usd))
      .accountsPartial({ owner, config: configPda, event: eventPda, acct: acctPda, escrow: escrowPda, ownerUsdc, usdcMint, tokenProgram })
      .instruction(),
  );
  // 50 bps of price movement around the quoted fill (the fill already includes this trade's price impact)
  const slip = 50;
  const fill = mk.skewScale > 0 ? spot * (1 + (2 * mk.worlds[p.world].skew + size) / (2 * mk.skewScale)) : mark;
  const trade = has(idl, "trade_v2")
    ? methods.tradeV2(p.world, p.m, toBN(size), toBN(fill * (1 + (sign * slip) / 10_000)))
    : methods.trade(p.world, p.m, toBN(size), slip);
  ixs.push(await trade.accountsPartial({ owner, config: configPda, event: eventPda, acct: acctPda }).remainingAccounts(priceMetas).instruction());

  const tx = new Transaction({ feePayer: relayer.publicKey, blockhash: latest.blockhash, lastValidBlockHeight: latest.lastValidBlockHeight }).add(...ixs);

  // Simulate before handing it to the wallet, so a doomed transaction is never offered, counted or signed; and bound
  // what it costs the relayer: the fee plus the rent of the accounts it is allowed to create, nothing else.
  const msg = tx.compileMessage();
  const simulate = () =>
    conn.simulateTransaction(new VersionedTransaction(msg), {
      sigVerify: false,
      replaceRecentBlockhash: true,
      commitment: "confirmed",
      accounts: { encoding: "base64", addresses: [relayer.publicKey.toBase58()] },
    });
  const [sim, feeRes] = await Promise.all([simulate(), conn.getFeeForMessage(msg, "confirmed").catch(() => ({ value: null }))]);
  if (sim.value.err) {
    const logs = (sim.value.logs ?? []).join("\n");
    const m = logs.match(/Error Message: ([^.\n]+)/);
    throw new Error(m ? `${m[1]}.` : "This trade would not go through right now. Try a smaller amount.");
  }
  const fee = feeRes.value ?? 10_000;
  const allowed = fee + (ataPaid ? rent.ata : 0) + (worldRent ? rent.world : 0);
  let spend = relayerLamports - (sim.value.accounts?.[0]?.lamports ?? -Infinity);
  if (!(spend <= allowed)) {
    // another relayed transaction may have landed between the two reads: measure once more, back to back
    const pre2 = await conn.getBalance(relayer.publicKey, "confirmed");
    const sim2 = await simulate();
    spend = sim2.value.err ? Infinity : pre2 - (sim2.value.accounts?.[0]?.lamports ?? -Infinity);
  }
  if (!(spend <= allowed)) throw new Error("This trade would cost our fee helper more than it pays. Try again in a moment.");

  // Only now: claim and count the grants (faucet and relay budgets, failing closed).
  const refused = await authorize({ mint: minted, ata: ataPaid, worldRent });
  if (refused) throw new Error(refused);

  const signers = [relayer];
  if (minted) {
    const authority = faucetKeypair()!;
    if (!authority.publicKey.equals(relayer.publicKey)) signers.push(authority);
  }
  tx.partialSign(...signers);
  const world = p.world === 0 ? "YES" : "NO";
  const sym = snap.oracles.find((x) => x.assetId === mk.assetId)?.symbol ?? "";
  const message = `${p.side === "long" ? "Long" : "Short"} ${Math.abs(size).toFixed(size >= 1 || size <= -1 ? 2 : 4)} ${sym} at ${p.lev}x in the ${world} world, with $${p.usd} split into YES$ and NO$.${
    minted ? " Includes 1,000 practice USDC." : ""
  } Devnet, practice dollars; If Only pays the fee.`;
  return { tx, message, minted };
}
