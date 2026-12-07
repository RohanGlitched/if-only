"use client";

/**
 * Program events decoded in the browser from transaction logs (the same events the keeper's indexer reads),
 * and a wallet's own recent activity rebuilt from RPC, for when the indexer has no rows for it yet.
 */
import { BorshCoder, EventParser, type Idl } from "@coral-xyz/anchor";
import { PublicKey } from "@solana/web3.js";
import idl from "@/lib/idl/if_only.json";
import type { ActivityRow } from "@/lib/data/indexer";
import { PROGRAM_ID } from "./programInfo";
import { rpcConnection } from "./program";

export interface ProgramEvent {
  name: string;
  data: Record<string, unknown>;
}

let parser: EventParser | null = null;

/** Decodes If Only events from a transaction's log messages. Keys are camelCased like the SDK's parseEvents. */
export function parseEvents(logs: string[]): ProgramEvent[] {
  parser ??= new EventParser(PROGRAM_ID, new BorshCoder(idl as Idl));
  const out: ProgramEvent[] = [];
  try {
    for (const e of parser.parseLogs(logs)) {
      const data: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(e.data as Record<string, unknown>)) data[k.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase())] = v;
      out.push({ name: e.name, data });
    }
  } catch {}
  return out;
}

const num = (v: unknown) => (v === null || v === undefined ? 0 : typeof v === "number" ? v : Number(String(v)));
const r6 = (v: unknown) => num(v) / 1e6;
const key = (v: unknown) => (v instanceof PublicKey ? v.toBase58() : String(v ?? ""));

/** One activity row per user-facing event, shaped like the indexer's rows. */
export function eventToRow(sig: string, t: number, e: ProgramEvent): ActivityRow | null {
  const d = e.data;
  const base = { sig, t, eventId: num(d.eventId), owner: key(d.owner) };
  switch (e.name) {
    case "Traded": {
      const sizeDelta = num(d.sizeDelta);
      const newSize = num(d.newSize);
      const pnl = r6(d.realizedPnl);
      const adds = pnl === 0 && Math.abs(newSize) >= Math.abs(newSize - sizeDelta);
      return { ...base, kind: "trade", world: num(d.world) as 0 | 1, marketIdx: num(d.marketIdx), size: sizeDelta / 1e6, price: r6(d.fillPrice), notional: r6(d.notional), fee: r6(d.fee), pnl: adds ? null : pnl };
    }
    case "Swapped": {
      const amountIn = r6(d.amountIn);
      return { ...base, kind: "swap", world: (num(d.dir) === 0 ? 1 : 0) as 0 | 1, marketIdx: null, size: amountIn, price: amountIn > 0 ? r6(d.amountOut) / amountIn : null, notional: amountIn, fee: r6(d.fee), pnl: null };
    }
    case "Split":
    case "Merged": {
      const usdc = r6(d.usdc);
      return { ...base, kind: e.name === "Split" ? "split" : "merge", world: null, marketIdx: null, size: usdc, price: null, notional: usdc, fee: 0, pnl: null };
    }
    case "Liquidated":
      return { ...base, kind: "liquidate", world: num(d.world) as 0 | 1, marketIdx: null, size: r6(d.notionalClosed), price: null, notional: r6(d.notionalClosed), fee: r6(d.penalty), pnl: r6(d.realizedPnl) };
    case "Landed":
      return { ...base, kind: "land", world: num(d.world) as 0 | 1, marketIdx: null, size: r6(d.balMoved), price: null, notional: r6(d.balMoved), fee: r6(d.fee), pnl: r6(d.realizedOnNet) };
  }
  return null;
}

/** Events of one confirmed transaction; retries briefly because a just-confirmed transaction can take a moment to be served. */
export async function txEvents(sig: string, tries = 4): Promise<ProgramEvent[]> {
  for (let i = 0; i < tries; i++) {
    const tx = await rpcConnection()
      .getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 })
      .catch(() => null);
    if (tx?.meta?.logMessages) return parseEvents(tx.meta.logMessages);
    await new Promise((r) => setTimeout(r, 900 + i * 600));
  }
  return [];
}

const walletCache = new Map<string, { at: number; rows: ActivityRow[] }>();

/** The wallet's own recent If Only activity, read from its signatures. Cached for 20 s. */
export async function walletActivity(owner: string, opts: { eventId?: number; limit?: number } = {}): Promise<ActivityRow[]> {
  const limit = opts.limit ?? 20;
  const hit = walletCache.get(owner);
  let rows: ActivityRow[];
  if (hit && Date.now() - hit.at < 20_000) rows = hit.rows;
  else {
    const conn = rpcConnection();
    const sigs = (await conn.getSignaturesForAddress(new PublicKey(owner), { limit: 20 }, "confirmed")).filter((s) => !s.err);
    // one JSON-RPC batch through the proxy instead of a request per transaction
    const res = sigs.length
      ? await fetch(conn.rpcEndpoint, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(sigs.map((s, i) => ({ jsonrpc: "2.0", id: i, method: "getTransaction", params: [s.signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 }] }))),
        })
          .then((r) => r.json() as Promise<{ id: number; result?: { blockTime?: number | null; meta?: { logMessages?: string[] } } | null }[]>)
          .catch(() => [])
      : [];
    const txs = sigs.map((_, i) => (Array.isArray(res) ? res.find((x) => x.id === i)?.result ?? null : null));
    rows = [];
    txs.forEach((tx, i) => {
      if (!tx?.meta?.logMessages) return;
      const t = tx.blockTime ?? sigs[i].blockTime ?? 0;
      for (const e of parseEvents(tx.meta.logMessages)) {
        const r = eventToRow(sigs[i].signature, t, e);
        if (r && r.owner === owner) rows.push(r);
      }
    });
    rows.sort((a, b) => b.t - a.t);
    walletCache.set(owner, { at: Date.now(), rows });
  }
  return rows.filter((r) => opts.eventId === undefined || r.eventId === opts.eventId).slice(0, limit);
}

export function forgetWalletActivity(owner?: string) {
  if (owner) walletCache.delete(owner);
  else walletCache.clear();
}
