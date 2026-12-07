/**
 * Server-only reader for the PREDICT pm-AMM twin markets (keeper/src/predict.ts writes Firestore iff_predict/{eventId}
 * and iff_predict/all, each with the answer as a JSON string in a `json` field). Served at /api/indexer/predict.
 * Never import from client components.
 */
import { FIRESTORE_DOCS, firestoreToken, firestoreTokenReset } from "./indexerFirestore";

async function readJsonDoc<T>(id: string, req?: Request): Promise<T | null> {
  const r = await fetch(`${FIRESTORE_DOCS.api}/${FIRESTORE_DOCS.root}/${id}?mask.fieldPaths=json`, {
    headers: { authorization: `Bearer ${await firestoreToken(req)}`, "x-goog-user-project": FIRESTORE_DOCS.project },
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
  });
  if (r.status === 401) firestoreTokenReset();
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`Firestore answered ${r.status}.`);
  const j = (await r.json()) as { fields?: { json?: { stringValue?: string } } };
  const s = j.fields?.json?.stringValue;
  return s ? (JSON.parse(s) as T) : null;
}

/** ?event=ID: { twin } for one event (null when it has no twin); no event: the summary { program, authority, rows }. */
export async function predictTwins(q: URLSearchParams, req?: Request): Promise<unknown> {
  const ev = q.get("event");
  if (ev === null || ev === "") {
    const d = await readJsonDoc<Record<string, unknown>>("iff_predict/all", req);
    return d ?? { rows: [] };
  }
  const id = Number(ev);
  if (!Number.isInteger(id) || id < 0) return { twin: null };
  return { twin: await readJsonDoc<Record<string, unknown>>(`iff_predict/${id}`, req) };
}
