import { PublicKey } from "@solana/web3.js";
import idl from "../idl/if_only.json";

export const PROGRAM_ID = new PublicKey((idl as any).address);
/** Pyth Solana receiver (owner of the sponsored PriceUpdateV2 accounts). */
export const PYTH_RECEIVER = new PublicKey("rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ");

export const ASSETS = ["SOL", "BTC", "ETH"] as const;
export type AssetSymbol = (typeof ASSETS)[number];
export const ASSET_ID: Record<AssetSymbol, number> = { SOL: 0, BTC: 1, ETH: 2 };

/** Pyth sponsored PriceUpdateV2 accounts on devnet and their feed ids. */
export const PYTH_DEVNET: Record<AssetSymbol, { account: PublicKey; feedId: string }> = {
  SOL: {
    account: new PublicKey("7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE"),
    feedId: "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d",
  },
  BTC: {
    account: new PublicKey("4cSM2e6rvbGQUFiJbqytoVMi5GgghSMr8LwVrT9VPSPo"),
    feedId: "e62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43",
  },
  ETH: {
    account: new PublicKey("42amVS4KgzR9rA28tkVYqVXjq9Qa8dcZQMbH5EYFX6XC"),
    feedId: "ff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace",
  },
};

export const YES = 0;
export const NO = 1;
export const REALITY_ID = 0n;

export const KIND = { ORACLE: 0, MANUAL: 1, REALITY: 2 } as const;
export const STATUS = { OPEN: 0, RESOLVED: 1, LANDED: 2 } as const;
export const CMP = { GTE: 0, LT: 1 } as const;
export const SOURCE = { PYTH: 0, MANUAL: 1 } as const;
export const CATEGORY = { CRYPTO: 0, MACRO: 1, SPORTS: 2, POLITICS: 3, OTHER: 4 } as const;

const u64le = (v: bigint | number) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt(v));
  return b;
};

const pda = (seeds: (Buffer | Uint8Array)[], programId: PublicKey) => PublicKey.findProgramAddressSync(seeds, programId)[0];

export const configPda = (programId = PROGRAM_ID) => pda([Buffer.from("config")], programId);
export const vaultPda = (programId = PROGRAM_ID) => pda([Buffer.from("vault")], programId);
export const vaultUsdcPda = (programId = PROGRAM_ID) => pda([Buffer.from("vault_usdc")], programId);
export const oraclePda = (assetId: number, programId = PROGRAM_ID) => pda([Buffer.from("oracle"), Buffer.from([assetId])], programId);
export const eventPda = (eventId: bigint | number, programId = PROGRAM_ID) => pda([Buffer.from("event"), u64le(eventId)], programId);
export const escrowPda = (eventId: bigint | number, programId = PROGRAM_ID) => pda([Buffer.from("escrow"), u64le(eventId)], programId);
export const accountPda = (eventId: bigint | number, owner: PublicKey, programId = PROGRAM_ID) =>
  pda([Buffer.from("acct"), u64le(eventId), owner.toBuffer()], programId);
export const lpPda = (owner: PublicKey, programId = PROGRAM_ID) => pda([Buffer.from("lp"), owner.toBuffer()], programId);
