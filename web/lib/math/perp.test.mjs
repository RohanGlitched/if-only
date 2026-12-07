// Direction rule for the ticket's liquidation preview. Run: node lib/math/perp.test.mjs (from iff/web).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";

const src = readFileSync(new URL("./perp.ts", import.meta.url), "utf8");
const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText;
const dir = mkdtempSync(join(tmpdir(), "perp-test-"));
writeFileSync(join(dir, "perp.mjs"), js);
const perp = await import(pathToFileURL(join(dir, "perp.mjs")).href);
const { previewTrade, liquidationSpot, ticketLiquidation, liqDirectionOk, TAKER_FEE_BPS } = perp;

const MM = 500;
/** A fresh ticket: margin typed, leverage, world skew, spot; the balance is the typed margin minus the fee. */
function fresh({ margin, lev, side, spot = 1486.5, skew = 0, skewScale = 2000, premium = 0 }) {
  const markW = spot * (1 + premium);
  const size = ((side === "long" ? 1 : -1) * margin * lev) / markW;
  // a world that trades at `premium` from spot carries skew premium·skewScale
  const sk = skew || premium * skewScale;
  const pv = previewTrade(spot, sk, skewScale, size, margin, MM);
  const pos = [{ size, entry: pv.fill, spot, skewScale, skew: sk + size, emaSkew: sk }];
  const bal = margin - pv.fee;
  return { size, entry: pv.fill, pos, bal, fee: pv.fee };
}

test("a funded long liquidates below its entry and a short above it, at every leverage", () => {
  for (const side of ["long", "short"]) {
    for (const lev of [2, 3, 5, 8, 10]) {
      for (const premium of [-0.12, -0.05, -0.01, 0, 0.01, 0.05, 0.12]) {
        const t = fresh({ margin: 100, lev, side, premium });
        const l = ticketLiquidation(t.bal, t.pos, 0, MM);
        assert.ok(l, "a quote");
        if (l.kind === "none") continue;
        assert.ok(liqDirectionOk(t.size, t.entry, l.price), `${side} ${lev}x premium ${premium}: entry ${t.entry} liq ${l.price} (${l.kind})`);
      }
    }
  }
});

test("the old bug: from a zero balance a long's spot liquidation sat above its entry", () => {
  const t = fresh({ margin: 100, lev: 5, side: "long" });
  const wrong = liquidationSpot(-t.fee, t.pos, 0, MM);
  assert.ok(wrong !== null && wrong > t.entry, "zero balance flips the sign");
  const right = ticketLiquidation(t.bal, t.pos, 0, MM);
  assert.equal(right.kind, "spot");
  assert.ok(right.price < t.entry);
});

test("1x long with margin covering the notional has no liquidation price", () => {
  const t = fresh({ margin: 100, lev: 1, side: "long" });
  // the trade fee comes out of the same dollars, so fund the full notional plus the fee
  const l = ticketLiquidation(t.bal + t.fee + (Math.abs(t.size) * t.entry * TAKER_FEE_BPS) / 10_000, t.pos, 0, MM);
  assert.equal(l.kind, "none");
});

test("1x short still has one, above its entry", () => {
  const t = fresh({ margin: 100, lev: 1, side: "short" });
  const l = ticketLiquidation(t.bal, t.pos, 0, MM);
  assert.notEqual(l.kind, "none");
  assert.ok(l.price > t.entry);
});
