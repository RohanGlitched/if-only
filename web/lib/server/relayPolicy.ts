/**
 * What the fee relayer will co-sign. Pure checks on a decoded legacy transaction; /api/relay adds the
 * simulation and balance checks. Server only.
 *
 * - The relayer appears only as the fee payer and (program v3) as the `payer` (index 1) of open_account_v2 and
 *   land_v2. It never pays for a token account here: the faucet creates each wallet's USDC account once, and a
 *   create-idempotent in a relayed transaction must be paid by the signing wallet (a no-op when the account exists). There the program records it as the account's rent payer, and close_account
 *   refunds the rent only to it, so a wallet cannot farm the rent the relayer sponsors. It is never any other
 *   account in our program's instructions.
 * - Program instructions are allowlisted by Anchor discriminator: the user actions only.
 * - ComputeBudget is allowed with a capped unit price and limit. Nothing else is allowed: no System
 *   transfers, no Token instructions (so no CloseAccount, SetAuthority or Approve).
 */
import { ComputeBudgetProgram, PublicKey, type Transaction } from "@solana/web3.js";
import { ASSOCIATED_TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import idl from "@/lib/idl/if_only.json";

/** User instructions the relayer pays fees for. Admin, keeper, creator and liquidation instructions are not relayed. */
export const RELAYED_IX = [
  "open_account",
  "open_account_v2",
  "close_account",
  "split",
  "merge",
  "swap",
  "trade",
  "trade_v2",
  "land",
  "land_v2",
  "vault_deposit",
  "vault_withdraw",
  "resolve_oracle",
] as const;
/**
 * v3 instructions where the relayer may be the rent `payer` (key index 1), and the key index of the account that
 * may be created with that rent: open_account_v2 → acct (3), land_v2 → reality_acct (7).
 */
const RENT_PAYER_IX: Record<string, number> = { open_account_v2: 3, land_v2: 7 };
/** Named accounts of land_v2; remaining accounts follow (v4: the owner's USDC account first, for a cash landing). */
const LAND_V2_ACCOUNTS =
  (idl as { instructions: { name: string; accounts: unknown[] }[] }).instructions.find((i) => i.name === "land_v2")?.accounts.length ?? 13;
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
  /** v3: program accounts the relayer may pay rent for (open_account_v2 acct, land_v2 reality_acct), with their owner */
  rentCreates: { owner: string; account: string; ix: string }[];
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

  const rentCreates: PolicyOk["rentCreates"] = [];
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
      // The relayer never pays token-account rent (the faucet creates the account once, with its own budget).
      if (payer.equals(relayer)) return bad("The relayer does not pay for token accounts. Get practice dollars from the faucet first: it sets up your USDC account.");
      if (!signers.has(payer.toBase58())) return bad("The account's payer must sign.");
      continue;
    }

    if (prog.equals(programId)) {
      const name = DISC.get(Buffer.from(ix.data.subarray(0, 8)).toString("hex"));
      if (!name) return bad("The relayer pays only for trading actions: split, merge, swap, trade, landing and the vault.");
      const createdAt = RENT_PAYER_IX[name];
      if (createdAt !== undefined) {
        // v3: the relayer may be the rent payer (index 1, signer, writable) and nothing else in this instruction.
        const at = ix.keys.map((k, i) => (k.pubkey.equals(relayer) ? i : -1)).filter((i) => i >= 0);
        if (at.some((i) => i !== 1)) return bad("The relayer can only be the rent payer of this account.");
        const owner = ix.keys[0];
        if (!owner?.isSigner || owner.pubkey.equals(relayer)) return bad("The wallet that owns the account must sign.");
        if (name === "land_v2" && !(ix.keys[5] && owner.pubkey.equals(ix.keys[5].pubkey))) return bad("Land your own account: the cranker must be the owner.");
        // v4 cash landing: the first remaining account may be the owner's own USDC account (writable); any other
        // writable extra account is refused, so a landing can only pay the wallet that lands it. A cash landing
        // creates no Reality account, so no rent is allowed for it (the spend bound then refuses one that would).
        let cashLanding = false;
        if (name === "land_v2" && usdcMint) {
          const extra = ix.keys.slice(LAND_V2_ACCOUNTS);
          const own = [TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID].map((tp) => getAssociatedTokenAddressSync(usdcMint, owner.pubkey, true, tp));
          if (extra.some((k, i) => k.isWritable && !(i === 0 && own.some((o) => o.equals(k.pubkey))))) return bad("A landing can only pay the wallet's own USDC account.");
          cashLanding = !!extra[0]?.isWritable;
        }
        if (at.length === 1 && ix.keys[createdAt] && !cashLanding) rentCreates.push({ owner: owner.pubkey.toBase58(), account: ix.keys[createdAt].pubkey.toBase58(), ix: name });
        names.push(name);
        programIxs++;
        continue;
      }
      if (relayerAt >= 0) return bad("The relayer pays fees only; it cannot be an account in an If Only instruction.");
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
  if (new Set(rentCreates.map((a) => a.account)).size !== rentCreates.length) return bad("Create each account once.");
  // Rent is sponsored for at most two accounts per transaction, and at most two wallets sign besides the relayer.
  if (rentCreates.length > 2) return bad("The relayer sponsors at most two new accounts per transaction.");
  if (signers.size > 2) return bad("At most two wallets can sign a relayed transaction.");
  return { ok: true, owners: [...signers], rentCreates, names };
}
