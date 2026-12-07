// Team test wallets: seeds iff_config/teamIpHashes and backfills iff_wallet_meta from the faucet's rate-limit records.
// Run locally from iff/ (gcloud logged in):   node scripts/team-wallets.mjs [--dry]
//
// Hash: HMAC-SHA256(key = the faucet key's 64-byte secret, keys/faucet.json, message = client IP), hex, first 32
// characters: the same as web/app/api/faucet/route.ts. Raw IPs are never written or printed.
// Seeds: this machine's current egress IP (api.ipify.org) and the local-dev addresses (::1, 127.0.0.1, ::ffff:127.0.0.1).
// Backfill: iff_ratelimits holds faucet-w:{wallet}_{window} and faucet-ip:{ip}_{window} counters. A wallet doc's
// createTime is its claim; it is matched to the IP counter of the same hour whose create or update time is within 3 s
// (an IP with one claim that hour matches exactly; a busy IP's first and last claims match, the rest fall back to the
// only IP active in that hour if there is just one). Unmatched wallets are reported and left untagged.
import { createHmac } from "crypto";
import { execSync } from "child_process";
import * as fs from "fs";

const DRY = process.argv.includes("--dry");
const P = "project-5523359e-5941-4df4-998";
const ROOT = `projects/${P}/databases/(default)/documents`;
const API = "https://firestore.googleapis.com/v1";
const tok = process.env.GCP_ACCESS_TOKEN || execSync("gcloud auth print-access-token", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
const H = { authorization: `Bearer ${tok}`, "x-goog-user-project": P, "content-type": "application/json" };
const key = Buffer.from(Uint8Array.from(JSON.parse(fs.readFileSync("keys/faucet.json", "utf8"))));
const hash = (ip) => createHmac("sha256", key).update(ip).digest("hex").slice(0, 32);

async function list(col) {
  const out = [];
  let pt = "";
  do {
    const r = await (await fetch(`${API}/${ROOT}/${col}?pageSize=300&pageToken=${pt}`, { headers: H })).json();
    for (const d of r.documents ?? []) out.push({ id: d.name.split("/").pop(), c: Date.parse(d.createTime) / 1000, u: Date.parse(d.updateTime) / 1000, f: d.fields ?? {} });
    pt = r.nextPageToken ?? "";
  } while (pt);
  return out;
}
async function commit(writes) {
  if (DRY || !writes.length) return;
  for (let i = 0; i < writes.length; i += 400) {
    const r = await fetch(`${API}/${ROOT}:commit`, { method: "POST", headers: H, body: JSON.stringify({ writes: writes.slice(i, i + 400) }) });
    if (!r.ok) throw new Error(`commit ${r.status} ${(await r.text()).slice(0, 200)}`);
  }
}

const egress = (await (await fetch("https://api.ipify.org")).text()).trim();
const seeds = [
  { ip: egress, label: "team machine egress (judge agents, live-flow runs, the team's browser)" },
  { ip: "::1", label: "local dev" },
  { ip: "127.0.0.1", label: "local dev" },
  { ip: "::ffff:127.0.0.1", label: "local dev" },
  { ip: "local", label: "no forwarded-for header (local dev)" },
];
const prev = await (await fetch(`${API}/${ROOT}/iff_config/teamIpHashes`, { headers: H })).json();
const prevHashes = (prev.fields?.hashes?.arrayValue?.values ?? []).map((v) => v.stringValue);
const prevLabels = JSON.parse(prev.fields?.json?.stringValue ?? "{}").labels ?? {};
const labels = { ...prevLabels };
for (const s of seeds) labels[hash(s.ip)] = { label: s.label, addedAt: prevLabels[hash(s.ip)]?.addedAt ?? Math.floor(Date.now() / 1000) };
const hashes = [...new Set([...prevHashes, ...seeds.map((s) => hash(s.ip))])];
const teamSet = new Set(hashes);
const cfg = { hashes, labels, method: "HMAC-SHA256 of the client IP keyed with the faucet key's secret, first 32 hex characters (web/app/api/faucet/route.ts). Raw IPs are never stored.", updatedAt: Math.floor(Date.now() / 1000) };

// ---- backfill from the rate-limit counters
const rl = await list("iff_ratelimits");
const ipDocs = rl
  .filter((d) => d.id.startsWith("faucet-ip:"))
  .map((d) => {
    const k = d.f.key?.stringValue ?? "";
    const ip = k.slice("faucet-ip:".length);
    const win = Number(d.id.split("_").pop());
    return { ip, h: hash(ip), win, c: d.c, u: d.u, n: Number(d.f.n?.integerValue ?? 0) };
  });
const wDocs = rl
  .filter((d) => d.id.startsWith("faucet-w:"))
  .map((d) => ({ wallet: (d.f.key?.stringValue ?? "").slice("faucet-w:".length), c: d.c }));
const byWallet = new Map();
let unmatched = 0;
for (const w of wDocs) {
  const hour = Math.floor(w.c / 3600) * 3600;
  const same = ipDocs.filter((x) => x.win === hour);
  let hit = same.find((x) => Math.abs(x.c - w.c) < 3 || Math.abs(x.u - w.c) < 3);
  if (!hit && same.length === 1) hit = same[0];
  if (!hit && same.length > 1) {
    // a claim inside a busy IP's first..last span, when no other IP was active then
    const inside = same.filter((x) => x.c - 3 <= w.c && w.c <= x.u + 3);
    if (inside.length === 1) hit = inside[0];
  }
  if (!hit) {
    unmatched++;
    continue;
  }
  const m = byWallet.get(w.wallet) ?? { hashes: new Set(), first: w.c, last: w.c, claims: 0 };
  m.hashes.add(hit.h);
  m.first = Math.min(m.first, w.c);
  m.last = Math.max(m.last, w.c);
  m.claims++;
  byWallet.set(w.wallet, m);
}
const writes = [
  {
    update: {
      name: `${ROOT}/iff_config/teamIpHashes`,
      fields: { hashes: { arrayValue: { values: hashes.map((h) => ({ stringValue: h })) } }, json: { stringValue: JSON.stringify(cfg) }, updatedAt: { integerValue: String(cfg.updatedAt) } },
    },
  },
  ...[...byWallet].map(([wallet, m]) => ({
    update: {
      name: `${ROOT}/iff_wallet_meta/${wallet}`,
      fields: { wallet: { stringValue: wallet }, source: { stringValue: "backfill-ratelimits" }, lastAt: { integerValue: String(Math.floor(m.last)) } },
    },
    updateMask: { fieldPaths: ["wallet", "source", "lastAt"] },
    updateTransforms: [
      { fieldPath: "ipHashes", appendMissingElements: { values: [...m.hashes].map((h) => ({ stringValue: h })) } },
      { fieldPath: "firstAt", minimum: { integerValue: String(Math.floor(m.first)) } },
    ],
  })),
];
await commit(writes);
const team = [...byWallet].filter(([, m]) => [...m.hashes].some((h) => teamSet.has(h))).length;
const earliest = Math.min(...rl.map((d) => d.c));
console.log(
  JSON.stringify({
    dry: DRY,
    teamHashes: hashes.length,
    faucetWalletDocs: wDocs.length,
    walletsMatched: byWallet.size,
    claimsUnmatched: unmatched,
    walletsTeam: team,
    walletsOther: byWallet.size - team,
    recordsSince: new Date(earliest * 1000).toISOString(),
  }),
);
