// Minimal Firestore REST client (no SDK to bundle, no key file): the VM's metadata server gives the token,
// a laptop uses gcloud (or GCP_ACCESS_TOKEN for a quick test).
import { execSync } from "child_process";

const PROJECT = process.env.GCP_PROJECT_ID || "project-5523359e-5941-4df4-998";
const DB = process.env.FIRESTORE_DATABASE || "(default)";
export const ROOT = `projects/${PROJECT}/databases/${DB}/documents`;
const BASE = `https://firestore.googleapis.com/v1/${ROOT}`;

let token: { v: string; exp: number } | null = null;
async function fetchToken(): Promise<string> {
  if (process.env.GCP_ACCESS_TOKEN) return process.env.GCP_ACCESS_TOKEN;
  try {
    const r = await fetch("http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token", {
      headers: { "Metadata-Flavor": "Google" },
      signal: AbortSignal.timeout(1500),
    });
    if (r.ok) {
      const j = (await r.json()) as { access_token: string; expires_in: number };
      token = { v: j.access_token, exp: Date.now() / 1000 + j.expires_in };
      return token.v;
    }
  } catch {}
  for (const cmd of ["gcloud auth application-default print-access-token", "gcloud auth print-access-token"]) {
    try {
      const t = execSync(cmd, { stdio: ["ignore", "pipe", "ignore"], timeout: 30_000 }).toString().trim();
      if (t.length > 20) {
        token = { v: t, exp: Date.now() / 1000 + 40 * 60 };
        return t;
      }
    } catch {}
  }
  throw new Error("No Google Cloud credentials available.");
}
async function gtoken() {
  if (token && token.exp - 120 > Date.now() / 1000) return token.v;
  return fetchToken();
}

async function call(method: string, url: string, body?: unknown): Promise<any> {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(url, {
        method,
        headers: { authorization: `Bearer ${await gtoken()}`, "content-type": "application/json", "x-goog-user-project": PROJECT },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(20_000),
      });
      if (r.status === 404) return null;
      if (r.status === 401) token = null;
      if (!r.ok) {
        const t = await r.text().catch(() => "");
        if ((r.status >= 500 || r.status === 429 || r.status === 401) && i < 3) {
          await new Promise((x) => setTimeout(x, 500 * (i + 1)));
          continue;
        }
        throw new Error(`Firestore ${method} HTTP ${r.status}: ${t.slice(0, 200)}`);
      }
      return await r.json();
    } catch (e: any) {
      if (i >= 3 || /Firestore/.test(String(e?.message))) throw e;
      await new Promise((x) => setTimeout(x, 500 * (i + 1)));
    }
  }
}

type Val = Record<string, any>;
function enc(v: any): Val {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === "string") return { stringValue: v };
  if (typeof v === "boolean") return { booleanValue: v };
  if (typeof v === "number") return Number.isInteger(v) && Math.abs(v) < 2 ** 53 ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === "bigint") return { integerValue: v.toString() };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(enc) } };
  return { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, enc(x)])) } };
}
function dec(v: Val): any {
  if ("stringValue" in v) return v.stringValue;
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return v.doubleValue;
  if ("booleanValue" in v) return v.booleanValue;
  if ("nullValue" in v) return null;
  if ("arrayValue" in v) return (v.arrayValue.values ?? []).map(dec);
  if ("mapValue" in v) return Object.fromEntries(Object.entries(v.mapValue.fields ?? {}).map(([k, x]) => [k, dec(x as Val)]));
  return null;
}

export const docId = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 400);

/** Whole-document writes in one commit (max 500 per call). */
export async function commit(docs: { col: string; id: string; data: Record<string, any> }[]) {
  for (let i = 0; i < docs.length; i += 400) {
    const writes = docs.slice(i, i + 400).map((d) => ({
      update: { name: `${ROOT}/${d.col}/${docId(d.id)}`, fields: Object.fromEntries(Object.entries(d.data).map(([k, v]) => [k, enc(v)])) },
    }));
    await call("POST", `https://firestore.googleapis.com/v1/${ROOT.replace(/\/documents$/, "")}/documents:commit`, { writes });
  }
}

export async function getDoc(col: string, id: string): Promise<Record<string, any> | null> {
  const r = await call("GET", `${BASE}/${col}/${docId(id)}`);
  if (!r) return null;
  return Object.fromEntries(Object.entries(r.fields ?? {}).map(([k, v]) => [k, dec(v as Val)]));
}

/** Every document of a collection (fields decoded), paged 300 at a time. */
export async function listDocs(col: string): Promise<{ id: string; data: Record<string, any> }[]> {
  const out: { id: string; data: Record<string, any> }[] = [];
  let pt = "";
  do {
    const r = await call("GET", `${BASE}/${col}?pageSize=300${pt ? `&pageToken=${encodeURIComponent(pt)}` : ""}`);
    for (const d of r?.documents ?? []) out.push({ id: String(d.name).split("/").pop()!, data: Object.fromEntries(Object.entries(d.fields ?? {}).map(([k, v]) => [k, dec(v as Val)])) });
    pt = r?.nextPageToken ?? "";
  } while (pt);
  return out;
}
