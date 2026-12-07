/** Event Impact API: one event by id. */
import { CORS, deriveAll, impactJson, serverSnapshot } from "@/lib/server/data";
import { clientIp, json } from "@/lib/server/env";
import { allow } from "@/lib/server/rateLimit";
import { marketExtras, modelOdds, resolutions } from "@/lib/server/apiExtras";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!allow(`v1:${clientIp(req)}`, 60, 2)) return json({ error: "Too many requests. Wait a few seconds." }, 429, CORS);
  const { id: raw } = await params;
  const id = Number(raw);
  if (!Number.isInteger(id) || id < 0) return json({ error: "Event ids are whole numbers, for example /api/v1/events/1." }, 400, CORS);
  try {
    const snap = await serverSnapshot();
    const v = deriveAll(snap).find((x) => x.event.id === id);
    if (!v) return json({ error: `There is no event ${id}.` }, 404, CORS);
    const [model, res, mx] = await Promise.all([modelOdds(), resolutions([v.event]), marketExtras([v.event])]);
    return json(
      { generated_at: snap.now, slot: snap.slot ?? null, event: impactJson(v, snap, { pModel: model.get(id)?.pFair ?? null, resolution: res.get(id) ?? null, markets: mx.get(id) ?? null }) },
      200,
      { ...CORS, "cache-control": "public, s-maxage=3, stale-while-revalidate=15" },
    );
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "Could not read this event right now." }, 503, CORS);
  }
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}
