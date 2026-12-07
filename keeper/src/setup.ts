// One-time setup, run locally with the admin key: creates bot and relayer keypairs (if missing), tries the
// devnet airdrop, then tops each up from the admin to a target, keeping ADMIN_FLOOR SOL on the admin.
// Writes keeper/bots.json (public keys and persona names only).
//
//   IFONLY_ENV=keeper/.env node -r ts-node/register keeper/src/setup.ts
import * as fs from "fs";
import * as path from "path";
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram } from "@solana/web3.js";
import { conn, send, log, keyPath, loadKey, sleep, errMsg } from "./common";
import { PERSONAS } from "./personas";

const N = Number(process.env.N_BOTS ?? 8);
const BOTS_DIR = keyPath("BOTS_DIR", "keys/bots");
const admin = loadKey(keyPath("ADMIN_KEYPAIR", "~/.config/solana/id.json"));
const keeper = loadKey(keyPath("KEEPER_KEYPAIR", "keys/keeper.json"));
const ADMIN_FLOOR = Number(process.env.ADMIN_FLOOR ?? 2.2) * LAMPORTS_PER_SOL;

function ensureKey(p: string): Keypair {
  if (!fs.existsSync(p)) {
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, JSON.stringify([...Keypair.generate().secretKey]), { mode: 0o600 });
  }
  return loadKey(p);
}

async function airdrop(pk: PublicKey, sol: number): Promise<boolean> {
  for (const url of ["https://api.devnet.solana.com", conn.rpcEndpoint]) {
    try {
      const c = new Connection(url, "confirmed");
      const sig = await c.requestAirdrop(pk, sol * LAMPORTS_PER_SOL);
      for (let i = 0; i < 20; i++) {
        await sleep(1500);
        const st = (await c.getSignatureStatuses([sig])).value[0];
        if (st?.confirmationStatus) return !st.err;
      }
    } catch (e) {
      log(`airdrop ${pk.toBase58().slice(0, 6)} via ${new URL(url).host}: ${errMsg(e).slice(0, 80)}`);
    }
  }
  return false;
}

async function main() {
  const relayer = ensureKey(keyPath("RELAYER_KEYPAIR", "keys/relayer.json"));
  const bots = Array.from({ length: N }, (_, i) => ensureKey(path.join(BOTS_DIR, `bot-${i}.json`)));
  fs.writeFileSync(
    path.join(__dirname, "..", "bots.json"),
    JSON.stringify(bots.map((b, i) => ({ address: b.publicKey.toBase58(), name: PERSONAS[i % PERSONAS.length].name, style: PERSONAS[i % PERSONAS.length].style, blurb: PERSONAS[i % PERSONAS.length].blurb, bot: true })), null, 2) + "\n",
  );
  const targets: [string, PublicKey, number][] = [
    ["keeper", keeper.publicKey, Number(process.env.KEEPER_SOL ?? 1.3)],
    ["relayer", relayer.publicKey, Number(process.env.RELAYER_SOL ?? 0.75)],
    ...bots.map((b, i) => [`bot-${i}`, b.publicKey, Number(process.env.BOT_SOL ?? 0.12)] as [string, PublicKey, number]),
  ];
  if (process.env.TRY_AIRDROP !== "0") {
    for (const [n, pk, want] of targets) {
      const bal = await conn.getBalance(pk);
      if (bal >= want * LAMPORTS_PER_SOL) continue;
      const ok = await airdrop(pk, 1);
      log(`airdrop ${n}: ${ok ? "ok" : "failed"}`);
      if (!ok) break; // the faucet is rate-limited per IP; stop trying after the first failure
    }
  }
  for (const [n, pk, want] of targets) {
    const bal = await conn.getBalance(pk);
    const need = Math.round(want * LAMPORTS_PER_SOL - bal);
    if (need <= 0.005 * LAMPORTS_PER_SOL) {
      log(`${n} ${pk.toBase58()} has ${bal / 1e9} SOL`);
      continue;
    }
    const ab = await conn.getBalance(admin.publicKey);
    if (ab - need < ADMIN_FLOOR) {
      log(`${n}: admin would drop below floor; skipped (needs ${need / 1e9})`);
      continue;
    }
    await send([SystemProgram.transfer({ fromPubkey: admin.publicKey, toPubkey: pk, lamports: need })], [admin]);
    log(`${n} ${pk.toBase58()} topped up +${need / 1e9} SOL`);
  }
  log(`admin left ${(await conn.getBalance(admin.publicKey)) / 1e9} SOL`);
}
main().then(() => process.exit(0));
