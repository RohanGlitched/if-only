/**
 * Solana Action (Blink): trade an If Only world from any Blink client.
 * GET  /api/actions/trade?event=ID[&world=yes|no&side=long|short&usd=50&m=0&lev=3]  metadata and buttons
 *      (without ?event, the first open flagship event)
 * POST /api/actions/trade?event=ID&world=..&side=..&usd=..  { account }  a devnet transaction for the account to sign
 * The transaction opens the account if needed, splits the dollars and opens the position, with our relayer as fee payer.
 * Grants (the mint, the USDC account's rent, the event account's rent) use the same Firestore budgets as the faucet
 * and the relay, plus a global hourly Blink budget, and are counted only after the transaction simulated within its
 * spend bound (lib/server/blink.ts). Rent grants fail closed.
 */
import { checkLimits, refund, LIMITS_DOWN, LIMITS_DOWN_MESSAGE, type Limit } from "@/lib/server/limits";
import { grantAta, grantWorldRent } from "@/lib/server/grants";
import { after } from "next/server";
import { clientIp, faucetKeypair } from "@/lib/server/env";
import { ipHash, recordWallet } from "@/lib/server/walletMeta";
import { allow } from "@/lib/server/rateLimit";
import { chainSnapshot } from "@/lib/data/chain";
import { deriveEvent } from "@/lib/data/derive";
import type { Snapshot } from "@/lib/data/source";
import { listing } from "@/lib/server/listing";
import { ACTIONS_HEADERS, BLINK_LIMITS, actionJson, buildBlinkTx, parseBlinkParams } from "@/lib/server/blink";

export const dynamic = "force-dynamic";

const pct = (p: number | null) => (p === null ? "—" : `${p < 0.01 ? "<1" : p > 0.99 ? ">99" : Math.round(p * 100)}%`);
const money = (v: number) => `$${v.toLocaleString("en-US", { minimumFractionDigits: v >= 1000 ? 0 : 2, maximumFractionDigits: v >= 1000 ? 0 : 2 })}`;

/** The event a bare GET /api/actions/trade shows: the first open flagship event, else the open event with the most volume. */
function defaultEventId(snap: Snapshot): number | null {
  const { flagship, delisted } = listing();
  const hidden = new Set(delisted);
  const open = snap.events.filter((e) => e.kind !== "reality" && e.status === "open" && snap.now < e.closeTs && !hidden.has(e.id));
  const flag = flagship.map((id) => open.find((e) => e.id === id)).find((e) => !!e);
  if (flag) return flag.id;
  const best = open
    .map((e) => deriveEvent(e, snap.oracles, snap.now))
    .sort((a, b) => b.volume - a.volume)[0];
  return best ? best.event.id : null;
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const origin = url.origin;
  const q = url.searchParams;
  let snap;
  try {
    snap = await chainSnapshot();
  } catch {
    return actionJson({ message: "Devnet did not answer. Try again in a moment." }, 503);
  }
  // no ?event: the first open flagship event, else the open event with the most volume
  if (!q.get("event")) {
    const fallback = defaultEventId(snap);
    if (fallback === null) return actionJson({ message: "No event is open for trading right now." }, 404);
    q.set("event", String(fallback));
  }
  const p = parseBlinkParams(q, false);
  if (typeof p === "string") return actionJson({ message: p }, 400);
  const ev = snap.events.find((e) => e.id === p.eventId);
  if (!ev) return actionJson({ message: `Event ${p.eventId} is not listed.` }, 404);
  const v = deriveEvent(ev, snap.oracles, snap.now);
  const m = v.markets[p.m] ?? v.m0;
  const sym = m?.symbol ?? "SOL";
  const open = ev.status === "open" && snap.now < ev.closeTs;
  const base = `${origin}/api/actions/trade?event=${ev.id}&m=${p.m}`;
  const picked = q.has("world") && q.has("side");
  const wName = p.world === 0 ? "YES" : "NO";
  const verb = p.side === "long" ? "Long" : "Short";
  const usdParam = { type: "number", name: "usd", label: `Margin, $${BLINK_LIMITS.minUsd} to $${BLINK_LIMITS.maxUsd}`, required: true, min: BLINK_LIMITS.minUsd, max: BLINK_LIMITS.maxUsd };

  const description = [
    `If Only splits this event into a YES world and a NO world. Odds YES ${pct(v.pAmm)}.`,
    m ? `${sym} is ${money(m.worlds[0].mark)} in the YES world and ${money(m.worlds[1].mark)} in the NO world (spot ${money(m.spot)}).` : "",
    `Your dollars are split into YES$ and NO$ and trade at ${p.lev}x in the world you pick; the world that does not happen refunds you. Devnet, practice dollars: a new wallet gets practice USDC and our relayer pays the fee.`,
  ]
    .filter(Boolean)
    .join(" ");

  const actions = picked
    ? [
        ...[25, 100].map((usd) => ({ type: "transaction", label: `${verb} with $${usd}`, href: `${base}&world=${wName.toLowerCase()}&side=${p.side}&usd=${usd}&lev=${p.lev}` })),
        { type: "transaction", label: `${verb} ${sym} if ${wName}`, href: `${base}&world=${wName.toLowerCase()}&side=${p.side}&lev=${p.lev}&usd={usd}`, parameters: [usdParam] },
      ]
    : [
        { type: "transaction", label: `Long ${sym} if YES · $50`, href: `${base}&world=yes&side=long&usd=50&lev=${p.lev}` },
        { type: "transaction", label: `Short ${sym} if NO · $50`, href: `${base}&world=no&side=short&usd=50&lev=${p.lev}` },
        {
          type: "transaction",
          label: "Trade",
          href: `${base}&world={world}&side={side}&usd={usd}&lev=${p.lev}`,
          parameters: [
            { type: "select", name: "world", label: "World", required: true, options: [{ label: "If YES", value: "yes", selected: true }, { label: "If NO", value: "no" }] },
            { type: "select", name: "side", label: "Direction", required: true, options: [{ label: "Long", value: "long", selected: true }, { label: "Short", value: "short" }] },
            usdParam,
          ],
        },
      ];

  return actionJson({
    type: "action",
    icon: `${origin}/icon-512.png`,
    title: picked ? `${verb} ${sym} only if ${wName}: ${ev.question}` : ev.question,
    description,
    label: open ? "Trade" : "Trading closed",
    ...(open ? { links: { actions } } : { disabled: true, error: { message: "This event has stopped trading." } }),
  });
}

