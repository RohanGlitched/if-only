/**
 * Server-only reader for the keeper's indexer documents in Firestore (collections `iff_*`).
 * The keeper writes each answer of INDEXER-CONTRACT.md pre-aggregated, as a JSON string in a `json` field,
 * so every request here is one or a few document reads over REST: no SDK, no key.
 *
 * Auth: on Vercel the function's OIDC token is exchanged at Google STS (workload identity federation,
 * GCP_WIF_AUDIENCE) for direct principal access; elsewhere the GCE metadata server or the local gcloud login.
 * Never import from client components.
 */

import { botBlurb } from "@/lib/botBlurbs";

const PROJECT = process.env.GCP_PROJECT_ID || "project-5523359e-5941-4df4-998";
const DB = process.env.FIRESTORE_DATABASE || "(default)";
const ROOT = `projects/${PROJECT}/databases/${DB}/documents`;
const API = "https://firestore.googleapis.com/v1";

/** True when the web server should read the indexer from Firestore (no HTTP indexer configured). */
export function firestoreIndexerOn(): boolean {
  return process.env.IFONLY_FIRESTORE === "1" || Boolean(process.env.GCP_WIF_AUDIENCE);
}

let token: { v: string; exp: number } | null = null;

async function fetchToken(req?: Request): Promise<string> {
  const aud = process.env.GCP_WIF_AUDIENCE;
  const oidc = req?.headers.get("x-vercel-oidc-token") || process.env.VERCEL_OIDC_TOKEN;
  if (aud && oidc) {
    const r = await fetch("https://sts.googleapis.com/v1/token", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        grantType: "urn:ietf:params:oauth:grant-type:token-exchange",
        audience: aud,
        scope: "https://www.googleapis.com/auth/cloud-platform",
        requestedTokenType: "urn:ietf:params:oauth:token-type:access_token",
        subjectTokenType: "urn:ietf:params:oauth:token-type:jwt",
        subjectToken: oidc,
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) throw new Error(`Google federation answered ${r.status}.`);
    const j = (await r.json()) as { access_token: string; expires_in: number };
    token = { v: j.access_token, exp: Date.now() / 1000 + j.expires_in };
    return token.v;
  }
  if (!process.env.VERCEL) {
    try {
      const r = await fetch("http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token", {
        headers: { "Metadata-Flavor": "Google" },
        signal: AbortSignal.timeout(600),
      });
      if (r.ok) {
        const j = (await r.json()) as { access_token: string; expires_in: number };
        token = { v: j.access_token, exp: Date.now() / 1000 + j.expires_in };
        return token.v;
      }
    } catch {}
    try {
      const { execSync } = await import("node:child_process");
      const t = execSync("gcloud auth print-access-token", { stdio: ["ignore", "pipe", "ignore"], timeout: 20_000 }).toString().trim();
      if (t.length > 20) {
        token = { v: t, exp: Date.now() / 1000 + 40 * 60 };
        return t;
      }
    } catch {}
  }
  throw new Error("No Google Cloud credentials for the indexer.");
}

async function gtoken(req?: Request) {
  if (token && token.exp - 120 > Date.now() / 1000) return token.v;
  return fetchToken(req);
}

/** Reads documents by id ("collection/id"); returns the parsed `json` payload of each, or null when missing. */
async function readJsonDocs<T>(ids: string[], req?: Request): Promise<(T | null)[]> {
  if (!ids.length) return [];
  const r = await fetch(`${API}/${ROOT}:batchGet`, {
    method: "POST",
    headers: { authorization: `Bearer ${await gtoken(req)}`, "content-type": "application/json", "x-goog-user-project": PROJECT },
    body: JSON.stringify({ documents: ids.map((id) => `${ROOT}/${id}`), mask: { fieldPaths: ["json"] } }),
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
  });
  if (r.status === 401) token = null;
  if (!r.ok) throw new Error(`Firestore answered ${r.status}.`);
  const out = (await r.json()) as { found?: { name: string; fields?: { json?: { stringValue?: string } } }; missing?: string }[];
  const byName = new Map<string, T | null>();
  for (const x of out) {
    if (x.found) {
      const s = x.found.fields?.json?.stringValue;
      byName.set(x.found.name, s ? (JSON.parse(s) as T) : null);
    }
  }
  return ids.map((id) => byName.get(`${ROOT}/${id}`) ?? null);
}

