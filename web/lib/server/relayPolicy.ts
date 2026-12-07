/**
 * What the fee relayer will co-sign. Pure checks on a decoded legacy transaction; /api/relay adds the
 * simulation and balance checks. Server only.
 *
 * - The relayer appears only as the fee payer, and as the payer (index 0) of an associated-token-account
 *   create-idempotent for the signer's own account of our USDC mint. It is never an account in our program's
 *   instructions, so it never pays rent there and can never be debited by them.
 * - Program instructions are allowlisted by Anchor discriminator: the user actions only.
 * - ComputeBudget is allowed with a capped unit price and limit. Nothing else is allowed: no System
 *   transfers, no Token instructions (so no CloseAccount, SetAuthority or Approve).
 */
import { ComputeBudgetProgram, PublicKey, type Transaction } from "@solana/web3.js";
import { ASSOCIATED_TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import idl from "@/lib/idl/if_only.json";

/** User instructions the relayer pays fees for. Admin, keeper, creator and liquidation instructions are not relayed. */
export const RELAYED_IX = ["open_account", "close_account", "split", "merge", "swap", "trade", "land", "vault_deposit", "vault_withdraw", "resolve_oracle"] as const;
/** Instructions anyone may crank without signing: the relayer pays their fee (rate limited). */
const PERMISSIONLESS = new Set(["resolve_oracle"]);
export const MAX_CU_PRICE_MICROLAMPORTS = 50_000;
export const MAX_CU_LIMIT = 600_000;
export const MAX_IXS = 12;

const DISC = new Map<string, string>(
  (idl as { instructions: { name: string; discriminator: number[] }[] }).instructions
    .filter((i) => (RELAYED_IX as readonly string[]).includes(i.name))
    .map((i) => [Buffer.from(i.discriminator).toString("hex"), i.name]),
);

export interface PolicyOk {
  ok: true;
  /** wallets that signed besides the relayer */
  owners: string[];
  /** owner ATAs the relayer is asked to create (rent it may pay) */
  ataCreates: { owner: string; ata: string }[];
  /** program instruction names, in order */
  names: string[];
}
export interface PolicyErr {
  ok: false;
  error: string;
}

export function checkRelayPolicy(tx: Transaction, relayer: PublicKey, programId: PublicKey, usdcMint: PublicKey | null): PolicyOk | PolicyErr {
  const bad = (error: string): PolicyErr => ({ ok: false, error });
  if (!tx.feePayer || !tx.feePayer.equals(relayer)) return bad("The fee payer must be the relayer returned by GET /api/relay.");
  if (!tx.recentBlockhash) return bad("The transaction has no recent blockhash.");
  if (tx.instructions.length === 0 || tx.instructions.length > MAX_IXS) return bad(`Send between 1 and ${MAX_IXS} instructions.`);

  const signers = new Set<string>();
  for (const ix of tx.instructions) for (const k of ix.keys) if (k.isSigner && !k.pubkey.equals(relayer)) signers.add(k.pubkey.toBase58());

  const ataCreates: PolicyOk["ataCreates"] = [];
  const names: string[] = [];
  let cuPrice = 0;
  let cuLimit = 0;
  let programIxs = 0;

  for (const ix of tx.instructions) {
    const prog = ix.programId;
    const relayerAt = ix.keys.findIndex((k) => k.pubkey.equals(relayer));

    if (prog.equals(ComputeBudgetProgram.programId)) {
      if (ix.keys.length) return bad("Compute budget instructions take no accounts.");
      const d = ix.data;
      if (d[0] === 2 && d.length === 5) {
        if (cuLimit) return bad("Set the compute limit once.");
        cuLimit = d.readUInt32LE(1);
        if (cuLimit > MAX_CU_LIMIT) return bad(`The relayer pays for at most ${MAX_CU_LIMIT.toLocaleString("en-US")} compute units.`);
      } else if (d[0] === 3 && d.length === 9) {
        if (cuPrice) return bad("Set the compute unit price once.");
        const price = d.readBigUInt64LE(1);
        if (price > BigInt(MAX_CU_PRICE_MICROLAMPORTS)) return bad("That priority fee is higher than the relayer pays.");
        cuPrice = Number(price);
      } else return bad("Only compute limit and compute price instructions are relayed.");
      continue;
    }

    if (prog.equals(ASSOCIATED_TOKEN_PROGRAM_ID)) {
      // CreateIdempotent: data [1]; keys: payer, ata, owner, mint, system, token program
      if (!usdcMint) return bad("The relayer is not set up to create token accounts.");
      if (ix.data.length !== 1 || ix.data[0] !== 1 || ix.keys.length !== 6) return bad("Only creating your own USDC account is relayed.");
      const [payer, ata, owner, mint, , tokenProg] = ix.keys.map((k) => k.pubkey);
      if (!mint.equals(usdcMint)) return bad("Only accounts for practice USDC are created by the relayer.");
      if (!tokenProg.equals(TOKEN_2022_PROGRAM_ID) && !tokenProg.equals(TOKEN_PROGRAM_ID)) return bad("Unknown token program.");
      if (!signers.has(owner.toBase58())) return bad("The relayer only creates token accounts for the wallet that signs.");
      if (!getAssociatedTokenAddressSync(mint, owner, true, tokenProg).equals(ata)) return bad("That is not the wallet's own USDC account.");
      if (ix.keys.slice(1).some((k) => k.pubkey.equals(relayer))) return bad("The relayer can only pay for this account.");
      if (!payer.equals(relayer) && !signers.has(payer.toBase58())) return bad("The account's payer must sign.");
      if (payer.equals(relayer)) ataCreates.push({ owner: owner.toBase58(), ata: ata.toBase58() });
      continue;
    }

    if (prog.equals(programId)) {
      if (relayerAt >= 0) return bad("The relayer pays fees only; it cannot be an account in an If Only instruction.");
      const name = DISC.get(Buffer.from(ix.data.subarray(0, 8)).toString("hex"));
      if (!name) return bad("The relayer pays only for trading actions: split, merge, swap, trade, landing and the vault.");
      // land: the owner cranks their own landing (cranker = owner); close_account: the owner signs
      if (name === "land" && !(ix.keys[0]?.isSigner && ix.keys[4] && ix.keys[0].pubkey.equals(ix.keys[4].pubkey)))
        return bad("Land your own account: the cranker must be the owner.");
      if (name === "close_account" && !ix.keys[0]?.isSigner) return bad("Only the owner can close an account.");
      names.push(name);
      programIxs++;
      continue;
    }

    return bad("This transaction calls a program the relayer does not pay for.");
  }
  if (programIxs === 0) return bad("The transaction has no If Only action.");
  if (signers.size === 0 && !names.every((n) => PERMISSIONLESS.has(n))) return bad("The transaction must be signed by the wallet that owns the accounts.");
  if (new Set(ataCreates.map((a) => a.ata)).size !== ataCreates.length) return bad("Create each account once.");
  return { ok: true, owners: [...signers], ataCreates, names };
}
