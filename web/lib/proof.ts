"use client";

import { useMemo } from "react";
import { useData } from "@/components/data/DataProvider";
import { useIndexed } from "@/components/pages/common";
import { useBots } from "@/components/data/Bots";
import { useStatsSummary, type PeopleSplit } from "@/lib/statsSummary";

/** Test files in iff/tests and their case counts, run with anchor-bankrun against the compiled program. */
export const TESTS = [
  { name: "Branch perps", n: 10, what: "skew pricing, the 70/20/10 fee split, P&L round trips, flips, slippage and margin rejects, the premium cap, liquidation, the vault guard, stale prices" },
  { name: "pm-AMM", n: 8, what: "seeding at p0, swap quotes against the TypeScript math, invariant after swaps, time decay, min_out, 1/p margin, close time" },
  { name: "Resolution, landing, hostile accounts", n: 17, what: "the canonical Pyth update first and the sample fallback only after resolve_ts + 300 s, resolver rights, the void world, landing at entry price, land_vault conservation, fee claims, bonds, LP withdrawals, wrong mints, mismatched PDAs, bad price accounts" },
  { name: "Security regressions", n: 22, what: "the u64 swap exploit, swap caps, public-event limits, slashable bonds, margin at exit price, liquidation hunting, 120-second staleness and confidence checks, debt carried at landing, LP lock, fills clamped to the world's side of the threshold" },
  { name: "Program v3", n: 10, what: "relayer-sponsored rent and its refund, rent reclaim, land_v2, minority close at the premium cap, same-slot liquidation guards, worst-price limit, fresh prices for every touched market, straddle into Reality, the vault free-USDC floor, the swap fee ramp and cut-off" },
  { name: "Program v4", n: 19, what: "vault-owned pool re-pricing (an arbitrageur takes $1,961.64 from a fresh pool; the vault re-pricing to the same odds loses $0.00), vault_donate with no shares, liquidation on the EMA premium with the worse of the live and EMA fills and the vault backstop, same-slot guards, immediate resolution from a stored straddling sample, cash landing to the owner, sweep_rent, the legacy trade switch, the R3 pair paths" },
  { name: "Conservation fuzz", n: 1, what: "240 random steps across events and worlds, checking every ledger against its escrow after each step" },
];
export const TEST_COUNT = TESTS.reduce((s, t) => s + t.n, 0);

/** Labels used for the same figure on every page. */
export const LABEL = {
  volume: "Volume traded",
  wallets: "Unique wallets",
  landed: "Events landed",
  feesWeighted: "Fees, odds-weighted",
  protocol: "Protocol revenue",
  vault: "Vault share of fees",
  creator: "Creator share of fees",
} as const;

export const TIP = {
  volume: "Dollar value traded in both worlds of every listed event, in the odds pools and in Reality perps. Read from the program's per-market counters.",
  wallets: "Distinct wallets that have traded at least once, counted once across all events. House market makers are included and labelled.",
  landed: "Events that resolved and moved their winning world into Reality.",
  feesWeighted:
    "Fees are booked inside each world, and the world that does not happen voids its fees. So each open event counts p × fees in the YES world + (1 − p) × fees in the NO world, with p from the odds pool. Resolved events count the winning world; Reality counts in full.",
  protocol: "20% of every fee goes to the protocol. This is the protocol's cut of fees, odds-weighted.",
  vault: "70% of every fee goes to the World Vault, the liquidity providers on the other side of every trade.",
  creator: "10% of every fee goes to the event's creator.",
};

export interface Proof {
  volume: number;
  /**
   * Distinct wallets, each counted once: from the indexer's lifetime summary when it has one (so every page shows the
   * same figure), else from the leaderboard. `people` is every wallet other than the labelled bots; `split` separates
   * outside traders from the team's own test wallets once the keeper labels them.
   */
  wallets: { total: number; bots: number; people: number; split: PeopleSplit | null; source: "summary" | "leaderboard" } | null;
  landed: number;
  open: number;
  fees: { weighted: number; vault: number; protocol: number; creator: number; yes: number; no: number; reality: number };
  split: { vault: number; protocol: number; creator: number };
}

/**
 * One source for the headline figures on the landing page, /stats and /vault, so they always agree:
 * chain counters for money, the indexer's leaderboard for unique wallets.
 */
export function useProof(): Proof | null {
  const { views, snapshot } = useData();
  const bots = useBots();
  const { data: board } = useIndexed((ix) => ix.leaderboard({ limit: 200 }), [], 60_000);
  const summary = useStatsSummary();
  return useMemo(() => {
    if (!snapshot) return null;
    const split = snapshot.config.feeSplit ?? { vault: 70, protocol: 20, creator: 10 };
    let volume = 0;
    let weighted = 0;
    let yes = 0;
    let no = 0;
    let reality = 0;
    let landed = 0;
    let open = 0;
    for (const v of views) {
      volume += v.volume;
      weighted += v.expectedRevenue;
      if (v.event.kind === "reality") reality += v.feesYes;
      else {
        yes += v.feesYes;
        no += v.feesNo;
        if (v.event.status === "landed") landed++;
        if (v.event.status === "open") open++;
      }
    }
    let wallets: Proof["wallets"] = null;
    if (summary) {
      wallets = { total: summary.uniqueWallets, bots: summary.uniqueBots, people: summary.uniqueOther, split: summary.people, source: "summary" };
    } else if (board && summary === null) {
      const isBot = (r: { owner: string; bot: boolean }) => r.bot || bots.has(r.owner);
      const nb = board.filter(isBot).length;
      wallets = { total: board.length, bots: nb, people: board.length - nb, split: null, source: "leaderboard" };
    }
    return {
      volume,
      wallets,
      landed,
      open,
      fees: {
        weighted,
        vault: (weighted * split.vault) / 100,
        protocol: (weighted * split.protocol) / 100,
        creator: (weighted * split.creator) / 100,
        yes,
        no,
        reality,
      },
      split,
    };
  }, [views, snapshot, board, bots, summary]);
}