export interface IndexerMeta {
  /** unix seconds of the indexer's last flush */
  updatedAt: number;
  /** newest program slot the indexer has seen, and when (unix seconds); 0 when the indexer predates the field */
  lastSlot: number;
  lastSlotAt: number;
  processed: number;
  events: number;
  activity: number;
  lastSig: string;
}

/** Reads the indexer's plain-field health document `iff_meta/indexer`. Throws with a plain sentence on failure. */
export async function firestoreMeta(req?: Request): Promise<IndexerMeta | null> {
  const r = await fetch(`${API}/${ROOT}/iff_meta/indexer`, {
    headers: { authorization: `Bearer ${await gtoken(req)}`, "x-goog-user-project": PROJECT },
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
  });
  if (r.status === 401) token = null;
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`Firestore answered ${r.status}.`);
  const j = (await r.json()) as { fields?: Record<string, { integerValue?: string; doubleValue?: number; stringValue?: string }> };
  const f = j.fields ?? {};
  const num = (k: string) => Number(f[k]?.integerValue ?? f[k]?.doubleValue ?? f[k]?.stringValue ?? 0) || 0;
  return {
    updatedAt: num("updatedAt"),
    lastSlot: num("lastSlot"),
    lastSlotAt: num("lastSlotAt"),
    processed: num("processed"),
    events: num("events"),
    activity: num("activity"),
    lastSig: f.lastSig?.stringValue ?? "",
  };
}

const int = (v: string | null, d: number) => {
  const n = Number(v);
  return v !== null && v !== "" && Number.isFinite(n) ? Math.floor(n) : d;
};
const docId = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, "_");

function downsample<T>(arr: T[], max: number): T[] {
  if (arr.length <= max) return arr;
  const out: T[] = [];
  const step = (arr.length - 1) / (max - 1);
  for (let i = 0; i < max; i++) out.push(arr[Math.round(i * step)]);
  out[out.length - 1] = arr[arr.length - 1];
  return out;
}

function chunks(from: number, to: number, size: number, cap = 64): number[] {
  const out: number[] = [];
  for (let c = Math.floor(from / size) * size; c <= to && out.length < cap; c += size) out.push(c);
  return out;
}

const MAX_SPAN = 31 * 86400;
const CANDLE_IVL: Record<string, number> = { "1m": 60, "5m": 300, "1h": 3600 };
const CANDLE_CHUNK: Record<string, number> = { "1m": 86400, "5m": 7 * 86400, "1h": 60 * 86400 };
const STATS_CHUNK = 30 * 86400;

type Pt = { t: number };

