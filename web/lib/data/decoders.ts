/**
 * Maps Anchor-decoded program accounts (camelCase fields, BN numbers) to the app's human-unit types.
 * Field names follow PROGRAM-SPEC.md and the SDK (iff/sdk/src/client.ts). Where the program may name a
 * field one of several ways, every candidate is tried, so a rename in the program degrades to a default
 * instead of a crash. Units: USD, sizes and prices are 6-decimal fixed point on chain.
 */
import type { PublicKey } from "@solana/web3.js";
import type {
  AssetId,
  Config,
  EventAccount,
  EventKind,
  EventStatus,
  LpPosition,
  Market,
  MarketWorld,
  Oracle,
  OracleSample,
  Pos,
  Vault,
  World,
  WorldAccount,
} from "./types";
import { displayQuestion } from "./questionText";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Raw = Record<string, any>;

const E6 = 1_000_000;

/** BN | bigint | number | string → JS number (unscaled). */
export function num(v: any): number {
  if (v === null || v === undefined) return 0;
  if (typeof v === "number") return v;
  if (typeof v === "bigint") return Number(v);
  if (typeof v === "string") return Number(v);
  if (typeof v.toString === "function") return Number(v.toString());
  return 0;
}

const usd = (v: any) => num(v) / E6;

const snake = (n: string) => n.replace(/[A-Z]/g, (c) => "_" + c.toLowerCase());

/** First defined field among candidate names, camelCase or the IDL's snake_case. */
function g(o: Raw | undefined, ...names: string[]): any {
  if (!o) return undefined;
  for (const n of names) {
    if (o[n] !== undefined) return o[n];
    const s = snake(n);
    if (o[s] !== undefined) return o[s];
  }
  return undefined;
}

function key(v: any): string {
  if (!v) return "";
  if (typeof v === "string") return v;
  return (v as PublicKey).toBase58?.() ?? String(v);
}

export function decodeText(bytes: any): string {
  if (typeof bytes === "string") return bytes;
  if (!bytes) return "";
  const b = Buffer.from(bytes as number[]);
  const end = b.indexOf(0);
  return b.subarray(0, end < 0 ? b.length : end).toString("utf8");
}

/** f64 stored as u64 bits. */
export function f64FromBits(v: any): number {
  if (typeof v === "number") return v;
  if (v === null || v === undefined) return 0;
  try {
    const big = BigInt(v.toString());
    const dv = new DataView(new ArrayBuffer(8));
    dv.setBigUint64(0, big, true);
    return dv.getFloat64(0, true);
  } catch {
    return 0;
  }
}

function pair(o: Raw, name: string, scale = E6): [number, number] {
  const v = g(o, name);
  if (Array.isArray(v)) return [num(v[0]) / scale, num(v[1]) / scale];
  return [num(g(o, `${name}Yes`)) / scale, num(g(o, `${name}No`)) / scale];
}

/** Plain u8 enums decode to numbers; Anchor enums decode to `{ open: {} }`. */
function enumIndex(v: any): number | string {
  if (typeof v === "number") return v;
  if (v && typeof v === "object" && !("toNumber" in v)) return Object.keys(v)[0]?.toLowerCase() ?? "";
  return num(v);
}

/** Oracle limits as the program applies them (Config::staleness_risk: 0 means the 120 s default, capped by max_staleness). */
function staleness(c: Raw): Pick<Config, "maxStaleness" | "maxStalenessRisk" | "maxAllocPublic" | "allowManualOracle"> {
  const loose = g(c, "maxStaleness");
  if (loose === undefined || loose === null) return {};
  const max = num(loose);
  const riskRaw = g(c, "maxStalenessRisk");
  const out: Pick<Config, "maxStaleness" | "maxStalenessRisk" | "maxAllocPublic" | "allowManualOracle"> = { maxStaleness: max };
  if (riskRaw !== undefined && riskRaw !== null) {
    const r = num(riskRaw);
    out.maxStalenessRisk = Math.min(r > 0 ? r : 120, max);
  }
  const alloc = g(c, "maxAllocPublic");
  if (alloc !== undefined && alloc !== null) out.maxAllocPublic = usd(alloc);
  const man = g(c, "allowManualOracle");
  if (typeof man === "boolean") out.allowManualOracle = man;
  return out;
}

