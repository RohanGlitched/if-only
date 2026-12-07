/** The World Vault's result per landed event, split the way an LP reads it (lib/vaultBreakdown.ts). */
import { clientIp, json } from "@/lib/server/env";
import { allow } from "@/lib/server/rateLimit";
import { vaultBreakdown } from "@/lib/server/vaultBreakdown";
import { CORS } from "@/lib/server/data";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  if (!allow(`vaultbd:${clientIp(req)}`, 20, 0.5)) return json({ error: "Too many requests. Wait a few seconds." }, 429, CORS);
  try {
    const b = await vaultBreakdown();
    return json(b, 200, { ...CORS, "cache-control": b.complete ? "public, s-maxage=60, stale-while-revalidate=300" : "no-store" });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "Could not read the vault right now." }, 503, { ...CORS, "cache-control": "no-store" });
  }
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}
