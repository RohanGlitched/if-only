/**
 * Event Impact API, compact form: what each open event is worth to each market right now.
 * impact_usd = C_yes - C_no. Implied odds two ways: p_amm (pm-AMM pool) and p_perp = (S - C_no) / (C_yes - C_no).
 */
import { CORS, deriveAll, serverSnapshot } from "@/lib/server/data";
import { clientIp, json } from "@/lib/server/env";
import { allow } from "@/lib/server/rateLimit";
import { modelOdds } from "@/lib/server/apiExtras";
import { closedOddsNote, swapCloseTs } from "@/lib/apiOdds";

export const dynamic = "force-dynamic";

const r6 = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? null : Math.round(v * 1e6) / 1e6);

function summary(impact: number, symbol: string): string {
  const amt = Math.abs(impact).toFixed(2);
  return `In the YES world ${symbol} is priced ${amt} USD ${impact >= 0 ? "higher" : "lower"} than in the NO world.`;
}

export async function GET(req: Request) {
  if (!allow(`v1:${clientIp(req)}`, 60, 2)) return json({ error: "Too many requests. Wait a few seconds." }, 429, CORS);
  try {
    const q = new URL(req.url).searchParams;
    const evParam = q.get("event");
    const evId = evParam === null ? null : Number(evParam);
    if (evId !== null && (!Number.isInteger(evId) || evId < 0)) return json({ error: "Pass a whole-number event id, for example ?event=1." }, 400, CORS);
    const snap = await serverSnapshot();
    const model = await modelOdds();
    const rows = deriveAll(snap)
      .filter((v) => v.event.kind !== "reality" && (evId === null ? v.event.status === "open" : v.event.id === evId))
      .flatMap((v) => {
        const settled = v.event.status !== "open";
        const swapClose = v.event.pool ? swapCloseTs(v.event) : null;
        const swapsOpen = !settled && swapClose !== null && snap.now < swapClose;
        const pModel = settled ? null : (model.get(v.event.id)?.pFair ?? null);
        return v.markets.map((m) => ({
          event_id: v.event.id,
          question: v.event.question,
          status: v.event.status,
          resolve_ts: v.event.resolveTs,
          symbol: m.symbol,
          spot: r6(m.spot),
          // a resolved event's losing world is void: no price, no impact
          c_yes: settled && v.event.outcome === 1 ? null : r6(m.cYes),
          c_no: settled && v.event.outcome === 0 ? null : r6(m.cNo),
          impact_usd: settled || Math.abs(m.impactPct) < 0.0005 ? null : r6(m.impact),
          impact_pct: settled || Math.abs(m.impactPct) < 0.0005 ? null : r6(m.impactPct * 100),
          p_amm: r6(v.pAmm),
          p_model: r6(pModel),
          swaps_open: swapsOpen,
          swap_close_ts: swapClose,
          odds_note: settled ? null : closedOddsNote(v.pAmm, pModel, swapsOpen),
          p_perp: settled ? null : r6(m.pPerp),
          gap: !settled && m.pPerp != null && v.pAmm != null ? r6(m.pPerp - v.pAmm) : null,
          summary: settled
            ? `Resolved ${v.event.outcome === 0 ? "YES" : "NO"}; the other world is void.`
            : Math.abs(m.impactPct) < 0.0005
              ? `Both worlds price ${m.symbol} the same so far.`
              : summary(m.impact, m.symbol),
          liquidity: "house market makers",
        }));
      });
    if (evId !== null && rows.length === 0) {
      const delisted = snap.mode === "chain" && (await import("@/lib/server/listing")).listing().delisted.includes(evId);
      return json({ error: delisted ? `Event ${evId} was a test event and is delisted.` : `There is no event ${evId} with markets.` }, 404, CORS);
    }
    return json(
      { data: snap.mode === "chain" ? "live" : "preview", generated_at: snap.now, slot: snap.slot ?? null, count: rows.length, impact: rows },
      200,
      { ...CORS, "cache-control": "public, s-maxage=3, stale-while-revalidate=15" },
    );
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "Could not compute impact right now." }, 503, CORS);
  }
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}
