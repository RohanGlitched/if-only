// Live devnet flow with a fresh practice wallet, through the real UI.
// usage: node scripts/liveflow.mjs http://localhost:3061 <eventId>
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, "..", "shots");
mkdirSync(out, { recursive: true });
const base = process.argv[2] ?? "http://localhost:3061";
const eventId = process.argv[3] ?? "8";

const browser = await chromium.launch({ channel: "chrome", headless: true });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, colorScheme: "dark" });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
const sigs = [];
const shot = (n) => page.screenshot({ path: join(out, `live-${n}.png`) });

/** Wait for a success toast matching `done` (or an error toast), and record its explorer signature. */
async function clearToasts() {
  for (const b of await page.getByRole("button", { name: "Dismiss" }).all()) await b.click().catch(() => {});
}
async function settle(label, done) {
  const ok = page.locator('[data-tone="success"]', { hasText: done }).last();
  const bad = page.locator('[data-tone="error"]').last();
  const which = await Promise.race([
    ok.waitFor({ timeout: 90000 }).then(() => "ok"),
    bad.waitFor({ timeout: 90000 }).then(() => "err"),
  ]);
  if (which === "err") {
    const t = (await bad.innerText()).replace(/\s+/g, " ");
    await shot(`fail-${label}`);
    throw new Error(t);
  }
  const href = await ok.locator('a[href*="explorer.solana.com/tx/"]').getAttribute("href").catch(() => null);
  const sig = href ? href.split("/tx/")[1].split("?")[0] : null;
  sigs.push({ step: label, sig, href });
  return sig;
}

async function step(name, fn) {
  await clearToasts();
  try {
    await fn();
    console.log("ok  ", name, sigs.at(-1)?.step === name ? sigs.at(-1).sig : "");
  } catch (e) {
    console.log("FAIL", name, String(e).split("\n")[0].slice(0, 400));
  }
}

await page.goto(`${base}/trade/${eventId}?instant`, { waitUntil: "networkidle" });
await page.waitForTimeout(2500);

await step("practice wallet + faucet", async () => {
  // Privy is the public sign-in; ?instant keeps the one-click browser wallet for scripted runs
  await page.getByRole("button", { name: "Sign in", exact: true }).first().click();
  await page.getByRole("button", { name: /Instant wallet|Use your instant wallet/i }).first().click();
  await settle("practice wallet + faucet", /1,000 USDC/);
});
await page.waitForTimeout(3000);

await step("split", async () => {
  await page.getByRole("radio", { name: "Split", exact: true }).first().click();
  await page.locator("#split-amt").fill("300");
  await page.getByRole("button", { name: /^Split \$300$/ }).click();
  await settle("split", /Split \$300 into/);
});
await page.waitForTimeout(4000);

await step("swap", async () => {
  await page.getByRole("radio", { name: "Buy odds" }).first().click();
  await page.getByRole("radio", { name: "Bet on YES" }).first().click();
  await page.locator("#odds-amt").fill("20");
  await page.getByRole("button", { name: /^Swap 20 NO\$ for YES\$/ }).click();
  await settle("swap", /^Swapped/);
});
await page.waitForTimeout(4000);

await step("trade YES long", async () => {
  await page.getByRole("radio", { name: "Trade", exact: true }).first().click();
  await page.getByRole("radio", { name: /YES world/ }).first().click();
  await page.getByRole("radio", { name: "Long" }).first().click();
  await page.locator("#ticket-margin").fill("50");
  await page.getByRole("button", { name: /Open long in YES world/ }).click();
  await settle("trade YES long", /Opened long/);
});
await page.waitForTimeout(4000);

await step("trade NO short", async () => {
  await page.getByRole("radio", { name: /NO world/ }).first().click();
  await page.getByRole("radio", { name: "Short" }).first().click();
  await page.locator("#ticket-margin").fill("40");
  await page.getByRole("button", { name: /Open short in NO world/ }).click();
  await settle("trade NO short", /Opened short/);
});
await page.waitForTimeout(5000);
await shot("positions");

await step("close YES long", async () => {
  await page.getByRole("tab", { name: /YES world/ }).click();
  await page.locator("table tbody tr").first().waitFor({ timeout: 20000 });
  await page.locator("table tbody tr").first().getByRole("button", { name: "Close" }).click();
  await settle("close YES long", /Closed/);
});
await page.waitForTimeout(4000);

await step("merge", async () => {
  await page.getByRole("radio", { name: "Split", exact: true }).first().click();
  await page.getByRole("radio", { name: "Merge" }).first().click();
  await page.waitForTimeout(800);
  await page.locator("#split-amt").fill("100");
  await page.getByRole("button", { name: /^Merge \$100(\.00)?$/ }).click();
  await settle("merge", /Merged \$100/);
});
await shot("done");

await step("activity shows own trades", async () => {
  await page.getByRole("tab", { name: "Activity" }).click();
  await page.getByRole("button", { name: "Only mine" }).click();
  await page.getByText(/Merged dollars|Split dollars/).first().waitFor({ timeout: 30000 });
  sigs.push({ step: "activity shows own trades", sig: null, href: null });
});

if (process.argv.includes("--vault")) {
  await page.goto(`${base}/vault`, { waitUntil: "networkidle" });
  await page.waitForTimeout(3000);
  await step("vault deposit", async () => {
    await page.getByRole("radio", { name: "Deposit" }).first().click();
    await page.locator("#vault-amt").fill("50");
    await page.getByRole("button", { name: /^Deposit \$50/ }).click();
    await settle("vault deposit", /Deposited \$50/);
  });
  await page.waitForTimeout(5000);
  await step("vault withdraw", async () => {
    await page.getByRole("radio", { name: "Withdraw" }).first().click();
    await page.locator("#vault-amt").fill("1");
    // program v2 locks LP shares for an hour after a deposit; the form says so instead of sending
    if (await page.getByText(/minutes to go/).count()) {
      sigs.push({ step: "vault withdraw", sig: null, href: null, note: "locked for one hour after the deposit (program v2 LP lock), shown in the form" });
      return;
    }
    await page.getByRole("button", { name: /Withdraw shares/ }).click();
    await settle("vault withdraw", /Withdrew/);
  });
  await shot("vault");
}

console.log(JSON.stringify(sigs, null, 2));
console.log(errors.length ? `console errors:\n  ${[...new Set(errors)].slice(0, 8).join("\n  ")}` : "no console errors");
await browser.close();
