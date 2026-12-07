/**
 * Unit economics and break-even maths, from the on-chain Config and measured chain costs (/api/facts).
 * Pure functions with no React, so any page can show them. Nothing here is a forecast. It works out what
 * the parameters imply for the inputs a reader types.
 */
import type { Config } from "@/lib/data/types";

const LAMPORTS = 1_000_000_000;

/** Fee schedule and split as the program charges them. */
export interface FeeParams {
  takerBps: number;
  swapBps: number;
  landBps: number;
  /** shares of every fee, summing to 1 */
  split: { vault: number; protocol: number; creator: number };
}

export function feeParams(c: Pick<Config, "takerFeeBps" | "swapFeeBps" | "landFeeBps" | "feeSplit"> | null | undefined): FeeParams {
  const s = c?.feeSplit;
  const tot = s ? s.vault + s.protocol + s.creator : 0;
  return {
    takerBps: c?.takerFeeBps ?? 6,
    swapBps: c?.swapFeeBps ?? 30,
    landBps: c?.landFeeBps ?? 2,
    split: tot > 0 ? { vault: s!.vault / tot, protocol: s!.protocol / tot, creator: s!.creator / tot } : { vault: 0.7, protocol: 0.2, creator: 0.1 },
  };
}

/** Share of volume by kind. Shares need not sum to 1; they are normalised. */
export interface FeeMix {
  /** branch and Reality perp trades */
  perp: number;
  /** odds swaps */
  swap: number;
  /** balances moved by landing */
  land: number;
}

export const DEFAULT_MIX: FeeMix = { perp: 0.85, swap: 0.1, land: 0.05 };

/** Blended fee in bps of volume for a mix. */
export function blendedBps(p: FeeParams, mix: FeeMix): number {
  const t = mix.perp + mix.swap + mix.land;
  if (!(t > 0)) return 0;
  return (mix.perp * p.takerBps + mix.swap * p.swapBps + mix.land * p.landBps) / t;
}

export interface BreakEvenInput {
  /** dollars of volume per day */
  dailyVolume: number;
  mix: FeeMix;
  /** fixed costs per month in dollars (infra, oracle API keys, people) */
  monthlyCost: number;
  /** average trade size in dollars, for the per-trade network cost */
  avgTrade: number;
  /** network fee per relayed trade, lamports (measured: 2 signatures) */
  relayLamports: number;
  /** SOL price in dollars */
  solUsd: number;
  /**
   * Share of the creator's 10% that the protocol keeps. 1 while the team creates every event (today), 0 once
   * outside creators list events.
   */
  creatorToTeam: number;
}

export interface BreakEven {
  blendedBps: number;
  /** team take per dollar of volume: protocol share plus the creator share it keeps */
  takeBps: number;
  feesPerDay: number;
  teamPerDay: number;
  networkPerDay: number;
  teamNetPerMonth: number;
  /** daily volume at which team take covers fixed costs plus network fees; null if each trade loses money */
  breakEvenDailyVolume: number | null;
}

/** Break-even: fixed cost ÷ (blended bps × team share − network cost per dollar traded) = volume needed. */
export function breakEven(p: FeeParams, x: BreakEvenInput): BreakEven {
  const bps = blendedBps(p, x.mix);
  const share = p.split.protocol + p.split.creator * Math.max(0, Math.min(1, x.creatorToTeam));
  const takeBps = bps * share;
  const feesPerDay = (x.dailyVolume * bps) / 10_000;
  const teamPerDay = (x.dailyVolume * takeBps) / 10_000;
  const netPerTrade = (x.relayLamports / LAMPORTS) * x.solUsd;
  const trades = x.avgTrade > 0 ? x.dailyVolume / x.avgTrade : 0;
  const networkPerDay = trades * netPerTrade;
  const teamNetPerMonth = (teamPerDay - networkPerDay) * 30;
  const perDollar = takeBps / 10_000 - (x.avgTrade > 0 ? netPerTrade / x.avgTrade : 0);
  const breakEvenDailyVolume = perDollar > 0 ? x.monthlyCost / 30 / perDollar : null;
  return { blendedBps: bps, takeBps, feesPerDay, teamPerDay, networkPerDay, teamNetPerMonth, breakEvenDailyVolume };
}

/** Per-trade breakdown for one trade size: fee, the split, network cost, and what the protocol keeps. */
export function perTrade(p: FeeParams, size: number, relayLamports: number, solUsd: number) {
  const fee = (size * p.takerBps) / 10_000;
  const network = (relayLamports / LAMPORTS) * solUsd;
  return {
    fee,
    vault: fee * p.split.vault,
    protocol: fee * p.split.protocol,
    creator: fee * p.split.creator,
    network,
    protocolNet: fee * p.split.protocol - network,
  };
}

/** Account rent in SOL and dollars, from lamports read on chain. Refundable when the account closes. */
export function rentUsd(lamports: number | null | undefined, solUsd: number | null | undefined): { sol: number; usd: number | null } | null {
  if (!lamports) return null;
  const sol = lamports / LAMPORTS;
  return { sol, usd: solUsd ? sol * solUsd : null };
}

/**
 * The take that actually settles. A fee is booked inside a world and only the world that happens pays out, so the
 * fees a business keeps are the odds-weighted ones. Effective bps = odds-weighted fees ÷ reported volume; the team's
 * part is the protocol share plus the creator share it keeps while it lists every event.
 */
export interface EffectiveTake {
  /** odds-weighted fees per dollar of reported volume, in bps */
  bps: number;
  /** the team's part of that, in bps */
  teamBps: number;
  /** the share of each fee the team keeps (protocol + creator kept) */
  teamShare: number;
}

export function effectiveTake(weightedFees: number, volume: number, p: FeeParams, creatorToTeam = 1): EffectiveTake | null {
  if (!(volume > 0) || !(weightedFees >= 0)) return null;
  const bps = (weightedFees / volume) * 10_000;
  const teamShare = p.split.protocol + p.split.creator * Math.max(0, Math.min(1, creatorToTeam));
  return { bps, teamBps: bps * teamShare, teamShare };
}

/**
 * Daily volume at which the team's effective take covers a monthly cost plus the network fee of each relayed trade.
 * Null when each traded dollar loses money after network cost.
 */
export function breakEvenAtTake(teamBps: number, monthlyCost: number, avgTrade: number, relayLamports: number, solUsd: number): number | null {
  const netPerDollar = avgTrade > 0 ? ((relayLamports / LAMPORTS) * solUsd) / avgTrade : 0;
  const perDollar = teamBps / 10_000 - netPerDollar;
  return perDollar > 0 ? monthlyCost / 30 / perDollar : null;
}

/** The ramped swap fee: base at pool open, rising to the cap at resolution (v3 Config). Flat when no ramp is set. */
export function swapFeeRange(c: Pick<Config, "swapFeeBps" | "swapFeeRampPct" | "swapFeeMaxBps"> | null | undefined): { open: number; max: number } {
  const open = c?.swapFeeBps ?? 30;
  // v3 is live with a 200% ramp to 90 bps; an older decoder that leaves the fields undefined still reads v3
  const ramp = c?.swapFeeRampPct ?? 200;
  const cap = c?.swapFeeMaxBps ?? 90;
  if (!ramp && !cap) return { open, max: open };
  const ramped = open * (1 + ramp / 100);
  return { open, max: Math.max(open, cap > 0 ? Math.min(cap, ramped) : ramped) };
}
