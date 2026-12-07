/**
 * Browser-facing indexer (/api/indexer/premium, /activity, /candles, /stats, /event-stats, /leaderboard, /bots, /model, /predict).
 * Live: forwards to IFONLY_INDEXER_URL when set; otherwise reads the keeper's pre-aggregated Firestore
 * documents (lib/data/indexerFirestore.ts). Preview mode: answers from the preview simulator and says so
 * in the x-ifonly-data header. /predict (the PREDICT pm-AMM twin markets) is always read from Firestore.
 */
import { dataMode } from "@/lib/data/source";
import { mockActivity, mockCandles, mockEventStats, mockPremiumSeries, mockStats } from "@/lib/data/mock";
import { indexerUrl } from "@/lib/data/serverIndexer";
import { firestoreIndexer, firestoreIndexerOn } from "@/lib/data/indexerFirestore";
import { predictTwins } from "@/lib/data/predictFirestore";
import { clientIp, json } from "@/lib/server/env";
import { allow } from "@/lib/server/rateLimit";

export const dynamic = "force-dynamic";

const ROUTES = new Set(["premium", "activity", "candles", "stats", "event-stats", "leaderboard", "bots", "model", "predict"]);
const MAX_SPAN = 31 * 86400;

function int(v: string | null, d: number): number {
  const n = Number(v);
  return Number.isFinite(n) && v !== null && v !== "" ? Math.floor(n) : d;
}

export async function GET(req: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  const route = (path ?? []).join("/");
  if (!ROUTES.has(route)) return json({ error: "Unknown indexer route. Use premium, activity, candles, stats, event-stats, leaderboard, bots, model or predict." }, 404);
  if (!allow(`idx:${clientIp(req)}`, 60, 4)) return json({ error: "Too many requests. Wait a few seconds." }, 429);
  const url = new URL(req.url);
  const q = url.searchParams;
  const base = indexerUrl();

  if (route === "predict") {
    // PREDICT pm-AMM twins: written by keeper/src/predict.ts, read straight from Firestore in every live setup
    if (dataMode() !== "chain" || !firestoreIndexerOn()) return json(q.get("event") ? { twin: null } : { rows: [] }, 200, { "cache-control": "no-store" });
    try {
      return json(await predictTwins(q, req), 200, { "cache-control": "public, s-maxage=15, stale-while-revalidate=60", "x-ifonly-data": "live" });
    } catch (e) {
      console.error("indexer predict", e instanceof Error ? e.message : e);
      return json({ error: "The PREDICT twin is not available right now." }, 503, { "cache-control": "no-store" });
    }
  }

  if (dataMode() === "chain" && base) {
    try {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 8000);
      const res = await fetch(`${base}/${route}${url.search}`, { cache: "no-store", signal: ctl.signal });
      clearTimeout(timer);
      const body = await res.text();
      return new Response(body, {
        status: res.status,
        headers: { "content-type": "application/json", "cache-control": "public, s-maxage=5, stale-while-revalidate=30", "x-ifonly-data": "live" },
      });
    } catch {
      return json({ error: "The indexer did not answer. History will fill in shortly." }, 503);
    }
  }
  if (dataMode() === "chain" && !base && firestoreIndexerOn()) {
    try {
      const body = await firestoreIndexer(route, q, req);
      return json(body, 200, { "cache-control": "public, s-maxage=3, stale-while-revalidate=20", "x-ifonly-data": "live", "x-ifonly-indexer": "firestore" });
    } catch (e) {
      console.error("indexer firestore", route, e instanceof Error ? e.message : e);
      return json({ error: "History is not available right now. It fills in on its own shortly." }, 503, { "cache-control": "no-store", "x-ifonly-data": "live" });
    }
  }
  if (dataMode() === "chain" && !base) {
    // No history service configured: answer with empty series so pages show their empty states, never preview numbers.
    const empty =
      route === "premium" || route === "stats"
        ? { points: [] }
        : route === "candles"
          ? { candles: [] }
          : route === "model" && url.searchParams.get("event")
            ? { model: null }
            : { rows: [] };
    return json(empty, 200, { "cache-control": "no-store", "x-ifonly-data": "live", "x-ifonly-indexer": "unconfigured" });
  }

  // preview simulator
  const now = Math.floor(Date.now() / 1000);
  const to = Math.min(int(q.get("to"), now), now);
  const from = Math.max(int(q.get("from"), to - 6 * 3600), to - MAX_SPAN);
  const H = { "cache-control": "no-store", "x-ifonly-data": "preview" };
  try {
    switch (route) {
      case "premium":
        return json({ points: mockPremiumSeries(int(q.get("event"), 1), from, to, Math.max(60, Math.round((to - from) / 720))) }, 200, H);
      case "activity": {
        const ev = q.get("event");
        return json({ rows: mockActivity({ eventId: ev === null ? undefined : int(ev, 0), owner: q.get("owner") ?? undefined, limit: Math.min(200, int(q.get("limit"), 50)) }) }, 200, H);
      }
      case "candles": {
        const interval = (["1m", "5m", "1h"].includes(q.get("interval") ?? "") ? q.get("interval") : "5m") as "1m" | "5m" | "1h";
        return json(
          { candles: mockCandles({ eventId: int(q.get("event"), 1), world: int(q.get("world"), 0) === 1 ? 1 : 0, marketIdx: int(q.get("market"), 0), interval, fromSec: from, toSec: to }) },
          200,
          H,
        );
      }
      case "stats":
        return json({ points: mockStats(q.get("bucket") === "1h" ? "1h" : "1d", Math.max(from, to - 60 * 86400), to) }, 200, H);
      case "leaderboard":
      case "bots":
        return json({ rows: [] }, 200, H);
      case "model":
        return json(q.get("event") ? { model: null } : { rows: [] }, 200, H);
      default:
        return json({ rows: mockEventStats(now) }, 200, H);
    }
  } catch {
    return json({ error: "Could not build that series." }, 500);
  }
}
