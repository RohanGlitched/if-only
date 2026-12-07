// Randomized conservation fuzz. After every step, for every event and every live world:
//   escrow == Σ bal + vault + protocol + creator + pool reserve, skew == Σ sizes, entry_sum == Σ size·entry,
// and globally: Σ escrows + vault_usdc == USDC minted − USDC in wallets.
// FUZZ_SEED / FUZZ_STEPS override the defaults.
import { expect } from "chai";
import { Keypair } from "@solana/web3.js";
import { Harness, USD, HOUR, prng } from "./helpers/harness";
import * as pm from "../sdk/src/pmamm";

const big = (v: any): bigint => BigInt(v.toString());
const SEED = Number(process.env.FUZZ_SEED ?? 7);
const STEPS = Number(process.env.FUZZ_STEPS ?? 240);

describe(`conservation fuzz (seed ${SEED}, ${STEPS} steps)`, () => {
  it("keeps every world ledger equal to its escrow", async () => {
    const r = prng(SEED);
    const h = await Harness.create();
    await h.seedVault(3_000_000n * USD, 600_000n * USD);
    const resolver = h.wallet();
    await h.allowResolver(resolver.publicKey);
    const evA = await h.createEvent({ kind: 1, assets: [0, 1, 2], resolver: resolver.publicKey, resolveIn: 3 * HOUR, closeIn: 3 * HOUR, alloc: 300_000n * USD, l0: 80_000n * USD, p0: 400_000 });
    const evB = await h.createEvent({ kind: 0, assets: [1, 2], condAsset: 0, condThreshold: 150n * USD, resolveIn: 48 * HOUR, closeIn: 48 * HOUR, alloc: 200_000n * USD, l0: 50_000n * USD });
    const live = [0n, evA, evB];
    const traders: Keypair[] = [];
    for (let i = 0; i < 6; i++) traders.push(await h.trader(200_000n * USD));
    const liq = h.wallet();
    const owners = [...traders, liq].map((k) => k.publicKey);
    const stats: Record<string, { ok: number; fail: number }> = {};
    const note = (k: string, ok: boolean) => {
      stats[k] ??= { ok: 0, fail: 0 };
      stats[k][ok ? "ok" : "fail"]++;
    };
    let resolvedA = false;
    let landedA = false;

    const check = async () => {
      for (const id of [0n, evA, evB]) await h.checkEvent(id, owners);
      await h.checkGlobal([evA, evB]);
    };

    for (let step = 0; step < STEPS; step++) {
      const t = r.pick(traders);
      const roll = r.next();
      const ids = landedA ? [0n, evB] : resolvedA ? [0n, evA, evB] : live;
      const id = r.pick(ids);
      const e = await h.fetchEvent(id);
      const acct = await h.fetchAcct(id, t.publicKey);

      if (step === Math.floor(STEPS * 0.55) && !resolvedA) {
        await h.advance(3 * HOUR);
        h.ok(await h.send([await h.sdk.resolveManualIx(resolver.publicKey, evA, r.pick([0, 1]) as 0 | 1)], [resolver]));
        resolvedA = true;
        note("resolve", true);
      } else if (resolvedA && !landedA && step >= Math.floor(STEPS * 0.7)) {
        // Land everyone (third-party landing opens 10 minutes after resolution), then the vault.
        await h.advance(600);
        const landAll = async () => {
          for (const o of [...traders, liq]) {
            const a = await h.fetchAcct(evA, o.publicKey);
            if (a && !a.landed) note("land", (await h.send([await h.sdk.landIx(liq.publicKey, evA, o.publicKey)], [liq])).ok);
          }
        };
        await landAll();
        if ((await h.fetchEvent(evA)).nOpen > 0) {
          // Lands blocked by Reality's premium cap or vault guard go through once LAND_FORCE_AFTER has passed.
          await h.advance(24 * HOUR);
          await landAll();
        }
        h.ok(await h.send([await h.sdk.landVaultIx(evA)], [h.admin]));
        landedA = true;
        note("land_vault", true);
      } else if (roll < 0.12) {
        // Price move and time step.
        const a = r.int(0, 2);
        h.setPrice(a, h.prices[a] * (1 + (r.next() - 0.5) * (r.chance(0.3) ? 0.2 : 0.06)));
        await h.advance(r.int(1, 90));
        note("price", true);
      } else if (!acct || roll < 0.25) {
        if (e.status !== 0 && id !== 0n) continue;
        const amt = BigInt(r.int(10, 20_000)) * USD;
        const ixs = [];
        if (!acct) ixs.push(await h.sdk.openAccountIx(t.publicKey, id));
        ixs.push(await h.sdk.splitIx(t.publicKey, id, amt));
        note("split", (await h.send(ixs, [t])).ok);
      } else if (roll < 0.33) {
        const amt = BigInt(r.int(1, 5_000)) * USD;
        note("merge", (await h.send([await h.sdk.mergeIx(t.publicKey, id, amt)], [t])).ok);
      } else if (roll < 0.48 && e.status === 0) {
        const dir = r.pick([0, 1]) as 0 | 1;
        const amt = BigInt(r.int(1, 8_000)) * USD;
        const cfg = await h.sdk.config();
        const q = pm.quoteSwap(e as any, dir, amt, cfg.swapFeeBps, h.now);
        const res = await h.send([await h.sdk.swapIx(t.publicKey, id, dir, amt, 0n)], [t]);
        note("swap", res.ok);
        if (res.ok && q) {
          const out = big(h.event(res, "Swapped").amountOut);
          const d = out > q.amountOut ? out - q.amountOut : q.amountOut - out;
          expect(d <= 1n, `swap out ${out} vs TS ${q.amountOut}`).to.equal(true);
        }
      } else if (roll < 0.88) {
        const w = (id === 0n ? 0 : e.status === 1 ? e.outcome : r.pick([0, 1])) as 0 | 1;
        const m = r.int(0, e.nMarkets - 1);
        const asset = e.markets[m].assetId;
        // Sometimes push close to the 10x initial margin, so liquidations happen.
        const balW = acct ? Number(big(acct.bal[w])) / 1e6 : 0;
        const usd = r.chance(0.3) && balW > 100 ? Math.floor(balW * (id === 0n ? 18 : 9)) : r.int(100, 60_000);
        let size = BigInt(Math.floor((usd / h.prices[asset]) * 1e6)) * (r.chance(0.5) ? 1n : -1n);
        // Often close or reduce what is there.
        const cur = acct ? big(acct.pos[w][m].size) : 0n;
        if (cur !== 0n && r.chance(0.35)) size = -cur;
        if (size === 0n) size = 1n;
        note("trade", (await h.trade(t, id, w, m, size, 300)).ok);
      } else {
        const victim = r.pick(traders);
        const w = (id === 0n ? 0 : e.status === 1 ? e.outcome : r.pick([0, 1])) as 0 | 1;
        if (!(await h.fetchAcct(id, victim.publicKey))) continue;
        note("liquidate", (await h.send([await h.sdk.liquidateIx(liq.publicKey, id, victim.publicKey, w)], [liq])).ok);
      }
      await check();
    }
    console.log("      ops:", JSON.stringify(stats));
    const okOps = Object.values(stats).reduce((s, v) => s + v.ok, 0);
    expect(okOps).to.be.greaterThan(STEPS / 2);
    expect(stats.trade?.ok ?? 0).to.be.greaterThan(20);
    expect(stats.swap?.ok ?? 0).to.be.greaterThan(5);
    expect(landedA).to.equal(true);
  });
});