export async function POST(req: Request) {
  const url = new URL(req.url);
  const p = parseBlinkParams(url.searchParams, true);
  if (typeof p === "string") return actionJson({ message: p }, 400);
  let account = "";
  try {
    account = String(((await req.json()) as { account?: string }).account ?? "");
  } catch {
    return actionJson({ message: "Send { account } as JSON." }, 400);
  }
  const ip = clientIp(req);
  if (!allow(`blink-burst:${ip}`, 10, 0.5)) return actionJson({ message: "Too many requests at once. Wait a few seconds." }, 429);
  if (!allow(`blink-build:${account}`, 6, 0.1)) return actionJson({ message: "Too many requests for this wallet at once. Wait a few seconds." }, 429);
  try {
    const built = await buildBlinkTx(p, account, async (needs) => {
      // every Blink the relayer signs: per network, per wallet, and for everyone (hourly)
      const base: Limit[] = [
        { key: `blink-ip:${ip}`, max: 120, windowSec: 3600 },
        { key: `blink-w:${account}`, max: 20, windowSec: 3600 },
        { key: "blink-all", max: 600, windowSec: 3600 },
      ];
      // the mint shares the faucet's once-per-30-minutes wallet limit, so a Blink is not a second faucet
      const mint: Limit[] = needs.mint
        ? [
            { key: `faucet-w:${account}`, max: 1, windowSec: 1800 },
            { key: "faucet-all", max: 300, windowSec: 3600 },
          ]
        : [];
      const over = await checkLimits([...base, ...mint], req, { failClosed: needs.ata || needs.worldRent });
      if (over === LIMITS_DOWN) return LIMITS_DOWN_MESSAGE;
      if (over)
        return over.key.startsWith("faucet-w:")
          ? "This wallet got practice USDC in the last 30 minutes. Try a smaller amount, or come back later."
          : over.key === "blink-all" || over.key === "faucet-all"
            ? "Blinks are at their hourly budget. Try again in a few minutes."
            : "This wallet or network has asked for many trades this hour. Try again later.";
      const counted = [...base, ...mint];
      // the USDC account's rent: once per wallet ever, shared with the faucet (relay-ata), within the ATA caps
      const ata = needs.ata ? await grantAta(account, ip, req) : null;
      if (ata && !ata.ok) {
        await refund(counted, req);
        return ata.error;
      }
      // the event account's rent: the relay's world-rent budgets
      const world = needs.worldRent ? await grantWorldRent([account], ip, req) : null;
      if (world && !world.ok) {
        await Promise.all([refund(counted, req), ata?.ok ? ata.undo() : null]);
        return world.error;
      }
      // a Blink that mints is a faucet claim: record its network hash, as the faucet does
      const auth = needs.mint ? faucetKeypair() : null;
      if (auth) {
        const h = ipHash(ip, auth.secretKey);
        after(() => recordWallet(account, h, "blink", req).catch(() => {}));
      }
      return null;
    });
    const transaction = built.tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64");
    return actionJson({ type: "transaction", transaction, message: built.message });
  } catch (e) {
    const msg = e instanceof Error && e.message ? e.message : "Could not build this trade right now.";
    console.error("blink failed", msg);
    return actionJson({ message: msg }, 422);
  }
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: ACTIONS_HEADERS });
}
