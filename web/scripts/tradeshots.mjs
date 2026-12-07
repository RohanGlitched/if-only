// Screenshots of the terminal at desktop and phone widths, dark and light, with system Chrome.
// usage: node scripts/tradeshots.mjs <base> <outDir> <path,path,...> [widths] [themes]
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const base = process.argv[2] ?? "http://localhost:3061";
const out = process.argv[3] ?? "shots";
const paths = (process.argv[4] ?? "/trade/8").split(",");
const widths = (process.argv[5] ?? "1440,390").split(",").map(Number);
const themes = (process.argv[6] ?? "dark,light").split(",");
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: "chrome", headless: true });
for (const theme of themes)
  for (const w of widths) {
    const mobile = w < 768;
    const ctx = await browser.newContext({
      viewport: { width: w, height: mobile ? 844 : 900 },
      deviceScaleFactor: mobile ? 2 : 1,
      isMobile: mobile,
      hasTouch: mobile,
      colorScheme: theme,
      userAgent: mobile ? "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36" : undefined,
    });
    await ctx.addInitScript((t) => localStorage.setItem("ifonly.theme", t), theme);
    const page = await ctx.newPage();
    const errs = [];
    page.on("pageerror", (e) => errs.push(String(e)));
    for (const p of paths) {
      await page.goto(base + p, { waitUntil: "networkidle", timeout: 60000 }).catch(() => {});
      await page.waitForTimeout(3500);
      const name = `${p.replace(/\W+/g, "_")}-${w}-${theme}`;
      await page.screenshot({ path: join(out, `${name}.png`), fullPage: mobile });
      console.log("shot", name, errs.length ? errs.slice(0, 2).join(" | ") : "");
    }
    await ctx.close();
  }
await browser.close();
