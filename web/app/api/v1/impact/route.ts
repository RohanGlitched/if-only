/**
 * Event Impact API, compact form: what each open event is worth to each market right now.
 * impact_usd = C_yes - C_no. Implied odds two ways: p_amm (pm-AMM pool) and p_perp = (S - C_no) / (C_yes - C_no).
 */
import { CORS, deriveAll, serverSnapshot } from "@/lib/server/data";
import { clientIp, json } from "@/lib/server/env";
import { allow } from "@/lib/server/rateLimit";
import { marketExtras, modelOdds } from "@/lib/server/apiExtras";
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
    const views = deriveAll(snap).filter((v) => v.event.kind !== "reality" && (evId === null ? v.event.status === "open" : v.event.id === evId));
    const [model, extras] = await Promise.all([modelOdds(), marketExtras(views.map((v) => v.event))]);
    const rows = views
      .flatMap((v) => {
        const settled = v.event.status !== "open";
        const swapClose = v.event.pool ? swapCloseTs(v.event) : null;
        const swapsOpen = !settled && swapClose !== null && snap.now < swapClose;
        const pModel = settled ? null : (model.get(v.event.id)?.pFair ?? null);
        return v.markets.map((m, i) => {
          const mk = v.event.markets[i];
          // a world nobody has traded has no market price of its own: its mark is just spot
          const tradedYes = !!mk && mk.worlds[0].skew !== 0;
          const tradedNo = !!mk && mk.worlds[1].skew !== 0;
          const traded = tradedYes && tradedNo;
          const ex = extras.get(v.event.id)?.[i];
          const flat = Math.abs(m.impactPct) < 0.0005;
          const modelImpact = settled ? null : (ex?.modelImpactUsd ?? null);
          return {
          event_id: v.event.id,
          question: v.event.question,
          status: v.event.status,
          resolve_ts: v.event.resolveTs,
          symbol: m.symbol,
          spot: r6(m.spot),
          // a resolved event's losing world is void, and an untraded world has no price of its own: both are null
          c_yes: (settled && v.event.outcome === 1) || (!settled && !tradedYes) ? null : r6(m.cYes),
          c_no: (settled && v.event.outcome === 0) || (!settled && !tradedNo) ? null : r6(m.cNo),
          impact_usd: settled || !traded || flat ? null : r6(m.impact),
          impact_pct: settled || !traded || flat ? null : r6(m.impactPct * 100),
          // which figure to read: "traded" when both worlds carry trades, else "model" (the published model's impact)
          source: settled ? null : traded ? "traded" : modelImpact !== null ? "model" : null,
          model_impact_usd: r6(modelImpact),
          model_impact_pct: settled ? null : r6(ex?.modelImpactPct ?? null),
          branch_oi_usd: r6(m.worlds.reduce((a, w) => a + (w.oiLong + w.oiShort) * w.mark, 0)),
          trades_24h: settled ? null : (ex?.trades24h ?? null),
          trades_24h_at_least: settled ? null : (ex?.trades24hAtLeast ?? null),
          p_amm: r6(v.pAmm),
          p_model: r6(pModel),
          swaps_open: swapsOpen,
          swap_close_ts: swapClose,
          odds_note: settled ? null : closedOddsNote(v.pAmm, pModel, swapsOpen),
          p_perp: settled || !traded ? null : r6(m.pPerp),
          gap: !settled && traded && m.pPerp != null && v.pAmm != null ? r6(m.pPerp - v.pAmm) : null,
          summary: settled
            ? `Resolved ${v.event.outcome === 0 ? "YES" : "NO"}; the other world is void.`
            : !traded
              ? `One world has no trades in ${m.symbol} yet${modelImpact !== null ? "; see model_impact_usd" : ""}.`
              : flat
                ? `Both worlds price ${m.symbol} the same so far.`
                : summary(m.impact, m.symbol),
          liquidity: "house market makers",
          };
        });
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