/** Answers one indexer route (premium, activity, candles, stats, event-stats, leaderboard, bots, model) from Firestore. */
export async function firestoreIndexer(route: string, q: URLSearchParams, req?: Request): Promise<unknown> {
  const now = Math.floor(Date.now() / 1000);
  const to = Math.min(int(q.get("to"), now), now + 60);
  switch (route) {
    case "premium": {
      const ev = int(q.get("event"), 1);
      const from = Math.max(int(q.get("from"), to - 6 * 3600), to - MAX_SPAN);
      const docs = await readJsonDocs<{ points: Pt[] }>(chunks(from, to, 86400).map((d) => `iff_premium/${ev}_${d}`), req);
      const pts = docs.flatMap((d) => d?.points ?? []).filter((p) => p.t >= from && p.t <= to);
      pts.sort((a, b) => a.t - b.t);
      return { points: downsample(pts, 1500) };
    }
    case "activity": {
      const limit = Math.max(1, Math.min(200, int(q.get("limit"), 50)));
      const owner = q.get("owner");
      const evRaw = q.get("event");
      const ev = evRaw === null || evRaw === "" ? null : int(evRaw, 0);
      const id = owner ? `owner_${docId(owner)}` : ev !== null ? `event_${ev}` : "all";
      const [d] = await readJsonDocs<{ rows: { eventId: number; t: number }[] }>([`iff_activity/${id}`], req);
      let rows = d?.rows ?? [];
      if (owner && ev !== null) rows = rows.filter((r) => r.eventId === ev);
      return { rows: rows.slice(0, limit) };
    }
    case "candles": {
      const ev = int(q.get("event"), 1);
      const world = int(q.get("world"), 0) === 1 ? 1 : 0;
      const market = Math.max(0, Math.min(2, int(q.get("market"), 0)));
      const ivl = CANDLE_IVL[q.get("interval") ?? ""] ? (q.get("interval") as string) : "5m";
      const from = Math.max(int(q.get("from"), to - 6 * 3600), to - MAX_SPAN);
      const ids = chunks(from, to, CANDLE_CHUNK[ivl]).map((c) => `iff_candles/${ev}_${world}_${market}_${ivl}_${c}`);
      const docs = await readJsonDocs<{ candles: Pt[] }>(ids, req);
      const candles = docs.flatMap((d) => d?.candles ?? []).filter((c) => c.t >= from - CANDLE_IVL[ivl] && c.t <= to);
      candles.sort((a, b) => a.t - b.t);
      return { candles };
    }
    case "stats": {
      const bucket = q.get("bucket") === "1h" ? "1h" : "1d";
      const from = Math.max(int(q.get("from"), to - 60 * 86400), to - 400 * 86400);
      const ids = bucket === "1d" ? ["iff_stats/daily"] : chunks(from, to, STATS_CHUNK, 16).map((c) => `iff_stats/hourly_${c}`);
      const [docs, [summary]] = await Promise.all([
        readJsonDocs<{ points: Pt[] }>(ids, req),
        readJsonDocs<{ uniqueWallets: number; uniqueBots: number; uniquePeople: number; uniqueNonBot?: number; activeWallets24h?: number; activePeople24h?: number; activeNonBot24h?: number; teamWallets?: number; houseShare?: unknown; people?: unknown }>(["iff_stats/summary"], req),
      ]);
      const points = docs.flatMap((d) => d?.points ?? []).filter((p) => p.t >= from - 86400 && p.t <= to);
      points.sort((a, b) => a.t - b.t);
      // lifetime distinct wallets (each counted once); per-bucket `wallets` must not be summed
      return { points, ...(summary ? { uniqueWallets: summary.uniqueWallets, uniqueBots: summary.uniqueBots, uniquePeople: summary.uniquePeople, uniqueNonBot: summary.uniqueNonBot ?? null, activeWallets24h: summary.activeWallets24h ?? null, activePeople24h: summary.activePeople24h ?? null, activeNonBot24h: summary.activeNonBot24h ?? null, teamWallets: summary.teamWallets ?? null, houseShare: summary.houseShare ?? null, people: summary.people ?? null } : {}) };
    }
    case "event-stats": {
      const [d] = await readJsonDocs<{ rows: unknown[] }>(["iff_event_stats/all"], req);
      return { rows: d?.rows ?? [] };
    }
    case "leaderboard": {
      const [d] = await readJsonDocs<{ rows: unknown[] }>(["iff_leaderboard/all"], req);
      const limit = Math.max(1, Math.min(200, int(q.get("limit"), 100)));
      return { rows: (d?.rows ?? []).slice(0, limit) };
    }
    case "bots": {
      const [d] = await readJsonDocs<{ rows: { name?: string; blurb?: string }[] }>(["iff_bots/all"], req);
      // describe what the bots do today (lib/botBlurbs.ts), not the keeper's older persona text
      return { rows: (d?.rows ?? []).map((r) => ({ ...r, blurb: botBlurb(r.name ?? "", r.blurb ?? "") })) };
    }
    case "model": {
      // the bots' fair-value model per event (keeper/src/model): ?event=ID for one, none for the summary of open events
      const evRaw = q.get("event");
      if (evRaw === null || evRaw === "") {
        const [d] = await readJsonDocs<{ rows: unknown[] }>(["iff_model/all"], req);
        return { rows: d?.rows ?? [] };
      }
      const [d] = await readJsonDocs<Record<string, unknown>>([`iff_model/${int(evRaw, -1)}`], req);
      return { model: d ?? null };
    }
  }
  throw new Error("Unknown indexer route.");
}

/** Shared with server-side writers (rate limits): an access token and the documents root. */
export const firestoreToken = (req?: Request) => gtoken(req);
export const FIRESTORE_DOCS = { api: API, root: ROOT, project: PROJECT } as const;
export function firestoreTokenReset() {
  token = null;
}
