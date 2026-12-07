import { chromium } from "playwright-core";
const browser = await chromium.launch({ channel: "chrome", headless: true });
const page = await (await browser.newContext({ viewport: { width: 1440, height: 1000 } })).newPage();
await page.goto("http://localhost:3062/trade/18", { waitUntil: "domcontentloaded" });
await page.waitForTimeout(6000);
const b = page.getByRole("button", { name: "Connect", exact: true });
console.log("count", await b.count());
for (let i = 0; i < await b.count(); i++) console.log(i, await b.nth(i).isVisible(), await b.nth(i).isEnabled(), await b.nth(i).evaluate((e) => e.outerHTML.slice(0, 200)));
try { await b.first().click({ timeout: 5000 }); console.log("clicked"); } catch (e) { console.log(String(e).slice(0, 1500)); }
await browser.close();
