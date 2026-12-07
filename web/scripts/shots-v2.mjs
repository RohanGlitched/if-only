// v2 screenshots with the system Chrome (no browser download).
// usage: node scripts/shots-v2.mjs http://localhost:3062 "/,/trade/18" [--widths=1440,390] [--themes=dark,light] [--wait=2600] [--full] [--suffix=x]
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const flagsEarly = Object.fromEntries(process.argv.slice(4).map((a) => { const [k, v] = a.replace(/^--/, "").split("="); return [k, v ?? "1"]; }));
const out = join(here, "..", "shots-v2", flagsEarly.out ?? "");
mkdirSync(out, { recursive: true });
const base = process.argv[2] ?? "http://localhost:3062";
const routes = (process.argv[3] ?? "/").split(",");
const flags = Object.fromEntries(process.argv.slice(4).map((a) => { const [k, v] = a.replace(/^--/, "").split("="); return [k, v ?? "1"]; }));
const widths = (flags.widths ?? "1440,390").split(",").map(Number);
const themes = (flags.themes ?? "dark,light").split(",");
const wait = Number(flags.wait ?? 2600);
const full = !!flags.full;
const suffix = flags.suffix ? `-${flags.suffix}` : "";
const browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
try {
  for (const theme of themes) {
    for (const w of widths) {
      const ctx = await browser.newContext({ viewport: { width: w, height: w < 600 ? 844 : 900 }, deviceScaleFactor: w < 600 ? 2 : 1, isMobile: w < 600, hasTouch: w < 600, colorScheme: theme });
      await ctx.addInitScript((t) => localStorage.setItem("ifonly.theme", t), theme);
      const page = await ctx.newPage();
      const errors = [];
      page.on("pageerror", (e) => errors.push(String(e)));
      page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && errors.push(m.text().slice(0, 300)));
      for (const r of routes) {
        await page.goto(base + r, { waitUntil: "domcontentloaded", timeout: 90000 }).catch((e) => errors.push(String(e)));
        await page.waitForTimeout(wait);
        if (full) {
          // canvases draw only while on screen: walk the page once so every chart has painted
          const hgt = await page.evaluate(() => document.documentElement.scrollHeight);
          for (let y = 0; y < hgt; y += 700) { await page.evaluate((yy) => window.scrollTo(0, yy), y); await page.waitForTimeout(120); }
          await page.evaluate(() => window.scrollTo(0, 0));
          await page.waitForTimeout(400);
        }
        if (flags.hover) { await page.mouse.move(Number(flags.hover.split("x")[0]), Number(flags.hover.split("x")[1])); await page.waitForTimeout(900); }
        const name = (r === "/" ? "home" : r.replace(/^\//, "").replace(/[/?=&#]/g, "_")) + `-${w}-${theme}${suffix}.png`;
        const sw = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
        await page.screenshot({ path: join(out, name), fullPage: full });
        console.log(name, sw[0] > sw[1] ? `OVERFLOW ${sw[0]}>${sw[1]}` : "ok");
      }
      if (errors.length) console.log("errors:", [...new Set(errors)].slice(0, 8).join("\n  "));
      await ctx.close();
    }
  }
} finally {
  await browser.close();
}
