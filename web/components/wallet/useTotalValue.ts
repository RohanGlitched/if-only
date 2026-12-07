"use client";

import { useMemo } from "react";
import { useData } from "@/components/data/DataProvider";
import { useUserState } from "@/lib/tx/useTrader";
import { deriveAccount } from "@/lib/data/derive";
import { totalValue } from "@/lib/data/trading";

export interface TotalValue {
  /** USDC in the wallet plus everything in events and Reality */
  total: number;
  usdc: number;
  /** odds-weighted equity in open events plus the winning world of resolved, not yet landed ones */
  inEvents: number;
  /** equity in Reality (deposits and landed positions) */
  inReality: number;
  loading: boolean;
}

/**
 * What the connected wallet is worth today, the same way the portfolio counts it: USDC, plus each open event at
 * p × YES-world equity + (1 − p) × NO-world equity, plus Reality equity. A split moves dollars, it does not lose them.
 */
export function useTotalValue(): TotalValue {
  const { usdc, accounts, loading } = useUserState();
  const { views, snapshot } = useData();
  return useMemo(
    () => ({ ...totalValue(usdc, accounts, views, deriveAccount, snapshot?.config.imBps, snapshot?.config.mmBps), loading }),
    [usdc, accounts, views, snapshot, loading],
  );
}
