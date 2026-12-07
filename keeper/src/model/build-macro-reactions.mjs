// Builds keeper/src/model/data/macro-reactions.json: how SOL, BTC and ETH moved around past FOMC decisions
// and CPI releases, with the outcome of each and the source of every field. No keys, no dependencies.
//
//   node keeper/src/model/build-macro-reactions.mjs            (run from iff/, needs api.binance.com or data-api.binance.vision)
//
// Sources:
//   FOMC statement dates   federalreserve.gov/monetarypolicy/fomccalendars.htm and fomchistorical{2018,2019,2020}.htm
//   FOMC decisions         federalreserve.gov/monetarypolicy/openmarket.htm (target range changes)
//   CPI release dates      bls.gov/bls/news-release/cpi.htm (archive list, cpi_MMDDYYYY.htm)
//   CPI first print        each archived release's first sentence (CPI-U, seasonally adjusted, month over month)
//   Asset moves            Binance spot klines (SOLUSDT, BTCUSDT, ETHUSDT), 5m and 1h bars
//   Rates surprise proxy   FRED DGS2 (2-year Treasury constant maturity, daily), keyless CSV
//                          https://fred.stlouisfed.org/graph/fredgraph.csv?id=DGS2
//
//   node keeper/src/model/build-macro-reactions.mjs --augment   only re-reads FRED and re-applies the row fixes
//                                                                (no BLS, Fed or Binance requests)
import * as fs from "fs";
import * as path from "path";
import { fileURLToPath } from "url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, "data", "macro-reactions.json");
const CACHE = process.env.MACRO_CACHE ?? path.join(process.env.TEMP ?? "/tmp", "iff-macro-cache");
fs.mkdirSync(CACHE, { recursive: true });
const FROM_YEAR = 2018;
const H = {
  "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "accept-language": "en-US,en;q=0.9",
  "sec-fetch-mode": "navigate",
  "sec-fetch-site": "none",
  "sec-fetch-dest": "document",
  "upgrade-insecure-requests": "1",
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(url, { json = false, cache = true } = {}) {
  const f = path.join(CACHE, url.replace(/[^A-Za-z0-9]+/g, "_").slice(-180));
  if (cache && fs.existsSync(f)) return json ? JSON.parse(fs.readFileSync(f, "utf8")) : fs.readFileSync(f, "utf8");
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(url, { headers: json ? { "user-agent": "if-only-model/1.0" } : H, signal: AbortSignal.timeout(60_000) });
      if (!r.ok) throw new Error(`${r.status} ${url}`);
      const t = await r.text();
      if (cache) fs.writeFileSync(f, t);
      return json ? JSON.parse(t) : t;
    } catch (e) {
      if (i >= 3) throw e;
      await sleep(1500 * (i + 1));
    }
  }
}
const text = (html) => html.replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ");

// ------------------------------------------------------------------ US Eastern time

/** Second Sunday of March 07:00 UTC to first Sunday of November 06:00 UTC is EDT (UTC−4). */
function etOffsetHours(y, m, d) {
  const nthSunday = (month, n) => {
    const first = new Date(Date.UTC(y, month, 1)).getUTCDay();
    return 1 + ((7 - first) % 7) + 7 * (n - 1);
  };
  const start = Date.UTC(y, 2, nthSunday(2, 2));
  const end = Date.UTC(y, 10, nthSunday(10, 1));
  const t = Date.UTC(y, m - 1, d);
  return t >= start && t < end ? 4 : 5;
}
/** Unix seconds of hh:mm Eastern on y-m-d. */
const etToUnix = (y, m, d, hh, mm) => Date.UTC(y, m - 1, d, hh + etOffsetHours(y, m, d), mm) / 1000;
const iso = (t) => new Date(t * 1000).toISOString().replace(".000", "");

// ------------------------------------------------------------------ FOMC

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

