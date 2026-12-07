import type { Config, EventAccount, LpPosition, Oracle, Vault, WorldAccount } from "./types";
import type { Indexer } from "./indexer";

export type DataMode = "mock" | "chain";

export interface Snapshot {
  mode: DataMode;
  /** unix seconds the snapshot describes */
  now: number;
  /** chain slot, when live */
  slot?: number;
  programId: string;
  config: Config;
  oracles: Oracle[];
  vault: Vault;
  events: EventAccount[];
  /** event ids to feature first (landing hero), from the deployment listing */
  flagship?: number[];
}

export interface DataSource {
  mode: DataMode;
  snapshot(): Promise<Snapshot>;
  account(eventId: number, owner: string): Promise<WorldAccount | null>;
  accounts(owner: string): Promise<WorldAccount[]>;
  lp(owner: string): Promise<LpPosition | null>;
  indexer: Indexer;
}

/**
 * Which data the app reads. "chain" is the live devnet program; "mock" is the dev-only simulator.
 * The mode is shown in the top bar whenever it is not live.
 */
export function dataMode(): DataMode {
  const v = process.env.NEXT_PUBLIC_IFONLY_DATA;
  return v === "mock" ? "mock" : v === "chain" ? "chain" : DEFAULT_MODE;
}

/** Live devnet by default; set NEXT_PUBLIC_IFONLY_DATA=mock for the dev-only preview simulator. */
export const DEFAULT_MODE: DataMode = "chain";
