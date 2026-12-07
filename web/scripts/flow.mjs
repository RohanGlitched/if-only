// End-to-end flow on the terminal with the practice wallet (preview or live data).
// usage: node scripts/flow.mjs http://localhost:3061 [eventId] [--theme=dark] [--width=1440]
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, "..", "shots");
mkdirSync(out, { recursive: true });
const base = process.argv[2] ?? "http://localhost:3061";
const eventId = process.argv[3] ?? "1";
const flags = Object.fromEntries(process.argv.slice(4).map((a) => a.replace(/^--/, "").split("=")));
const theme = flags.theme ?? "dark";
const width = Number(flags.width ?? 1440);

const browser = await chromium.launch({ channel: "chrome", headless: true });
const ctx = await browser.newContext({ viewport: { width, height: 1000 }, colorScheme: theme });
await ctx.addInitScript((t) => localStorage.setItem("ifonly.theme", t), theme);
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
const shot = (n) => page.screenshot({ path: join(out, `flow-${n}-${width}-${theme}.png`) });
const step = async (name, fn) => {
  try {
    await fn();
    console.log("ok  ", name);
  } catch (e) {
    console.log("FAIL", name, String(e).split("\n")[0]);
    await shot(`fail-${name.replace(/\W+/g, "_")}`);
  }
};

await page.goto(`${base}/trade/${eventId}`, { waitUntil: "networkidle" });
await page.waitForTimeout(1500);
await step("open connect dialog", async () => {
  await page.getByRole("button", { name: "Connect", exact: true }).first().click();
  await page.getByRole("dialog", { name: "Connect to If Only" }).waitFor();
  await shot("connect");
});
await step("create practice wallet", async () => {
  await page.getByRole("button", { name: /practice wallet/i }).click();
  await page.getByText(/has 1,000 practice USDC|Added 1,000/).first().waitFor({ timeout: 20000 });
  await page.waitForTimeout(800);
});
await step("split $300", async () => {
  await page.getByRole("radio", { name: "Split", exact: true }).first().click();
  const amt = page.locator("#split-amt");
  await amt.fill("300");
  await page.getByRole("button", { name: /^Split \$300$/ }).click();
  await page.waitForTimeout(250);
  await shot("split-flight");
  await page.getByText(/Split \$300 into YES\$ and NO\$/).first().waitFor({ timeout: 20000 });
});
await step("long in YES world", async () => {
  await page.getByRole("radio", { name: "Trade", exact: true }).first().click();
  await page.getByRole("radio", { name: /YES world/ }).first().click();
  await page.locator("#ticket-margin").fill("100");
  await shot("ticket-yes");
  await page.getByRole("button", { name: /Open long in YES world/ }).click();
  await page.getByText(/Opened long/).first().waitFor({ timeout: 20000 });
});
await step("short in NO world", async () => {
  await page.getByRole("radio", { name: /NO world/ }).first().click();
  await page.getByRole("radio", { name: "Short" }).first().click();
  await page.locator("#ticket-margin").fill("80");
  await page.getByRole("button", { name: /Open short in NO world/ }).click();
  await page.getByText(/Opened short/).first().waitFor({ timeout: 20000 });
});
await step("buy odds", async () => {
  await page.getByRole("radio", { name: "Buy odds" }).first().click();
  await page.locator("#odds-amt").fill("20");
  await shot("odds");
  await page.getByRole("button", { name: /^Swap 20/ }).click();
  await page.getByText(/^Swapped/).first().waitFor({ timeout: 20000 });
});
await step("positions visible", async () => {
  await page.getByRole("tab", { name: /YES world/ }).click();
  await page.locator("table tbody tr").first().waitFor({ timeout: 8000 });
  await page.evaluate(() => window.scrollTo(0, 400));
  await page.waitForTimeout(500);
  await shot("positions");
});
await step("command palette", async () => {
  await page.keyboard.press("Control+K");
  await page.getByRole("dialog", { name: "Search" }).waitFor();
  await page.keyboard.type("fed");
  await page.waitForTimeout(300);
  await shot("palette");
  await page.keyboard.press("Escape");
});
console.log(errors.length ? `errors:\n  ${[...new Set(errors)].slice(0, 8).join("\n  ")}` : "no console errors");
await browser.close();
