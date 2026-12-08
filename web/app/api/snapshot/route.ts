import { serverSnapshot } from "@/lib/server/data";
import { json } from "@/lib/server/env";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const snap = await serverSnapshot();
    return json(snap, 200, { "cache-control": "public, s-maxage=2, stale-while-revalidate=8", "x-ifonly-data": snap.mode === "chain" ? "live" : "preview" });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "Could not read the chain right now." }, 503, { "cache-control": "no-store" });
  }
}
