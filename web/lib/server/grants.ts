/**
 * Relayer SOL grants, shared by /api/faucet, /api/relay and the Blink (/api/actions/trade), so every path that makes
 * the relayer pay rent counts against the same Firestore budgets. Every grant here fails closed: when Firestore does
 * not answer, nothing is granted. Server only.
 *
 * - USDC account (ATA) rent: at most ATA_PER_WALLET times per wallet ever (`relay-ata:{owner}`; a Blink the wallet
 *   never sends still counts, so one is not enough), plus per-network, hourly and daily caps. This rent belongs to
 *   the wallet once paid (it gets it back if it closes the account), so the shared caps are tight.
 * - World-account rent (open_account_v2, land_v2): the program records the relayer as the rent payer and the keeper
 *   sweeps it back (sweep_rent), so it is a loan, not a gift. Per-wallet, per-network, hourly and daily caps.
 */
import { checkLimits, claimStrict, refund, unclaim, LIMITS_DOWN, LIMITS_DOWN_MESSAGE, type Limit } from "./limits";

export type Grant = { ok: true; undo: () => Promise<void> } | { ok: false; error: string; status: number };

const OK_NOTHING: Grant = { ok: true, undo: async () => {} };

export const ATA_ONCE = (owner: string) => `relay-ata:${owner}`;
const ATA_PER_WALLET = 3;
const YEAR = 365 * 86400;
export const ataLimits = (ip: string): Limit[] => [
  { key: `ata-ip:${ip}`, max: 15, windowSec: 3600 },
  { key: "ata-all", max: 40, windowSec: 3600 },
  { key: "ata-day", max: 200, windowSec: 86400 },
];

/** Rent for one wallet's practice-USDC account, paid by the relayer: a few times per wallet ever, within the caps. */
export async function grantAta(owner: string, ip: string, req?: Request): Promise<Grant> {
  const once = await claimStrict(ATA_ONCE(owner), req, YEAR, ATA_PER_WALLET);
  if (once === "down") return { ok: false, error: LIMITS_DOWN_MESSAGE, status: 503 };
  if (once === "used")
    return {
      ok: false,
      status: 400,
      error: "We already set up this wallet's USDC account, and it was closed since. Add a little devnet SOL to the wallet to open it again.",
    };
  const limits = ataLimits(ip);
  const over = await checkLimits(limits, req, { failClosed: true });
  if (over) {
    await unclaim(ATA_ONCE(owner), req);
    if (over === LIMITS_DOWN) return { ok: false, error: LIMITS_DOWN_MESSAGE, status: 503 };
    return {
      ok: false,
      status: 429,
      error: over.key.startsWith("ata-ip:")
        ? "This network has set up many new wallets this hour. Try again in a little while."
        : "We have set up our budget of new wallets for now. Please try again in a little while.",
    };
  }
  return {
    ok: true,
    undo: async () => {
      await Promise.all([unclaim(ATA_ONCE(owner), req), refund(limits, req)]);
    },
  };
}

export const worldRentLimits = (owners: string[], ip: string): Limit[] => [
  ...owners.map((o) => ({ key: `relay-rent-w:${o}`, max: 12, windowSec: 3600 })),
  { key: `relay-rent-ip:${ip}`, max: 30, windowSec: 3600 },
  { key: "relay-rent-all", max: 150, windowSec: 3600 },
  { key: "relay-rent-day", max: 1200, windowSec: 86400 },
];

/** Rent for new world accounts the relayer sponsors (the program refunds it to the relayer). */
export async function grantWorldRent(owners: string[], ip: string, req?: Request): Promise<Grant> {
  if (!owners.length) return OK_NOTHING;
  const limits = worldRentLimits(owners, ip);
  const over = await checkLimits(limits, req, { failClosed: true });
  if (over === LIMITS_DOWN) return { ok: false, error: LIMITS_DOWN_MESSAGE, status: 503 };
  if (over)
    return {
      ok: false,
      status: 429,
      error:
        over.key === "relay-rent-all" || over.key === "relay-rent-day"
          ? "The fee relayer has sponsored its budget of new accounts for now. Try again in a few minutes."
          : "This wallet or network opened a lot of new accounts this hour. Try again later.",
    };
  return { ok: true, undo: () => refund(limits, req) };
}
