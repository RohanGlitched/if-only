import type { TransactionInstruction } from "@solana/web3.js";
import type { Action } from "./useTrader";

/**
 * Instruction builders for the live program. Wired to the program SDK (iff/sdk) once its IDL is published.
 * Each action maps to one program instruction (plus open_account when the world account does not exist).
 */
export async function buildInstructions(a: Action, owner: string): Promise<TransactionInstruction[]> {
  void owner;
  throw new Error(`Live ${a.kind} is not connected yet in this build.`);
}
