// Screenshots with the system Chrome (no browser download).
// usage: node scripts/shots.mjs http://localhost:3061 "/,/trade/1,/lab/fork" [--full] [--widths=1440,390] [--themes=dark,light] [--wait=1600]
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, "..", "shots");
mkdirSync(out, { recursive: true });

const base = process.argv[2] ?? "http://localhost:3061";
const routes = (process.argv[3] ?? "/").split(",");
const flags = Object.fromEntries(
  process.argv.slice(4).map((a) => {
    const [k, v] = a.replace(/^--/, "").split("=");
    return [k, v ?? "1"];
  }),
);
const widths = (flags.widths ?? "1440,390").split(",").map(Number);
const themes = (flags.themes ?? "dark,light").split(",");
const wait = Number(flags.wait ?? 1600);
const full = !!flags.full;
const suffix = flags.suffix ? `-${flags.suffix}` : "";

const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  for (const theme of themes) {
    for (const w of widths) {
      const ctx = await browser.newContext({
        viewport: { width: w, height: w < 600 ? 844 : 900 },
        deviceScaleFactor: w < 600 ? 3 : 1,
        isMobile: w < 600,
        hasTouch: w < 600,
        colorScheme: theme,
      });
      await ctx.addInitScript((t) => localStorage.setItem("ifonly.theme", t), theme);
      const page = await ctx.newPage();
      const errors = [];
      page.on("pageerror", (e) => errors.push(String(e)));
      page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
      for (const r of routes) {
        await page.goto(base + r, { waitUntil: "networkidle", timeout: 60000 }).catch(() => {});
        await page.waitForTimeout(wait);
        const name = (r === "/" ? "home" : r.replace(/^\//, "").replace(/[/?=&#]/g, "_")) + `-${w}-${theme}${suffix}.png`;
        const sw = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
        await page.screenshot({ path: join(out, name), fullPage: full });
        console.log(name, sw[0] > sw[1] ? `OVERFLOW ${sw[0]}>${sw[1]}` : "ok");
      }
      if (errors.length) console.log("errors:", [...new Set(errors)].slice(0, 6).join("\n  "));
      await ctx.close();
    }
  }
} finally {
  await browser.close();
}