/** v3 swap fee ramp and cut-off lead (Config::swap_fee_at, Event::swap_cutoff); absent on v2 configs. */
function swapParams(c: Raw): Pick<Config, "swapFeeRampPct" | "swapFeeMaxBps" | "swapCutoffMin" | "liqEmaSecs"> {
  const out: Pick<Config, "swapFeeRampPct" | "swapFeeMaxBps" | "swapCutoffMin" | "liqEmaSecs"> = {};
  const ema = g(c, "liqEmaSecs");
  if (ema !== undefined && ema !== null) out.liqEmaSecs = num(ema);
  const ramp = g(c, "swapFeeRampPct");
  if (ramp !== undefined && ramp !== null) out.swapFeeRampPct = num(ramp);
  const max = g(c, "swapFeeMaxBps");
  if (max !== undefined && max !== null) out.swapFeeMaxBps = num(max);
  const lead = g(c, "swapCutoffMin");
  if (lead !== undefined && lead !== null) out.swapCutoffMin = num(lead);
  return out;
}

export function decodeConfig(c: Raw): Config {
  const vault = num(g(c, "feeVaultPct")) || 70;
  const protocol = num(g(c, "feeProtocolPct")) || 20;
  const creator = num(g(c, "feeCreatorPct")) || 10;
  return {
    admin: key(c.admin),
    keeper: key(c.keeper),
    usdcMint: key(g(c, "usdcMint")),
    protocol: key(c.protocol),
    takerFeeBps: num(g(c, "takerFeeBps")),
    swapFeeBps: num(g(c, "swapFeeBps")),
    landFeeBps: num(g(c, "landFeeBps")),
    feeSplit: { vault, protocol, creator },
    imBps: num(g(c, "imBps")),
    mmBps: num(g(c, "mmBps")),
    liqPenaltyBps: num(g(c, "liqPenaltyBps")),
    maxPremiumBps: num(g(c, "maxPremiumBps")),
    bondUsdc: usd(g(c, "bondUsdc")),
    ...staleness(c),
    ...swapParams(c),
  };
}

export function decodeOracle(address: string, o: Raw): Oracle {
  const len = num(g(o, "histLen", "historyLen"));
  const head = num(g(o, "histHead", "historyHead"));
  const ring: Raw[] = g(o, "history") ?? [];
  const cap = ring.length || 128;
  const history: OracleSample[] = [];
  const start = len < cap ? 0 : head;
  for (let i = 0; i < Math.min(len, cap); i++) {
    const s = ring[(start + i) % cap];
    if (!s) continue;
    history.push({ ts: num(g(s, "ts")), price: usd(g(s, "price")) });
  }
  const feed = g(o, "feedId");
  return {
    address,
    assetId: num(g(o, "assetId")) as AssetId,
    symbol: decodeText(g(o, "symbol")),
    feedId: Array.isArray(feed) ? Buffer.from(feed).toString("hex") : "",
    pythAccount: key(g(o, "pythAccount")),
    price: usd(g(o, "price")),
    conf: usd(g(o, "conf")),
    publishTs: num(g(o, "publishTs", "publishTime")),
    history,
  };
}

export function decodeVault(v: Raw): Vault {
  return {
    totalShares: num(g(v, "totalShares")) / E6,
    freeUsdc: usd(g(v, "freeUsdc")),
    allocated: usd(g(v, "allocated")),
    feesEarnedYes: usd(g(v, "feesEarnedYes")) || usd(g(v, "feesEarned")?.[0]),
    feesEarnedNo: usd(g(v, "feesEarnedNo")) || usd(g(v, "feesEarned")?.[1]),
    pnlRealized: usd(g(v, "pnlRealized")),
    ...(g(v, "donated") !== undefined && g(v, "donated") !== null ? { donated: usd(g(v, "donated")) } : {}),
  };
}

function decodeMarket(m: Raw): Market {
  const worlds: MarketWorld[] = [0, 1].map((w) => {
    const sub = g(m, "worlds")?.[w] as Raw | undefined;
    const at = (name: string) => (sub ? g(sub, name) : g(m, name)?.[w]);
    return {
      skew: num(at("skew")) / E6,
      oiLong: num(at("oiLong")) / E6,
      oiShort: num(at("oiShort")) / E6,
      volumeUsd: usd(at("volumeUsd") ?? at("volume")),
      entrySum: num(at("entrySum")) / (E6 * E6),
    };
  });
  return { assetId: num(g(m, "assetId")) as AssetId, skewScale: num(g(m, "skewScale")) / E6, worlds: [worlds[0], worlds[1]] };
}

const KINDS: EventKind[] = ["oracle", "manual", "reality"];
const STATUSES: EventStatus[] = ["open", "resolved", "landed"];

/** v4: the premium EMA per [world][market] (EMA_SCALE 1e8 fixed point) and its timestamp; absent before v4. */
function emaOf(e: Raw): Pick<EventAccount, "emaPrem" | "emaTs"> {
  const raw = g(e, "emaPrem");
  if (!Array.isArray(raw) || raw.length < 2) return {};
  const row = (r: unknown) => (Array.isArray(r) ? r.map((v) => num(v) / 1e8) : []);
  return { emaPrem: [row(raw[0]), row(raw[1])], emaTs: num(g(e, "emaTs")) };
}