async function fomcDecisions() {
  const om = text(await get("https://www.federalreserve.gov/monetarypolicy/openmarket.htm"));
  // year blocks: "2025 Date Increase Decrease Level (%) December 11 0 25 3.50-3.75 October 30 0 25 ..."
  const changes = [];
  const re = /(\d{4}) Date Increase Decrease Level \(%\)(.*?)Back to year navigation/g;
  let b;
  while ((b = re.exec(om))) {
    const y = Number(b[1]);
    const rows = [...b[2].matchAll(/([A-Z][a-z]+) (\d{1,2})\s*\*? (\d+) (\d+) ([\d.]+-[\d.]+)/g)];
    for (const r of rows) {
      const m = MONTHS.indexOf(r[1].toLowerCase()) + 1;
      if (m < 1) continue;
      changes.push({ t: Date.UTC(y, m - 1, Number(r[2])) / 1000, bps: Number(r[3]) - Number(r[4]), level: r[5] });
    }
  }
  return changes;
}

async function fomcStatements() {
  const pages = [
    "https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm",
    ...[2018, 2019, 2020].map((y) => `https://www.federalreserve.gov/monetarypolicy/fomchistorical${y}.htm`),
  ];
  const dates = new Set();
  for (const p of pages) for (const m of (await get(p)).matchAll(/monetary(\d{8})a\.htm/g)) dates.add(m[1]);
  // Statements that were not scheduled rate meetings: reserve management (2019-10-11), unscheduled 2020 crisis moves and
  // facility notices (03-03, 03-15, 03-23, 03-31, 08-27 framework), 2025-08-22 (longer-run goals statement).
  const NOT_SCHEDULED = new Set(["20191011", "20200303", "20200315", "20200323", "20200331", "20200827", "20250822"]);
  return [...dates].filter((d) => Number(d.slice(0, 4)) >= FROM_YEAR && !NOT_SCHEDULED.has(d)).sort();
}

// ------------------------------------------------------------------ CPI

async function cpiReleases() {
  const list = await get("https://www.bls.gov/bls/news-release/cpi.htm");
  const out = [];
  for (const m of list.matchAll(/href="\/news\.release\/archives\/cpi_(\d{2})(\d{2})(\d{4})\.htm">([A-Za-z]+) (\d{4}) Consumer Price Index/g)) {
    const [, mm, dd, yyyy, refMonth, refYear] = m;
    if (Number(yyyy) < FROM_YEAR) continue;
    out.push({ y: Number(yyyy), m: Number(mm), d: Number(dd), ref: `${refMonth} ${refYear}`, url: `https://www.bls.gov/news.release/archives/cpi_${mm}${dd}${yyyy}.htm` });
  }
  out.sort((a, b) => Date.UTC(a.y, a.m - 1, a.d) - Date.UTC(b.y, b.m - 1, b.d));
  for (const r of out) {
    const s = text(await get(r.url));
    // "The Consumer Price Index for All Urban Consumers (CPI-U) increased 0.3 percent on a seasonally adjusted basis in ..."
    const m = s.match(/\(CPI-U\) (increased|rose|declined|decreased|fell|was unchanged)( ([\d.]+) percent)?/);
    if (!m) {
      r.mom = null;
      continue;
    }
    const v = m[1] === "was unchanged" ? 0 : Number(m[3]);
    r.mom = /declined|decreased|fell/.test(m[1]) ? -v : v;
    await sleep(400);
  }
  return out;
}

// ------------------------------------------------------------------ Binance

const SYM = { SOL: "SOLUSDT", BTC: "BTCUSDT", ETH: "ETHUSDT" };
const HOSTS = ["https://api.binance.com", "https://data-api.binance.vision", "https://api.binance.us"];
async function klines(sym, interval, startS, limit) {
  let last;
  for (const h of HOSTS) {
    try {
      return await get(`${h}/api/v3/klines?symbol=${sym}&interval=${interval}&startTime=${startS * 1000}&limit=${limit}`, { json: true });
    } catch (e) {
      last = e;
    }
  }
  throw last;
}

