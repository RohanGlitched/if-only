/** Event Impact API: every event with odds two ways, the gap and the impact of each outcome on each market. */
import { CORS, deriveAll, impactJson, serverSnapshot } from "@/lib/server/data";
import { clientIp, json } from "@/lib/server/env";
import { allow } from "@/lib/server/rateLimit";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  if (!allow(`v1:${clientIp(req)}`, 60, 2)) return json({ error: "Too many requests. Wait a few seconds." }, 429, CORS);
  try {
    const q = new URL(req.url).searchParams;
    const status = q.get("status");
    const snap = await serverSnapshot();
    const events = deriveAll(snap)
      .filter((v) => (status ? v.event.status === status : true))
      .map((v) => impactJson(v, snap));
    return json(
      { data: snap.mode === "chain" ? "live" : "preview", generated_at: snap.now, slot: snap.slot ?? null, program_id: snap.programId, count: events.length, events },
      200,
      { ...CORS, "cache-control": "public, s-maxage=3, stale-while-revalidate=15" },
    );
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "Could not read events right now." }, 503, CORS);
  }
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}
