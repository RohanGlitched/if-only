// Renders app/icon.svg to 512 px PNGs with the system Chrome (no browser download).
// usage: node scripts/render-icons.mjs
import { chromium } from "playwright-core";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const svg = readFileSync(join(root, "app", "icon.svg"), "utf8");

const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 512, height: 512 }, deviceScaleFactor: 1 });
  // full-bleed square for app icons; platforms apply their own mask
  const bleed = svg.replace('rx="14"', 'rx="0"');
  for (const [file, body] of [
    [join(root, "public", "icon-512.png"), bleed],
    [join(root, "app", "apple-icon.png"), bleed],
    [join(root, "public", "icon-maskable-512.png"), bleed.replace('viewBox="0 0 64 64"', 'viewBox="-8 -8 80 80"').replace('<rect width="64" height="64"', '<rect x="-8" y="-8" width="80" height="80"')],
  ]) {
    await page.setContent(
      `<html><body style="margin:0;background:#0C1124">${body.replace("<svg ", '<svg width="512" height="512" ')}</body></html>`,
    );
    const png = await page.screenshot({ clip: { x: 0, y: 0, width: 512, height: 512 }, omitBackground: false });
    writeFileSync(file, png);
    console.log("wrote", file);
  }
} finally {
  await browser.close();
}