/** Moves from the price at t0 (open of the bar starting at t0) to 30 min, 2 h and 24 h later. */
async function movesAt(t0) {
  const out = {};
  for (const [a, s] of Object.entries(SYM)) {
    const k5 = await klines(s, "5m", t0, 25);
    await sleep(120);
    if (!k5.length || Math.abs(k5[0][0] / 1000 - t0) > 300) {
      out[a] = null;
      continue;
    }
    const pre = Number(k5[0][1]);
    const at = (min) => {
      const bar = k5.find((k) => k[0] / 1000 === t0 + min * 60 - 300);
      return bar ? Number(bar[4]) : null;
    };
    const k1h = await klines(s, "1h", Math.floor(t0 / 3600) * 3600, 26);
    await sleep(120);
    const h24 = k1h.find((k) => k[0] / 1000 === Math.floor(t0 / 3600) * 3600 + 23 * 3600);
    const p30 = at(30);
    const p2h = at(120);
    const r = (p) => (p ? Math.round((p / pre - 1) * 1e6) / 1e6 : null);
    out[a] = { pre, r30m: r(p30), r2h: r(p2h), r24h: h24 ? r(Number(h24[4])) : null };
  }
  return out;
}

// ------------------------------------------------------------------ rates (FRED) and row fixes

const DGS2_URL = "https://fred.stlouisfed.org/graph/fredgraph.csv?id=DGS2";

/** Daily 2-year Treasury yield (percent) by ISO date; FRED marks holidays with "." or an empty value. */
async function dgs2() {
  const csv = await get(DGS2_URL, { cache: false });
  const out = new Map();
  for (const line of csv.split(/\r?\n/).slice(1)) {
    const [d, v] = line.split(",");
    if (d && v && v !== "." && Number.isFinite(Number(v))) out.set(d, Number(v));
  }
  if (out.size < 1000) throw new Error(`FRED DGS2 returned ${out.size} rows`);
  return out;
}

/** The 2-year yield's change on the announcement day (close vs the previous trading day's close), in bp. */
function ratesOn(series, day) {
  if (!series.has(day)) return null;
  const days = [...series.keys()].filter((d) => d < day).sort();
  const prev = days[days.length - 1];
  if (!prev) return null;
  const close = series.get(day), prevClose = series.get(prev);
  return { series: "DGS2", close, prevDate: prev, prevClose, changeBp: Math.round((close - prevClose) * 1e4) / 100 };
}

/**
 * Releases whose first sentence is not a one-month change. The December 18 2025 release covers September to
 * November 2025: BLS collected no October 2025 data (federal shutdown), so its 0.2% is a two-month change.
 */
const NOT_ONE_MONTH = {
  "2025-12-18": "two-month change (September to November 2025): BLS collected no October 2025 data, as the release states",
};

function applyFixes(doc, series) {
  for (const r of doc.fomc) r.rates = ratesOn(series, r.date);
  let prevBad = false;
  for (const r of doc.cpi) {
    r.rates = ratesOn(series, r.release);
    const why = NOT_ONE_MONTH[r.release];
    if (why) {
      if (r.momFirstPrint !== null && r.momFirstPrint !== undefined) r.printAsPublished = r.momFirstPrint;
      r.momFirstPrint = null;
      r.atOrAbove03 = null;
      r.vsPrior = null;
      r.excluded = why;
      prevBad = true;
      continue;
    }
    if (prevBad) {
      // the previous release was not a one-month print, so there is no like-for-like prior
      r.priorMomFirstPrint = null;
      r.vsPrior = null;
      r.note = "previous release was a two-month change, so no prior one-month print";
    }
    prevBad = false;
  }
  doc.sources.rates = DGS2_URL;
  doc.method.rates = "2-year Treasury yield (FRED DGS2, daily close) change on the announcement day vs the previous trading day, in bp: the rates market's surprise proxy";
  doc.method.fixes = NOT_ONE_MONTH;
  doc.ratesFetchedAt = new Date().toISOString();
  return doc;
}

// ------------------------------------------------------------------ main

