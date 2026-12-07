/**
 * Event proposals. Public listings are curated while public events cannot be vault-funded safely,
 * so the form on /events sends a proposal here; it is validated and stored in Firestore `iff_proposals`
 * for review. Nothing is sent on chain. Rate limited per network and overall.
 */
import { PublicKey } from "@solana/web3.js";
import { clientIp, json } from "@/lib/server/env";
import { checkLimits, refund, type Limit } from "@/lib/server/limits";
import { FIRESTORE_DOCS, firestoreIndexerOn, firestoreToken, firestoreTokenReset } from "@/lib/data/indexerFirestore";

export const dynamic = "force-dynamic";

const CATEGORIES = ["Crypto", "Macro", "Sports", "Politics", "Other"];
const SYMBOLS = ["SOL", "BTC", "ETH"];

interface Proposal {
  question: string;
  category: number;
  kind: "oracle" | "manual";
  asset?: number;
  cmp?: "gte" | "lt";
  threshold?: number;
  source: string;
  resolver?: string;
  closeTs: number;
  resolveTs: number;
  p0: number;
  note?: string;
  wallet?: string;
}

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : NaN);

/** Returns the proposal or one sentence that says what to change. */
function validate(b: Record<string, unknown>, now: number): Proposal | string {
  const question = str(b.question, 200);
  if (!question || question.length > 160) return "Write a YES or NO question of up to 160 characters.";
  if (!question.endsWith("?")) return "End the question with a question mark.";
  const category = num(b.category);
  if (!(category >= 0 && category < CATEGORIES.length)) return "Pick a category.";
  const kind = b.kind === "manual" ? "manual" : b.kind === "oracle" ? "oracle" : null;
  if (!kind) return "Pick how the event resolves.";
  const source = str(b.source, 200);
  if (!/^https:\/\/\S+\.\S+/.test(source) || source.length > 96) return "Link the public page that will show the result (https, up to 96 characters).";
  const closeTs = Math.floor(num(b.closeTs));
  const resolveTs = Math.floor(num(b.resolveTs));
  if (!(resolveTs > now + 3600) || resolveTs > now + 400 * 86400) return "Pick a resolution time from an hour to about a year from now.";
  if (!(closeTs < resolveTs) || closeTs < now + 1800) return "Trading has to close before resolution and at least 30 minutes from now.";
  const p0 = num(b.p0);
  if (!(p0 >= 0.05 && p0 <= 0.95)) return "Pick starting odds from 5% to 95%.";
  const out: Proposal = { question, category, kind, source, closeTs, resolveTs, p0 };
  if (kind === "oracle") {
    const asset = num(b.asset);
    const threshold = num(b.threshold);
    if (!(asset >= 0 && asset < SYMBOLS.length)) return "Pick the asset the condition is about.";
    if (!(threshold > 0)) return "Enter the price that decides the event.";
    out.asset = asset;
    out.cmp = b.cmp === "lt" ? "lt" : "gte";
    out.threshold = threshold;
  } else {
    const resolver = str(b.resolver, 80);
    if (resolver) out.resolver = resolver;
  }
  const note = str(b.note, 500);
  if (note) out.note = note;
  const wallet = str(b.wallet, 60);
  if (wallet) {
    try {
      out.wallet = new PublicKey(wallet).toBase58();
    } catch {
      return "The connected wallet address is not valid.";
    }
  }
  return out;
}

function fields(p: Proposal, ip: string) {
  const f: Record<string, unknown> = {};
  const set = (k: string, v: unknown) => {
    if (v === undefined) return;
    if (typeof v === "string") f[k] = { stringValue: v };
    else if (typeof v === "number") f[k] = Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  };
  for (const [k, v] of Object.entries(p)) set(k, v);
  set("status", "received");
  set("ipHash", hash(ip));
  f.createdAt = { timestampValue: new Date().toISOString() };
  return f;
}

/** A short non-reversible tag for the network, so repeat proposals can be grouped without storing the address. */
function hash(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}

export async function POST(req: Request) {
  const now = Math.floor(Date.now() / 1000);
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return json({ error: "Send the proposal as JSON." }, 400);
  }
  const v = validate(body, now);
  if (typeof v === "string") return json({ error: v }, 400);
  if (!firestoreIndexerOn()) return json({ error: "Proposals are not being collected on this deployment." }, 503);

  const ip = clientIp(req);
  const limits: Limit[] = [
    { key: `prop:ip:${ip}`, max: 3, windowSec: 3600 },
    { key: "prop:all", max: 200, windowSec: 86400 },
  ];
  const over = await checkLimits(limits, req);
  if (over) return json({ error: over.key === "prop:all" ? "Proposals are paused for today. Try again tomorrow." : "You have sent a few proposals already. Try again in an hour." }, 429);

  try {
    const r = await fetch(`${FIRESTORE_DOCS.api}/${FIRESTORE_DOCS.root}/iff_proposals`, {
      method: "POST",
      headers: { authorization: `Bearer ${await firestoreToken(req)}`, "content-type": "application/json", "x-goog-user-project": FIRESTORE_DOCS.project },
      body: JSON.stringify({ fields: fields(v, ip) }),
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
    if (r.status === 401) firestoreTokenReset();
    if (!r.ok) throw new Error(`Firestore answered ${r.status}`);
    const j = (await r.json()) as { name?: string };
    const id = j.name?.split("/").pop() ?? "";
    return json({ ok: true, id: id.slice(0, 8), status: "received" }, 200, { "cache-control": "no-store" });
  } catch (e) {
    console.error("proposal store", e instanceof Error ? e.message : e);
    await refund(limits, req);
    return json({ error: "The proposal could not be saved right now. Try again in a minute." }, 503);
  }
}
