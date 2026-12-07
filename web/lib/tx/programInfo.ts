import { PublicKey } from "@solana/web3.js";
import idl from "@/lib/idl/if_only.json";

/** Program id: env NEXT_PUBLIC_IFONLY_PROGRAM_ID, else the address in the bundled IDL. */
export const PROGRAM_ID_STR: string = process.env.NEXT_PUBLIC_IFONLY_PROGRAM_ID || (idl as { address: string }).address;
export const PROGRAM_ID = new PublicKey(PROGRAM_ID_STR);

/** Pyth sponsored PriceUpdateV2 accounts on devnet, by asset id (0 SOL, 1 BTC, 2 ETH). Fallback when an oracle account cannot be read. */
export const PYTH_DEVNET: Record<number, PublicKey> = {
  0: new PublicKey("7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE"),
  1: new PublicKey("4cSM2e6rvbGQUFiJbqytoVMi5GgghSMr8LwVrT9VPSPo"),
  2: new PublicKey("42amVS4KgzR9rA28tkVYqVXjq9Qa8dcZQMbH5EYFX6XC"),
};

export const REALITY_ID = 0;
