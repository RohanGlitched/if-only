/**
 * JSON-RPC proxy so the RPC key stays on the server. Allowlisted methods only; batches allowed.
 */
import { RPC_URL, clientIp, json } from "@/lib/server/env";
import { allow } from "@/lib/server/rateLimit";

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
  "sendTransaction",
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

interface RpcReq {
  jsonrpc?: string;
  id?: unknown;
  method?: string;
}

function rpcError(id: unknown, message: string, code = -32601) {
  return { jsonrpc: "2.0", id: id ?? null, error: { code, message } };
}

export async function POST(req: Request) {
  const ip = clientIp(req);
  if (!allow(`rpc:${ip}`, 60, 8)) return json(rpcError(null, "Too many requests. Slow down and try again.", 429), 429);
  try {
    const text = await req.text();
    if (text.length > MAX_BODY) return json(rpcError(null, "Request too large.", -32600), 413);
    const body = JSON.parse(text) as RpcReq | RpcReq[];
    const list = Array.isArray(body) ? body : [body];
    if (list.length === 0 || list.length > MAX_BATCH) return json(rpcError(null, `Send between 1 and ${MAX_BATCH} calls per batch.`, -32600), 400);
    const bad = list.find((r) => !r || typeof r.method !== "string" || !ALLOWED.has(r.method));
    if (bad) return json(Array.isArray(body) ? list.map((r) => rpcError(r?.id, `Method ${r?.method ?? "?"} is not available through this proxy.`)) : rpcError(bad.id, `Method ${bad.method ?? "?"} is not available through this proxy.`), 400);
    // getProgramAccounts is heavy: keep it rarer
    if (list.some((r) => r.method === "getProgramAccounts") && !allow(`rpc-gpa:${ip}`, 6, 0.5)) {
      return json(rpcError(null, "Too many account scans. Try again in a few seconds.", 429), 429);
    }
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
    return json(rpcError(null, aborted ? "Devnet took too long to answer. Try again." : "Could not read that request.", -32700), aborted ? 504 : 400);
  }
}

export function GET() {
  return json({ error: "Send JSON-RPC requests with POST." }, 405);
}
