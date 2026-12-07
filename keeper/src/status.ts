// Prints a compact status: oracle sample ages, events, vault, SOL balances of keeper/bots/relayer.
import * as fs from "fs";
import * as path from "path";
import { conn, sdk, nowS, big, keyPath, loadKey } from "./common";
import { decodeText, oracleHistory } from "../../sdk/src/client";
import { poolPrice } from "../../sdk/src/pmamm";

async function main() {
  const t = nowS();
  const or = await sdk.allOracles();
  for (const o of or.sort((a, b) => a.account.assetId - b.account.assetId)) {
    const h = oracleHistory(o.account);
    const last = h[h.length - 1];
    console.log(`oracle ${decodeText(o.account.symbol)} $${Number(big(o.account.price)) / 1e6} samples=${h.length} last=${last ? t - last.ts : "-"}s ago`);
  }
  const evs = (await sdk.allEvents()).sort((a, b) => Number(big(a.account.id) - big(b.account.id)));
  for (const e of evs) {
    const a = e.account;
    const p = a.kind === 2 ? 1 : poolPrice(a as any);
    const prem = Array.from({ length: a.nMarkets }, (_, m) => {
      const ss = Number(big(a.markets[m].skewScale));
      const y = (Number(big(a.markets[m].worlds[0].skew)) / ss) * 100;
      const n = (Number(big(a.markets[m].worlds[1].skew)) / ss) * 100;
      const pp = y !== n && y * n < 0 ? (-n / (y - n)).toFixed(2) : "-";
      return `${["SOL", "BTC", "ETH"][a.markets[m].assetId]} ${y.toFixed(2)}/${n.toFixed(2)}% pp=${pp}`;
    }).join(" | ");
    console.log(
      `event ${a.id} st=${a.status}${a.status ? ` out=${a.outcome ? "NO" : "YES"}` : ""} p=${p.toFixed(3)} resolve=${new Date(Number(big(a.resolveTs)) * 1000).toISOString().slice(5, 16)} accts=${a.nAccounts}/${a.nOpen} trades=${a.trades} ${decodeText(a.question).slice(0, 50)}
    ${prem}`,
    );
  }
  const v = await sdk.vault();
  console.log(`vault free=${Number(big(v.freeUsdc)) / 1e6} allocated=${Number(big(v.allocated)) / 1e6}`);
  const keys: [string, string][] = [["keeper", keyPath("KEEPER_KEYPAIR", "keys/keeper.json")], ["relayer", keyPath("RELAYER_KEYPAIR", "keys/relayer.json")]];
  const botDir = keyPath("BOTS_DIR", "keys/bots");
  if (fs.existsSync(botDir)) for (const f of fs.readdirSync(botDir).filter((f) => f.endsWith(".json")).sort()) keys.push([f.replace(".json", ""), path.join(botDir, f)]);
  let tot = 0;
  for (const [n, p] of keys) {
    if (!fs.existsSync(p)) continue;
    const pk = loadKey(p).publicKey;
    const b = (await conn.getBalance(pk)) / 1e9;
    tot += b;
    console.log(`sol ${n} ${pk.toBase58().slice(0, 8)} ${b.toFixed(4)}`);
  }
  console.log(`sol total ${tot.toFixed(4)}`);
}
main().then(() => process.exit(0));
