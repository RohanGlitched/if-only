import type { ProgramEvent } from "./events";

const usd = (v: number) => `$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * The landing toast, from the program's Landed event: v4 pays a landing with no positions straight to the wallet
 * (paidToOwner); otherwise the dollars and positions move to Reality.
 */
export function landSummary(evs: ProgramEvent[]): string | null {
  const l = evs.find((e) => e.name === "Landed");
  if (!l) return null;
  const n = (k: string) => Number(String(l.data[k] ?? 0)) / 1e6;
  const paid = n("paidToOwner");
  const fee = n("fee");
  const moved = n("balMoved");
  const positions = Number(String(l.data.positionsMoved ?? 0));
  const world = Number(String(l.data.world ?? 0)) === 0 ? "YES" : "NO";
  const feeTxt = fee >= 0.005 ? ` (landing fee ${usd(fee)})` : "";
  if (paid > 0) return `${usd(paid)} paid to your wallet as USDC${feeTxt}. The other world was void.`;
  const pos = positions > 0 ? ` and ${positions} ${positions === 1 ? "position" : "positions"}` : "";
  return `${usd(moved)} of ${world}$${pos} moved to Reality${feeTxt}. The other world was void.`;
}
