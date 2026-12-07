// The first 3 s of / as a frame sequence (system Chrome, no download).
// usage: node scripts/frames-v2.mjs http://localhost:3062 [--theme=dark] [--width=1440]
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, "..", "shots-v2", "frames");
mkdirSync(out, { recursive: true });
const base = process.argv[2] ?? "http://localhost:3062";
const flags = Object.fromEntries(process.argv.slice(3).map((a) => { const [k, v] = a.replace(/^--/, "").split("="); return [k, v ?? "1"]; }));
const theme = flags.theme ?? "dark";
const width = Number(flags.width ?? 1440);
const browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const ctx = await browser.newContext({ viewport: { width, height: width < 600 ? 844 : 900 }, colorScheme: theme, deviceScaleFactor: 1 });
await ctx.addInitScript((t) => localStorage.setItem("ifonly.theme", t), theme);
const page = await ctx.newPage();
// warm the server so the measured load is the page, not the first compile
await page.goto(base + "/", { waitUntil: "load", timeout: 90000 });
await page.waitForTimeout(1500);
const fs = await import("node:fs");
for (const f of fs.readdirSync(out)) if (f.startsWith(`home-${theme}-${width}-`)) fs.unlinkSync(join(out, f));
// The page runs its entrance `slowmo` times slower (?slowmo=N, components/hero/slowmo.ts) so that headless software
// rendering can capture it; each frame is stamped with page time since navigation start divided by slowmo.
const sm = Number(flags.slowmo ?? 12);
await page.goto(base + `/?slowmo=${sm}`, { waitUntil: "commit" });
let n = 0;
for (;;) {
  const ms = await page.evaluate((k) => Math.round(performance.now() / k), sm).catch(() => 0);
  if (ms > 3000) break;
  const buf = await page.screenshot({ type: "jpeg", quality: 80, timeout: 15000 }).catch(() => null);
  if (buf) fs.writeFileSync(join(out, `home-${theme}-${width}-${String(n++).padStart(2, "0")}-${String(ms).padStart(4, "0")}ms.jpg`), buf);
}
console.log(`${n} frames in ${out}`);
await browser.close();
