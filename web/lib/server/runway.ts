/**
 * SOL runway of the relayer and the keeper, as the keeper measures it every 10 minutes (Firestore iff_meta/relayer
 * and iff_meta/keeper: balance, burn per hour net of rent swept back, hours left to the reserve). Cached for a minute
 * per server instance. Server only.
 */
import { FIRESTORE_DOCS, firestoreIndexerOn, firestoreToken } from "@/lib/data/indexerFirestore";

export interface Runway {
  sol: number | null;
  burnSolPerHour: number | null;
  runwayHours: number | null;
  status: string;
  updatedAt: number | null;
  /** keeper only: the event cadence level it chose for its runway (0 = full cadence) */
  level?: number | null;
}

/** Below this many hours of runway the site shows a calm notice that sponsored transactions may pause. */
export const RUNWAY_NOTICE_HOURS = 6;

let cache: { at: number; v: { relayer: Runway | null; keeper: Runway | null } } | null = null;

async function readDoc(id: string, req?: Request): Promise<Runway | null> {
  const r = await fetch(`${FIRESTORE_DOCS.api}/${FIRESTORE_DOCS.root}/iff_meta/${id}?mask.fieldPaths=sol&mask.fieldPaths=burnSolPerHour&mask.fieldPaths=runwayHours&mask.fieldPaths=status&mask.fieldPaths=updatedAt&mask.fieldPaths=level`, {
    headers: { authorization: `Bearer ${await firestoreToken(req)}`, "x-goog-user-project": FIRESTORE_DOCS.project },
    cache: "no-store",
    signal: AbortSignal.timeout(5000),
  });
  if (!r.ok) return null;
  const f = ((await r.json()) as { fields?: Record<string, { integerValue?: string; doubleValue?: number; stringValue?: string; nullValue?: null }> }).fields ?? {};
  const num = (k: string) => {
    const v = f[k];
    if (!v || "nullValue" in v) return null;
    const n = Number(v.integerValue ?? v.doubleValue);
    return Number.isFinite(n) ? n : null;
  };
  return { sol: num("sol"), burnSolPerHour: num("burnSolPerHour"), runwayHours: num("runwayHours"), status: f.status?.stringValue ?? "unknown", updatedAt: num("updatedAt"), ...(f.level ? { level: num("level") } : {}) };
}

export async function runways(req?: Request): Promise<{ relayer: Runway | null; keeper: Runway | null }> {
  if (cache && Date.now() - cache.at < 60_000) return cache.v;
  if (!firestoreIndexerOn()) return { relayer: null, keeper: null };
  const [relayer, keeper] = await Promise.all([readDoc("relayer", req).catch(() => null), readDoc("keeper", req).catch(() => null)]);
  const v = { relayer, keeper };
  cache = { at: Date.now(), v };
  return v;
}

/** True when the relayer is paused, or has less than RUNWAY_NOTICE_HOURS left at its measured burn (fresh data only). */
export function relayerLow(r: Runway | null, now = Math.floor(Date.now() / 1000)): boolean {
  if (!r || !r.updatedAt || now - r.updatedAt > 3 * 3600) return false;
  if (r.status === "paused") return true;
  return r.runwayHours !== null && r.runwayHours < RUNWAY_NOTICE_HOURS;
}
