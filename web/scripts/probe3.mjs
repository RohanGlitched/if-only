import { chromium } from "playwright-core";
const routes = process.argv.slice(2);
const browser = await chromium.launch({ channel: "chrome", headless: true });
for (const theme of ["light", "dark"]) for (const w of [1440, 360]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: 900 }, colorScheme: theme });
  await ctx.addInitScript((t) => localStorage.setItem("ifonly.theme", t), theme);
  const page = await ctx.newPage();
  const logs = [];
  page.on("console", (m) => { const t = m.text(); if (/hydrat|did not match|mismatch/i.test(t)) logs.push(t.slice(0, 1500)); });
  for (const r of routes) {
    await page.goto("http://localhost:3062" + r, { waitUntil: "domcontentloaded", timeout: 90000 });
    await page.waitForTimeout(5000);
  }
  console.log(theme, w, logs.length ? logs.join("\n----\n") : "clean");
  await ctx.close();
}
await browser.close();
