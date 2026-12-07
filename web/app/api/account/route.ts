import { PublicKey } from "@solana/web3.js";
import { dataMode } from "@/lib/data/source";
import { chainSource, chainSnapshot, usdcBalance } from "@/lib/data/chain";
import { json, clientIp } from "@/lib/server/env";
import { allow } from "@/lib/server/rateLimit";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const owner = new URL(req.url).searchParams.get("owner") ?? "";
  try {
    new PublicKey(owner);
  } catch {
    return json({ error: "Pass a valid wallet address as ?owner=." }, 400);
  }
  if (!allow(`acct:${clientIp(req)}`, 30, 2)) return json({ error: "Too many requests. Wait a few seconds." }, 429);
  // Preview mode keeps the ledger in the browser; the server has nothing to add.
  if (dataMode() === "mock") return json({ usdc: 0, accounts: [], data: "preview" }, 200, { "cache-control": "no-store" });
  try {
    const snap = await chainSnapshot();
    const [usdc, accounts] = await Promise.all([usdcBalance(owner, snap.config.usdcMint), chainSource.accounts(owner)]);
    return json({ usdc, accounts, data: "live" }, 200, { "cache-control": "no-store" });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "Could not read this wallet right now." }, 503);
  }
}
