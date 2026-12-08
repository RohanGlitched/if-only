/**
 * JSON-RPC proxy so the RPC key stays on the server. Read methods only; batches allowed.
 *
 * - Reads only: no sendTransaction (every user transaction goes through /api/relay, which checks and co-signs it;
 *   the /blink page sends through /api/actions/send). simulateTransaction stays: it changes nothing.
 * - getProgramAccounts only for our program.
 * - Browser calls (an Origin or Referer header) must come from our own sites. Calls without either (the Android
 *   app, scripts) are allowed with their own per-network budget.
 * - Per-network budgets are shared across server instances in Firestore (lib/server/limits.ts softBudget, about one
 *   write per 25 calls), on top of the per-instance burst limit. They pace reads only, so they fall back to memory
 *   when Firestore does not answer.
 * - A refused call answers HTTP 403 or 429: the Android client then moves on to its fallback RPC by itself.
 */
import { RPC_URL, clientIp, json, programId } from "@/lib/server/env";
import { allow } from "@/lib/server/rateLimit";
import { softBudget } from "@/lib/server/limits";

export const dynamic = "force-dynamic";

const ALLOWED = new Set([
  "getLatestBlockhash",
  "getAccountInfo",
  "getMultipleAccounts",
  "getBalance",
  "getTokenAccountBalance",
  "getTokenAccountsByOwner",
  "getSignatureStatuses",
  "getTransaction",
  "simulateTransaction",
  "getSlot",
  "getBlockHeight",
  "getProgramAccounts",
  "getMinimumBalanceForRentExemption",
  "getFeeForMessage",
  "getEpochInfo",
  "getVersion",
  "getHealth",
  "isBlockhashValid",
  "getRecentPrioritizationFees",
  "getGenesisHash",
  "getSignaturesForAddress",
]);

const MAX_BODY = 64 * 1024;
const MAX_BATCH = 20;
/** Calls per network per hour: browsers on our sites (judges in one room share a network), and clients with no Origin. */
const BUDGET_BROWSER = 15_000;
const BUDGET_APP = 8_000;
const BUDGET_GPA = 600;

/** Our sites. A preview deployment calls its own host, which is allowed as same-origin. */
const SITES = new Set(["ifonlymarkets.xyz", "www.ifonlymarkets.xyz", "iff-ten.vercel.app", "localhost", "127.0.0.1"]);

interface RpcReq {
  jsonrpc?: string;
  id?: unknown;
  method?: string;
  params?: unknown[];
}

function rpcError(id: unknown, message: string, code = -32601) {
  return { jsonrpc: "2.0", id: id ?? null, error: { code, message } };
}

const hostOf = (v: string | null) => {
  if (!v) return null;
  try {
    return new URL(v).hostname;
  } catch {
    return "";
  }
};

/** "browser" from one of our sites, "app" with no Origin or Referer, or null for a browser on someone else's site. */
function caller(req: Request): "browser" | "app" | null {
  const origin = req.headers.get("origin");
  const referer = req.headers.get("referer");
  const host = hostOf(origin && origin !== "null" ? origin : referer);
  if (host === null) return origin === "null" ? null : "app";
  const self = (req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? "").split(":")[0];
  return host && (SITES.has(host) || host === self) ? "browser" : null;
}

export async function POST(req: Request) {
  const ip = clientIp(req);
  if (!allow(`rpc:${ip}`, 60, 8)) return json(rpcError(null, "Too many requests. Slow down and try again.", 429), 429);
  const who = caller(req);
  if (!who) return json(rpcError(null, "This RPC serves ifonlymarkets.xyz only.", -32003), 403);
  try {
    const text = await req.text();
    if (text.length > MAX_BODY) return json(rpcError(null, "Request too large.", -32600), 413);
    const body = JSON.parse(text) as RpcReq | RpcReq[];
    const list = Array.isArray(body) ? body : [body];
    if (list.length === 0 || list.length > MAX_BATCH) return json(rpcError(null, `Send between 1 and ${MAX_BATCH} calls per batch.`, -32600), 400);
    const bad = list.find((r) => !r || typeof r.method !== "string" || !ALLOWED.has(r.method));
    if (bad) {
      const msg = (r: RpcReq) =>
        r?.method === "sendTransaction"
          ? "This RPC only reads. Send transactions through /api/relay, or through your own RPC."
          : `Method ${r?.method ?? "?"} is not available through this proxy.`;
      // 403, not 200: a client with a fallback RPC (the Android app) moves on to it
      return json(Array.isArray(body) ? list.map((r) => rpcError(r?.id, msg(r))) : rpcError(bad.id, msg(bad)), 403);
    }
    // getProgramAccounts: our program only, and rarer
    const gpa = list.filter((r) => r.method === "getProgramAccounts");
    if (gpa.length) {
      const pid = programId()?.toBase58();
      if (!pid || gpa.some((r) => !Array.isArray(r.params) || r.params[0] !== pid))
        return json(rpcError(gpa[0].id, "getProgramAccounts is only available for the If Only program.", -32602), 403);
      if (!allow(`rpc-gpa:${ip}`, 6, 0.5) || !softBudget(`rpc-gpa:${ip}`, BUDGET_GPA, 3600, gpa.length, req))
        return json(rpcError(null, "Too many account scans. Try again in a few seconds.", 429), 429);
    }
    if (!softBudget(`rpc-${who}:${ip}`, who === "browser" ? BUDGET_BROWSER : BUDGET_APP, 3600, list.length, req))
      return json(rpcError(null, "This network has made a lot of RPC calls this hour. Try again later.", 429), 429);
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 15_000);
    try {
      const upstream = await fetch(RPC_URL, { method: "POST", headers: { "content-type": "application/json" }, body: text, signal: ctl.signal });
      const out = await upstream.text();
      return new Response(out, { status: upstream.status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
    } finally {
      clearTimeout(timer);
    }
  } catch (e) {
    const aborted = e instanceof Error && e.name === "AbortError";
    return json(rpcError(null, aborted ? "The network took too long to answer. Try again." : "Could not read that request.", -32700), aborted ? 504 : 400);
  }
}

export function GET() {
  return json({ error: "Send JSON-RPC requests with POST." }, 405);
}
