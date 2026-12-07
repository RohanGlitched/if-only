// Renders app/icon.svg into app/favicon.ico (PNG entries at 16, 32 and 48 px) with the system Chrome.
// usage: node scripts/render-favicon.mjs
import { chromium } from "playwright-core";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const svg = readFileSync(join(root, "app", "icon.svg"), "utf8");
const sizes = [16, 32, 48];
const browser = await chromium.launch({ channel: "chrome", headless: true });
const pngs = [];
try {
  for (const s of sizes) {
    const page = await browser.newPage({ viewport: { width: s, height: s }, deviceScaleFactor: 1 });
    await page.setContent(`<html><body style="margin:0;background:transparent">${svg.replace("<svg ", `<svg width="${s}" height="${s}" `)}</body></html>`);
    pngs.push(await page.screenshot({ clip: { x: 0, y: 0, width: s, height: s }, omitBackground: true }));
    await page.close();
  }
} finally {
  await browser.close();
}
const head = Buffer.alloc(6);
head.writeUInt16LE(0, 0);
head.writeUInt16LE(1, 2);
head.writeUInt16LE(sizes.length, 4);
let offset = 6 + 16 * sizes.length;
const dir = sizes.map((s, i) => {
  const e = Buffer.alloc(16);
  e.writeUInt8(s, 0);
  e.writeUInt8(s, 1);
  e.writeUInt16LE(1, 4);
  e.writeUInt16LE(32, 6);
  e.writeUInt32LE(pngs[i].length, 8);
  e.writeUInt32LE(offset, 12);
  offset += pngs[i].length;
  return e;
});
writeFileSync(join(root, "app", "favicon.ico"), Buffer.concat([head, ...dir, ...pngs]));
console.log("wrote app/favicon.ico");
