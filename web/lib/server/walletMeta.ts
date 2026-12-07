/**
 * Where a wallet's practice USDC came from, as a keyed hash of the network (never the IP): iff_wallet_meta/{wallet}.
 * Written by the faucet and by Blinks that mint, so the indexer can tell the team's own test wallets from people
 * (iff_config/teamIpHashes). Server only.
 */
import { createHmac } from "crypto";
import { FIRESTORE_DOCS, firestoreIndexerOn, firestoreToken } from "@/lib/data/indexerFirestore";

/** HMAC-SHA256 of the client IP keyed with the faucet key's secret: comparable to iff_config/teamIpHashes, not reversible. */
export const ipHash = (ip: string, key: Uint8Array) => createHmac("sha256", Buffer.from(key)).update(ip).digest("hex").slice(0, 32);

/** Adds the IP hash to iff_wallet_meta/{wallet} (array union). Best effort: never fails the caller. */
export async function recordWallet(wallet: string, hash: string, source: "faucet" | "blink", req: Request) {
  if (!firestoreIndexerOn()) return;
  const name = `${FIRESTORE_DOCS.root}/iff_wallet_meta/${wallet}`;
  const now = String(Math.floor(Date.now() / 1000));
  await fetch(`${FIRESTORE_DOCS.api}/${FIRESTORE_DOCS.root}:commit`, {
    method: "POST",
    headers: { authorization: `Bearer ${await firestoreToken(req)}`, "content-type": "application/json", "x-goog-user-project": FIRESTORE_DOCS.project },
    body: JSON.stringify({
      writes: [
        {
          update: { name, fields: { wallet: { stringValue: wallet }, source: { stringValue: source }, lastAt: { integerValue: now } } },
          updateMask: { fieldPaths: ["wallet", "source", "lastAt"] },
          updateTransforms: [
            { fieldPath: "ipHashes", appendMissingElements: { values: [{ stringValue: hash }] } },
            { fieldPath: "firstAt", minimum: { integerValue: now } },
            { fieldPath: "claims", increment: { integerValue: "1" } },
          ],
        },
      ],
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(4000),
  }).catch(() => null);
}

