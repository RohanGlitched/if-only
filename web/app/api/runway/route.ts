/**
 * GET /api/runway: the relayer's and the keeper's SOL runway (lib/server/runway.ts), for the site's notice.
 * { relayerLow, relayer: { runwayHours, burnSolPerHour, status }, keeper: { ... } }. Cached for a minute.
 */
import { json } from "@/lib/server/env";
import { relayerLow, runways, RUNWAY_NOTICE_HOURS } from "@/lib/server/runway";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const r = await runways(req);
  const pick = (x: typeof r.relayer) => (x ? { runwayHours: x.runwayHours, burnSolPerHour: x.burnSolPerHour, status: x.status, updatedAt: x.updatedAt } : null);
  return json(
    { relayerLow: relayerLow(r.relayer), noticeBelowHours: RUNWAY_NOTICE_HOURS, relayer: pick(r.relayer), keeper: pick(r.keeper) },
    200,
    { "cache-control": "public, max-age=60, s-maxage=60" },
  );
}
