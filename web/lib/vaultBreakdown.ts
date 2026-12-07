/**
 * The World Vault's result per landed event, the way an LP reads it, and totals by event type.
 * Pure types and arithmetic shared by the server route (/api/vault/breakdown) and the pages.
 *
 * For one landed event, in the world that happened (w):
 *   vault result = vault fees + odds-pool result + liquidation penalties + branch result
 * - vault fees: the vault's share (70%) of fees booked in world w;
 * - odds-pool result: the reserve the pool handed back in world w at resolution minus the reserve it was seeded
 *   with in that world. Negative when traders moved the odds toward the outcome (loss-versus-rebalancing);
 * - liquidation penalties: penalties taken from accounts liquidated in world w;
 * - branch result: the remainder, the vault's result as the other side of the branch perps (positive when traders lost).
 * House net = vault result + the house market makers' result in the same event, when the keeper's sweep reports it.
 */

export type EventType = "flash" | "daily" | "weekly" | "macro";

export interface VaultEventRow {
  eventId: number;
  question: string;
  type: EventType;
  outcome: "yes" | "no";
  /** USDC the vault allocated to the event */
  allocated: number | null;
  /** USDC returned to the vault at land_vault */
  returned: number | null;
  /** returned − allocated, as the program books it (VaultLanded.vault_pnl) */
  vaultResult: number | null;
  vaultFees: number;
  poolResult: number | null;
  liquidationPenalties: number;
  /** the vault's result as the other side of the branch perps, positive when traders lost: vaultResult − vaultFees − poolResult − liquidationPenalties */
  branchResult: number | null;
  /** the house market makers' result in this event (keeper sweep), null when not reported */
  houseBotsResult: number | null;
  /** vaultResult + houseBotsResult */
  houseNet: number | null;
  /** vault fees per dollar allocated */
  feesPerDollar: number | null;
  branchVolume: number;
  poolVolume: number;
  landVaultSig: string | null;
  createSig: string | null;
  resolveTs: number;
  landedTs: number | null;
}

export interface VaultTypeTotal {
  type: EventType;
  events: number;
  allocated: number;
  vaultFees: number;
  vaultResult: number;
  poolResult: number;
  feesPerDollar: number | null;
  resultPerDollar: number | null;
}

export interface VaultBreakdown {
  generated_at: number;
  rows: VaultEventRow[];
  byType: VaultTypeTotal[];
  totals: {
    events: number;
    allocated: number;
    vaultFees: number;
    poolResult: number;
    liquidationPenalties: number;
    branchResult: number;
    vaultResult: number;
    houseBotsResult: number | null;
    houseNet: number | null;
  };
  /** true when every row's pieces were read; false while some are still being looked up */
  complete: boolean;
  sweepsSource: "iff_sweeps" | null;
}

/** flash ≤ 2 h of life, daily ≤ 2 days, weekly beyond; macro for events with a named resolver. */
export function eventType(kind: string, lifeSec: number): EventType {
  if (kind === "manual") return "macro";
  if (lifeSec <= 2 * 3600) return "flash";
  if (lifeSec <= 2 * 86400) return "daily";
  return "weekly";
}

const sum = (a: (number | null)[]) => a.reduce<number>((s, x) => s + (x ?? 0), 0);

export function totalsByType(rows: VaultEventRow[]): VaultTypeTotal[] {
  const order: EventType[] = ["flash", "daily", "weekly", "macro"];
  return order
    .map((type) => {
      const r = rows.filter((x) => x.type === type);
      const allocated = sum(r.map((x) => x.allocated));
      const vaultFees = sum(r.map((x) => x.vaultFees));
      const vaultResult = sum(r.map((x) => x.vaultResult));
      return {
        type,
        events: r.length,
        allocated,
        vaultFees,
        vaultResult,
        poolResult: sum(r.map((x) => x.poolResult)),
        feesPerDollar: allocated > 0 ? vaultFees / allocated : null,
        resultPerDollar: allocated > 0 ? vaultResult / allocated : null,
      };
    })
    .filter((t) => t.events > 0);
}

export function totalsOf(rows: VaultEventRow[]): VaultBreakdown["totals"] {
  const bots = rows.filter((r) => r.houseBotsResult !== null);
  return {
    events: rows.length,
    allocated: sum(rows.map((r) => r.allocated)),
    vaultFees: sum(rows.map((r) => r.vaultFees)),
    poolResult: sum(rows.map((r) => r.poolResult)),
    liquidationPenalties: sum(rows.map((r) => r.liquidationPenalties)),
    branchResult: sum(rows.map((r) => r.branchResult)),
    vaultResult: sum(rows.map((r) => r.vaultResult)),
    houseBotsResult: bots.length ? sum(bots.map((r) => r.houseBotsResult)) : null,
    houseNet: bots.length ? sum(bots.map((r) => r.houseNet)) : null,
  };
}

export const EVENT_TYPE_LABEL: Record<EventType, string> = {
  flash: "Flash (up to 2 hours)",
  daily: "Daily (up to 2 days)",
  weekly: "Weekly",
  macro: "Macro (Fed, CPI)",
};
