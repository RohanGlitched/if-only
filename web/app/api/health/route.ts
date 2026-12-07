/**
 * Operational health. No secrets.
 * - rpc: slot.
 * - relayer and keeper: SOL balances against the relayer policy (lib/server/env.ts RELAYER_POLICY), and the runway the
 *   keeper measures (hours of SOL left at the burn of the last 3 hours, net of rent swept back; lib/server/runway.ts).
 * - faucet: the faucet key must be the test-USDC mint authority, and must not be the program keeper.
 * - indexer: Firestore configured, reachable, and its last indexed slot recent.
 * - listing: flagship and delisted events the site uses.
 */
import { LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import { connection, faucetKeypair, json, programId, relayerKeypair, usdcMint, RELAYER_POLICY } from "@/lib/server/env";
import { dataMode } from "@/lib/data/source";
import { chainReady } from "@/lib/data/chain";
import { indexerUrl } from "@/lib/data/serverIndexer";
import { firestoreIndexerOn, firestoreMeta } from "@/lib/data/indexerFirestore";
import { listing, listingSource } from "@/lib/server/listing";
import deployment from "@/lib/idl/devnet.json";
import { relayerLow, runways } from "@/lib/server/runway";

export const dynamic = "force-dynamic";

/** The keeper samples every ~10 s, so a healthy indexer has seen a program slot within a few minutes. */
const INDEXER_MAX_SLOT_LAG = 750; // ~5 min at ~400 ms a slot
const INDEXER_MAX_AGE_SEC = 300;
const KEEPER_LOW_SOL = 0.1;

const sol = (lamports: number) => Math.round((lamports / LAMPORTS_PER_SOL) * 1e6) / 1e6;

function keeperAddress(): string | null {
  const v = process.env.IFONLY_KEEPER || (deployment as { keeper?: string }).keeper;
  try {
    return v ? new PublicKey(v).toBase58() : null;
  } catch {
    return null;
  }
}

export async function GET(req: Request) {
  const conn = connection();
  const relayer = relayerKeypair();
  const faucet = faucetKeypair();
  const mint = usdcMint();
  const keeper = keeperAddress();
  const now = Math.floor(Date.now() / 1000);
  const out: Record<string, unknown> = { data: dataMode(), program: programId()?.toBase58() ?? null, generated_at: now };

  let slot: number | null = null;
  try {
    slot = await conn.getSlot("confirmed");
    out.rpc = { ok: true, slot };
  } catch {
    out.rpc = { ok: false, error: "The RPC did not answer." };
  }

  // SOL balances, and the runway the keeper measures
  const rw = await runways(req).catch(() => ({ relayer: null, keeper: null }));
  if (relayer) {
    try {
      const lamports = await conn.getBalance(relayer.publicKey, "confirmed");
      const bal = sol(lamports);
      const paused = bal < RELAYER_POLICY.relayReserveSol;
      const rentOn = bal >= RELAYER_POLICY.faucetReserveSol + RELAYER_POLICY.rentTopUpSol;
      out.relayer = {
        address: relayer.publicKey.toBase58(),
        sol: bal,
        reserve_sol: RELAYER_POLICY.relayReserveSol,
        faucet_reserve_sol: RELAYER_POLICY.faucetReserveSol,
        rent_topup_sol: RELAYER_POLICY.rentTopUpSol,
        // the faucet's SOL top-up is sent only to clients that ask for it with rent: true (program v1 clients)
        rent_topups: rentOn ? "on request only" : "paused",
        status: paused ? "paused" : rentOn ? "ok" : "low",
        runway: rw.relayer,
        runway_low: relayerLow(rw.relayer),
        ok: !paused,
        ...(paused
          ? { message: "The relayer is below its reserve, so sponsored transactions are paused until it is refilled." }
          : !rentOn
            ? { message: "The relayer is low: fees are still paid, but practice wallets get no SOL for rent until it is refilled." }
            : {}),
      };
    } catch {
      out.relayer = { address: relayer.publicKey.toBase58(), ok: false, error: "Could not read the relayer balance." };
    }
  } else out.relayer = { ok: false, error: "Not configured." };

  if (keeper) {
    try {
      const bal = sol(await conn.getBalance(new PublicKey(keeper), "confirmed"));
      out.keeper = { address: keeper, sol: bal, low_sol: KEEPER_LOW_SOL, runway: rw.keeper, ok: bal >= KEEPER_LOW_SOL };
    } catch {
      out.keeper = { address: keeper, ok: false, error: "Could not read the keeper balance." };
    }
  } else out.keeper = { ok: false, error: "Keeper address unknown." };

  // Faucet: mint authority only
  if (faucet && mint) {
    try {
      const info = await conn.getParsedAccountInfo(mint, "confirmed");
      const parsed = (info.value?.data as { parsed?: { info?: { mintAuthority?: string } } } | undefined)?.parsed;
      const auth = parsed?.info?.mintAuthority;
      const addr = faucet.publicKey.toBase58();
      const separate = addr !== keeper && addr !== relayer?.publicKey.toBase58();
      out.faucet = { mint: mint.toBase58(), authority: addr, mint_authority: auth === addr, separate_from_keeper: separate, ok: auth === addr };
    } catch {
      out.faucet = { mint: mint.toBase58(), ok: false, error: "Could not read the mint." };
    }
  } else out.faucet = { ok: false, error: "Not configured." };

  out.idl = await chainReady();

  // Indexer
  if (indexerUrl()) {
    out.indexer = { mode: "http", configured: true, ok: true, note: "IFONLY_INDEXER_URL is set, so /api/indexer proxies to it." };
  } else if (firestoreIndexerOn()) {
    try {
      const meta = await firestoreMeta(req);
      if (!meta) {
        out.indexer = { mode: "firestore", configured: true, reachable: true, ok: false, error: "Firestore answered, but the indexer has not written its health document yet." };
      } else {
        const age = now - meta.updatedAt;
        const lag = slot !== null && meta.lastSlot ? slot - meta.lastSlot : null;
        const fresh = age <= INDEXER_MAX_AGE_SEC && (lag === null ? true : lag <= INDEXER_MAX_SLOT_LAG);
        out.indexer = {
          mode: "firestore",
          configured: true,
          reachable: true,
          updated_at: meta.updatedAt,
          age_sec: age,
          last_slot: meta.lastSlot || null,
          slot_lag: lag,
          last_slot_age_sec: meta.lastSlotAt ? now - meta.lastSlotAt : null,
          processed: meta.processed,
          events: meta.events,
          activity_rows: meta.activity,
          fresh,
          ok: fresh,
          ...(fresh ? {} : { error: "The indexer is behind: history may be a few minutes old." }),
        };
      }
    } catch (e) {
      out.indexer = {
        mode: "firestore",
        configured: true,
        reachable: false,
        ok: false,
        error: e instanceof Error && e.message.length < 160 ? e.message : "Could not reach Firestore.",
      };
    }
  } else {
    out.indexer = { mode: "off", configured: false, ok: dataMode() !== "chain", error: "No indexer is configured: history pages show empty states." };
  }

  const ls = listing();
  out.listing = { flagship: ls.flagship, delisted: ls.delisted, source: listingSource().includes("devnet.json") ? "file" : listingSource() };

  const ok = [out.rpc, out.relayer, out.keeper, out.faucet, out.indexer].every((x) => (x as { ok: boolean }).ok);
  return json({ ok, ...out }, ok ? 200 : 503, { "cache-control": "no-store" });
}
