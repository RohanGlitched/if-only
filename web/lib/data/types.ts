/**
 * Typed views of the on-chain accounts (PROGRAM-SPEC.md), decoded to human units:
 * - USD amounts in dollars (program: 6 decimals)
 * - asset sizes in whole units (program: 6 decimals)
 * - prices in dollars per whole unit (program: 6 decimals)
 * - timestamps in unix seconds
 * World index 0 = YES, 1 = NO.
 */

export type World = 0 | 1;
export const YES: World = 0;
export const NO: World = 1;

export type AssetId = 0 | 1 | 2;
export const ASSETS: Record<AssetId, { symbol: string; name: string; binance: string }> = {
  0: { symbol: "SOL", name: "Solana", binance: "SOLUSDT" },
  1: { symbol: "BTC", name: "Bitcoin", binance: "BTCUSDT" },
  2: { symbol: "ETH", name: "Ether", binance: "ETHUSDT" },
};

export type EventKind = "oracle" | "manual" | "reality";
export type EventStatus = "open" | "resolved" | "landed";

export interface Config {
  admin: string;
  keeper: string;
  usdcMint: string;
  protocol: string;
  takerFeeBps: number;
  swapFeeBps: number;
  landFeeBps: number;
  feeSplit: { vault: number; protocol: number; creator: number };
  imBps: number;
  mmBps: number;
  liqPenaltyBps: number;
  maxPremiumBps: number;
  bondUsdc: number;
  /** oracle age limit in seconds for risk-reducing actions and liquidations */
  maxStaleness?: number;
  /** oracle age limit in seconds for risk-increasing actions (program default 120, capped by maxStaleness) */
  maxStalenessRisk?: number;
  /** largest vault allocation a non-admin creator may request, dollars */
  maxAllocPublic?: number;
  allowManualOracle?: boolean;
  /** v3: the swap fee rises over a pool's life by this percent of the base fee (0 = flat) */
  swapFeeRampPct?: number;
  /** v3: the ramped swap fee's cap in bps (0 = flat) */
  swapFeeMaxBps?: number;
  /** v3: oracle-event swaps stop at least this many seconds before resolution (0 = the program's 60 s floor) */
  swapCutoffMin?: number;
  /** v4: time constant of the premium EMA that values positions for liquidation, seconds (0 = 600) */
  liqEmaSecs?: number;
}

export interface OracleSample {
  ts: number;
  price: number;
}

export interface Oracle {
  address: string;
  assetId: AssetId;
  symbol: string;
  feedId: string;
  pythAccount: string;
  price: number;
  conf: number;
  publishTs: number;
  history: OracleSample[];
}

export interface Vault {
  totalShares: number;
  freeUsdc: number;
  allocated: number;
  feesEarnedYes: number;
  feesEarnedNo: number;
  pnlRealized: number;
  /** v4: USDC added with vault_donate, no shares minted (house profit returned to every LP's share price) */
  donated?: number;
}

export interface MarketWorld {
  skew: number;
  oiLong: number;
  oiShort: number;
  volumeUsd: number;
  entrySum: number;
}

export interface Market {
  assetId: AssetId;
  skewScale: number;
  worlds: [MarketWorld, MarketWorld];
}

export interface Pool {
  x: number;
  y: number;
  l0: number;
  t0: number;
  /** last L used for decay, if the program stores it; else derived */
  lastL?: number;
  volume: number;
  feesYes: number;
  feesNo: number;
}

export interface EventAccount {
  address: string;
  id: number;
  creator: string;
  question: string;
  category: number;
  sourceUrl: string;
  kind: EventKind;
  cond?: { assetId: AssetId; cmp: "gte" | "lt"; threshold: number };
  resolver?: string;
  closeTs: number;
  resolveTs: number;
  status: EventStatus;
  /** set once resolved: 0 YES, 1 NO */
  outcome: World | null;
  /** unix seconds the resolution transaction ran (0 while open) */
  resolvedTs?: number;
  /** oracle price the event resolved on, dollars (oracle events; null otherwise) */
  resolvedPrice?: number | null;
  totalSplit: number;
  markets: Market[];
  /** v4: time-weighted premium (skew / skew scale) per [world][market], and when it was last updated (0 = not started) */
  emaPrem?: [number[], number[]];
  emaTs?: number;
  ledgers: {
    vaultBal: [number, number];
    protocolBal: [number, number];
    creatorBal: [number, number];
  };
  pool: Pool | null;
  stats: {
    nAccounts: number;
    nOpen: number;
    feesTotal: [number, number];
    trades: number;
    /** lifetime odds-pool volume, dollars; kept after resolution empties the pool */
    poolVolume?: number;
  };
}

export interface Pos {
  size: number;
  entry: number;
}

export interface WorldAccount {
  address: string;
  owner: string;
  eventId: number;
  bal: [number, number];
  /** pos[world][marketIndex] */
  pos: [Pos[], Pos[]];
  landed: boolean;
  realizedPnl: [number, number];
  feesPaid: number;
}

export interface LpPosition {
  owner: string;
  shares: number;
}

export const CATEGORIES = ["Crypto", "Macro", "Sports", "Politics", "Other"] as const;
export type Category = (typeof CATEGORIES)[number];

export function categoryName(c: number): Category {
  return CATEGORIES[c] ?? "Other";
}