export function decodeEvent(address: string, e: Raw): EventAccount {
  const kindRaw = enumIndex(g(e, "kind"));
  const kind = typeof kindRaw === "string" ? ((KINDS.find((k) => k === kindRaw) ?? "manual") as EventKind) : (KINDS[kindRaw] ?? "manual");
  const statusRaw = enumIndex(g(e, "status"));
  const status = typeof statusRaw === "string" ? ((STATUSES.find((s) => s === statusRaw) ?? "open") as EventStatus) : (STATUSES[statusRaw] ?? "open");
  const nMarkets = num(g(e, "nMarkets"));
  const markets = ((g(e, "markets") ?? []) as Raw[]).slice(0, nMarkets || undefined).map(decodeMarket);
  const condAsset = num(g(e, "condAsset")) as AssetId;
  const cmp = num(g(e, "condCmp")) === 1 ? "lt" : "gte";

  const x = num(g(e, "poolX"));
  let pool: EventAccount["pool"] = null;
  if (kind !== "reality" && (x > 0 || num(g(e, "poolY")) > 0)) {
    const y = num(g(e, "poolY"));
    const l0Raw = f64FromBits(g(e, "poolL0"));
    // L is stored in the same 6dp units as the reserves; accept a dollar-unit L too
    const l0 = l0Raw * 1000 < x + y ? l0Raw : l0Raw / E6;
    const lastRaw = g(e, "poolLLast", "poolL", "poolLastL", "poolLOld");
    const last = lastRaw !== undefined ? f64FromBits(lastRaw) : undefined;
    const feesPair = g(e, "poolFees");
    pool = {
      x: x / E6,
      y: y / E6,
      l0,
      t0: num(g(e, "poolT0")),
      lastL: last !== undefined && last > 0 ? (last * 1000 < x + y ? last : last / E6) : undefined,
      volume: usd(g(e, "poolVolume")),
      feesYes: Array.isArray(feesPair) ? usd(feesPair[0]) : usd(g(e, "poolFeesYes")),
      feesNo: Array.isArray(feesPair) ? usd(feesPair[1]) : usd(g(e, "poolFeesNo")),
    };
  }

  const resolverKey = key(g(e, "resolver"));
  return {
    address,
    id: num(g(e, "id")),
    creator: key(g(e, "creator")),
    question: displayQuestion(decodeText(g(e, "question")), num(g(e, "resolveTs"))),
    category: num(g(e, "category")),
    sourceUrl: decodeText(g(e, "sourceUrl")),
    kind,
    cond: kind === "oracle" ? { assetId: condAsset, cmp, threshold: usd(g(e, "condThreshold")) } : undefined,
    resolver: kind === "manual" && resolverKey ? resolverKey : undefined,
    closeTs: num(g(e, "closeTs")),
    resolveTs: num(g(e, "resolveTs")),
    status,
    outcome: status === "open" ? null : ((num(g(e, "outcome")) === 1 ? 1 : 0) as World),
    resolvedTs: status === "open" ? 0 : num(g(e, "resolvedTs")),
    resolvedPrice: status !== "open" && kind === "oracle" && num(g(e, "resolvedPrice")) > 0 ? usd(g(e, "resolvedPrice")) : null,
    totalSplit: usd(g(e, "totalSplit")),
    markets,
    ...emaOf(e),
    ledgers: {
      vaultBal: pair(e, "vaultBal"),
      protocolBal: pair(e, "protocolBal"),
      creatorBal: pair(e, "creatorBal"),
    },
    pool,
    stats: {
      nAccounts: num(g(e, "nAccounts")),
      nOpen: num(g(e, "nOpen")),
      feesTotal: pair(e, "feesTotal"),
      trades: num(g(e, "trades")),
      poolVolume: usd(g(e, "poolVolume")),
    },
  };
}

export function decodeWorldAccount(address: string, a: Raw, nMarkets = 3): WorldAccount {
  const rawPos: Raw[][] = g(a, "pos", "positions") ?? [[], []];
  const pos = [0, 1].map((w) =>
    Array.from({ length: Math.max(1, nMarkets) }, (_, m): Pos => {
      const p = rawPos[w]?.[m];
      return { size: num(g(p, "size")) / E6, entry: usd(g(p, "entry")) };
    }),
  ) as [Pos[], Pos[]];
  return {
    address,
    owner: key(g(a, "owner")),
    eventId: num(g(a, "eventId")),
    bal: pair(a, "bal"),
    pos,
    landed: !!g(a, "landed"),
    realizedPnl: pair(a, "realizedPnl"),
    feesPaid: usd(g(a, "feesPaid")),
  };
}

export function decodeLp(a: Raw): LpPosition {
  return { owner: key(g(a, "owner")), shares: num(g(a, "shares")) / E6 };
}
