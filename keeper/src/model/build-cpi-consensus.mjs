// Adds a market consensus to every CPI row of keeper/src/model/data/macro-reactions.json: the expected first print
// implied by Kalshi's CPI "Above X%" ladder (series KXCPI, 2021 onward) just before the release. Keyless, public
// market data. Run after build-macro-reactions.mjs (which rewrites the file without this field):
//
//   node keeper/src/model/build-cpi-consensus.mjs              (run from iff/)
//   node keeper/src/model/build-cpi-consensus.mjs --cache F    (reuse a ladder file F written by an earlier run)
//
// Per release: every "Above X%" market of the event, the last hourly candlestick that ends at or before the close of
// trading (5 minutes before the 08:30 ET release), priced at the yes bid/ask mid (last trade when one side is empty).
// Settled markets older than Kalshi's live window come from /historical/markets and its candlesticks.
// P(print > X) is made monotone in X; the print distribution puts 1 − P(> X_min) at X_min, P(> X_i) − P(> X_i+1) at
// X_i + 0.1 (one-decimal prints) and P(> X_max) at X_max + 0.1. The consensus is its mean; tailMass is the probability
// lumped at the two edges (macroModel.ts uses a row only when it is at most 0.2, so the ladder covers the distribution).
import * as fs from "fs";
import * as path from "path";
import { fileURLToPath } from "url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, "data", "macro-reactions.json");
const B = "https://api.elections.kalshi.com/trade-api/v2";
const MON = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const sleep = (ms) => new Promise((x) => setTimeout(x, ms));

async function get(u) {
  for (let i = 0; i < 8; i++) {
    try {
      const r = await fetch(u, { signal: AbortSignal.timeout(20000) });
      if (r.status === 429) {
        await sleep(2000 * (i + 1));
        continue;
      }
      return await r.json();
    } catch {
      await sleep(2000 * (i + 1));
    }
  }
  throw new Error("failed " + u);
}

async function ladders() {
  const out = [];
  const evs = (await get(`${B}/events?series_ticker=KXCPI&limit=200&status=settled`)).events;
  for (const e of evs) {
    let hist = false;
    let ms = (await get(`${B}/markets?event_ticker=${e.event_ticker}&limit=100`)).markets || [];
    if (!ms.length) {
      hist = true;
      ms = (await get(`${B}/historical/markets?event_ticker=${e.event_ticker}&limit=100`)).markets || [];
    }
    if (!ms.length) continue;
    const close = Math.floor(Date.parse(ms[0].close_time) / 1000);
    const lad = [];
    for (const m of ms) {
      const k = m.floor_strike ?? Number((m.ticker.match(/-T(-?[\d.]+)$/) || [])[1]);
      if ((m.strike_type && m.strike_type !== "greater") || !Number.isFinite(k) || !/above|more than/i.test((m.yes_sub_title || "") + (m.title || ""))) continue;
      const base = hist ? `${B}/historical/markets/${m.ticker}/candlesticks` : `${B}/series/KXCPI/markets/${m.ticker}/candlesticks`;
      const c = (await get(`${base}?start_ts=${close - 12 * 3600}&end_ts=${close}&period_interval=60`))?.candlesticks || [];
      const last = c.filter((x) => x.end_period_ts <= close).at(-1);
      if (!last) continue;
      const bid = Number(last.yes_bid?.close_dollars ?? last.yes_bid?.close), ask = Number(last.yes_ask?.close_dollars ?? last.yes_ask?.close);
      const lp = Number(last.price?.close_dollars ?? last.price?.close ?? last.price?.previous_dollars ?? last.price?.previous);
      const p = Number.isFinite(bid) && Number.isFinite(ask) && ask > 0 ? (bid + ask) / 2 : lp;
      lad.push({ k, p, bid, ask, actual: m.expiration_value });
      await sleep(120);
    }
    lad.sort((a, b) => a.k - b.k);
    out.push({ ev: e.event_ticker, close, lad });
    console.error(e.event_ticker, lad.length);
  }
  return out;
}

function expected(lad) {
  const s = lad.filter((x) => Number.isFinite(x.p)).map((x) => ({ ...x }));
  if (s.length < 3) return null;
  for (let i = 1; i < s.length; i++) s[i].p = Math.min(s[i].p, s[i - 1].p);
  // probability lumped at the two edges: a ladder that does not cover the distribution gives a biased mean
  tailMass = Math.round((1 - s[0].p + s[s.length - 1].p) * 1e4) / 1e4;
  let e = s[0].k * (1 - s[0].p);
  for (let i = 0; i < s.length - 1; i++) e += (s[i].k + 0.1) * (s[i].p - s[i + 1].p);
  e += (s[s.length - 1].k + 0.1) * s[s.length - 1].p;
  return Math.round(e * 1e4) / 1e4;
}

let tailMass = 0;
const i = process.argv.indexOf("--cache");
const lads = i > 0 ? JSON.parse(fs.readFileSync(process.argv[i + 1], "utf8")) : await ladders();
const doc = JSON.parse(fs.readFileSync(OUT, "utf8"));
const byMonth = new Map();
for (const l of lads) {
  const m = l.ev.match(/-(\d{2})([A-Z]{3})$/);
  if (!m || !l.lad?.length) continue;
  byMonth.set(`${MONTHS[MON.indexOf(m[2])]} 20${m[1]}`, l);
}
let n = 0;
for (const r of doc.cpi) {
  const l = byMonth.get(r.refMonth);
  const e = l ? expected(l.lad) : null;
  if (e === null) {
    r.consensus = null;
    continue;
  }
  const actual = l.lad.map((x) => Number(x.actual)).find(Number.isFinite);
  r.consensus = {
    expectedPrint: e,
    source: "Kalshi KXCPI 'Above X%' ladder, yes bid/ask mid of the last hourly bar before trading stopped",
    event: l.ev,
    at: new Date(l.close * 1000).toISOString(),
    strikes: l.lad.length,
    tailMass,
    actualKalshi: Number.isFinite(actual) ? actual : null,
  };
  n++;
}
doc.consensusFetchedAt = new Date().toISOString();
doc.sources.cpiConsensus = "https://api.elections.kalshi.com/trade-api/v2 (events?series_ticker=KXCPI, markets / historical/markets, candlesticks)";
doc.method.cpiConsensus = "expected first print from Kalshi's CPI 'Above X%' ladder just before the release (build-cpi-consensus.mjs)";
fs.writeFileSync(OUT, JSON.stringify(doc, null, 1) + "\n");
console.error(`consensus on ${n} of ${doc.cpi.length} CPI rows`);