async function main() {
  const now = Date.now() / 1000;
  const changes = await fomcDecisions();
  const stmts = await fomcStatements();
  const fomc = [];
  for (const d of stmts) {
    const y = Number(d.slice(0, 4)), m = Number(d.slice(4, 6)), dd = Number(d.slice(6, 8));
    const day = Date.UTC(y, m - 1, dd) / 1000;
    const t0 = etToUnix(y, m, dd, 14, 0);
    if (t0 > now - 86400 * 1.1) continue;
    const ch = changes.find((c) => c.t > day - 86400 && c.t <= day + 2 * 86400);
    const decision = !ch ? "hold" : ch.bps > 0 ? "hike" : "cut";
    fomc.push({
      date: `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`,
      announceUtc: iso(t0),
      decision,
      bps: ch ? ch.bps : 0,
      targetAfter: ch ? ch.level : null,
      statement: `https://www.federalreserve.gov/newsevents/pressreleases/monetary${d}a.htm`,
      moves: await movesAt(t0),
    });
    process.stdout.write(`fomc ${d} ${decision}\n`);
  }
  const rel = await cpiReleases();
  const cpi = [];
  let prev = null;
  for (const r of rel) {
    const t0 = etToUnix(r.y, r.m, r.d, 8, 30);
    const prior = prev;
    prev = r.mom;
    if (t0 > now - 86400 * 1.1 || r.mom === null) continue;
    cpi.push({
      release: `${r.y}-${String(r.m).padStart(2, "0")}-${String(r.d).padStart(2, "0")}`,
      announceUtc: iso(t0),
      refMonth: r.ref,
      momFirstPrint: r.mom,
      priorMomFirstPrint: prior,
      atOrAbove03: r.mom >= 0.3,
      vsPrior: prior === null ? null : r.mom > prior ? "hotter" : r.mom < prior ? "cooler" : "same",
      release_url: r.url,
      moves: await movesAt(t0),
    });
    process.stdout.write(`cpi ${r.ref} ${r.mom}\n`);
  }
  const doc = {
    generatedAt: new Date().toISOString(),
    method: {
      window: "price at the announcement (open of the 5-minute bar starting then) to the close 30 minutes, 2 hours and 24 hours later",
      fomcTime: "14:00 US Eastern on the statement date (18:00 or 19:00 UTC)",
      cpiTime: "08:30 US Eastern on the release date (12:30 or 13:30 UTC)",
      fomcOutcome: "hike / hold / cut from the target range changes on the Fed's open market operations page (change dated within 2 days of the statement)",
      cpiOutcome: "first-published CPI-U seasonally adjusted month-over-month change, as worded in the first sentence of the BLS release",
      excluded: "Unscheduled FOMC actions and non-rate statements (2019-10-11, 2020-03-03, 2020-03-15, 2020-03-23, 2020-03-31, 2020-08-27, 2025-08-22). SOL rows start Aug 2020 (Binance listing).",
      caveat: "Outcomes are the actual decision or print, not the surprise against expectations; most FOMC decisions were priced in beforehand.",
    },
    sources: {
      fomcCalendar: "https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm",
      fomcHistorical: [2018, 2019, 2020].map((y) => `https://www.federalreserve.gov/monetarypolicy/fomchistorical${y}.htm`),
      fomcRateChanges: "https://www.federalreserve.gov/monetarypolicy/openmarket.htm",
      cpiReleases: "https://www.bls.gov/bls/news-release/cpi.htm",
      prices: "https://api.binance.com/api/v3/klines (SOLUSDT, BTCUSDT, ETHUSDT; 5m and 1h)",
    },
    fomc,
    cpi,
  };
  applyFixes(doc, await dgs2());
  fs.writeFileSync(OUT, JSON.stringify(doc, null, 1) + "\n");
  console.log(`wrote ${OUT}: ${fomc.length} FOMC, ${cpi.length} CPI`);
}

async function augment() {
  const doc = applyFixes(JSON.parse(fs.readFileSync(OUT, "utf8")), await dgs2());
  fs.writeFileSync(OUT, JSON.stringify(doc, null, 1) + "\n");
  const miss = [...doc.fomc, ...doc.cpi].filter((r) => !r.rates).length;
  console.log(`augmented ${OUT}: rates on ${doc.fomc.length + doc.cpi.length - miss} rows, ${miss} without a FRED close`);
}

(process.argv.includes("--augment") ? augment() : main()).catch((e) => {
  console.error(e);
  process.exit(1);
});
