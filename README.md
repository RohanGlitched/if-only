<p align="center">
  <img src="docs/cover.png" alt="If Only: long SOL only if the Fed hikes. If it doesn't, your dollar comes back." width="100%" />
</p>

# If Only

**Perps that only exist if an event happens.** Every event, such as a Fed decision or a price at a set time, splits the market into a YES world and a NO world. One dollar of USDC becomes one YES dollar and one NO dollar, so the same dollar margins a leveraged position in each world. When the event resolves, the world that happened lands in the real perpetual market at its entry prices, and the other world is void. If you only traded the world that did not happen, your stake comes back.

A pm-AMM between the two dollars prices the event itself, so one product is both a perp exchange and a prediction market. It runs as one Anchor program on Solana devnet with practice USDC.

**Live:** https://iff-ten.vercel.app (custom domain ifonlymarkets.xyz once DNS serves)
**Program (devnet):** `HnUBnTfGvLezvU7VgsZu9y6bb3yhzK8CaMWrCkwh8ngt`

## Try it in 60 seconds

1. Open https://iff-ten.vercel.app and press **Connect**, then **Start with a practice wallet**. A key is created in your browser and the faucet sends 1,000 practice USDC. A relayer pays every network fee, so you need no SOL.
2. Open the terminal on the Fed event. On the ticket, choose **Split $100**: you now hold 100 YES$ and 100 NO$.
3. Pick the **YES world** and open a long or a short. The ticket shows what happens to the trade in each world before you send it.
4. Optional: **Buy odds** swaps NO$ for YES$ in the event's pool; **Merge** turns pairs back into USDC.
5. Every 20 minutes a price event resolves on its own. Watch the losing world dissolve and the winning positions land in Reality, the plain perp market. Every toast links the transaction on the Solana explorer.

## How it works

| Step | What happens on chain |
|---|---|
| Split | `split` takes USDC into the event's escrow and credits one YES$ and one NO$ per dollar. Merge reverses it. |
| Trade inside a world | `trade` opens a branch perp on SOL, BTC or ETH inside one world, margined only by that world's dollars. Price = Pyth spot × (1 + skew / skew scale), with a 15% premium cap. |
| Buy odds | `swap` trades YES$ against NO$ in a dynamic pm-AMM (Paradigm's construction). Its price is the probability of YES. |
| Resolve | Price events resolve from Pyth with no resolver. The Fed and CPI events resolve from their public source by the admin key (see Security). |
| Land | `land` moves each winning-world account into Reality at entry prices (2 bps). The losing world is void. A permissionless crank lands every account. |

The **World Vault** is the counterparty to every branch trade in both worlds and seeds every odds pool. Fees are 6 bps per branch trade, 30 bps per odds swap and 2 bps per landing, split by the program 70% to the vault, 20% to the protocol and 10% to the event creator. A fee is booked in the world where it is paid, so revenue is counted odds-weighted: `p · fees_yes + (1 − p) · fees_no`.

## Why Solana

- **Cheap enough for two worlds.** Every event doubles the accounts, every trade reads a price, and landing runs once per trader account every 20 minutes. Our median transaction fee is 5,000 lamports (about $0.0003); the live figures, measured from the program's own recent transactions, are on the landing page and at `/api/facts`.
- **Pyth in the same transaction.** Every instruction that needs a price receives Pyth's PriceUpdateV2 account and checks its owner, feed id and verification before using it.
- **Token-2022 collateral** through the token interface for escrows and the vault.
- **Lineage.** The conditional dollars follow Gnosis's conditional tokens and MetaDAO's conditional vaults. What is new is the pm-AMM between the two dollars and leveraged perps inside each world.
- **Partners.** Solflare is the first wallet, with an "Open in Solflare" deep link on phones. On the roadmap: the vault hedges its net exposure on a Solana perp venue such as Phoenix.

## Architecture

| Part | Path | What it is |
|---|---|---|
| Program | `programs/if_only` | Anchor 0.31. Config, oracles (Pyth pull accounts with a sample ring), events with per-world ledgers, branch perps, the pm-AMM, landing, the World Vault. Notes: `programs/if_only/DESIGN-NOTES.md`. |
| SDK | `sdk/` | TypeScript: IDL, PDAs, decoders, instruction builders, and the pm-AMM and perp math matching the program. Import it from the repo (`./sdk/src`); it is not on npm. |
| Web | `web/` | Next.js app: landing, terminal, events, portfolio, vault, stats, docs, the public Event Impact API (`/api/v1/*`), the practice-wallet faucet and the fee relayer. |
| Keeper | `keeper/` | Services on a VM: oracle samples every 10 s, resolution, the landing crank, liquidations, rolling 20-minute events, the house market makers, and a Firestore indexer for history. |
| Android | `android/` | Native Kotlin and Jetpack Compose app with Mobile Wallet Adapter and a Keystore-sealed practice wallet. Debug APK: see [Releases](https://github.com/RohanGlitched/if-only/releases). |

## Addresses (devnet)

| Account | Address |
|---|---|
| Program | `HnUBnTfGvLezvU7VgsZu9y6bb3yhzK8CaMWrCkwh8ngt` |
| Config | `GjzXYSasBhM7XS7EppvQubtoGf8UQGBXnAWECHiWhpLj` |
| World Vault | `BL8ujGkmJjsk7rEiWqQ8FByxnTA55pUxPzAmgeo86Sk5` |
| Practice USDC mint (Token-2022) | `ACSyQ1j6MWxKKt37e1rt8yY97XR9bk8v3rZDgirFwC76` |
| Admin, protocol fee recipient, upgrade authority | `7md5ecBazJtGoHEkRvQaVSdNz7pyJrbmrHgx1L5NVJb4` |
| Keeper | `DT941UMupSuG5HaEVdo8T5o7nZCTGtsiTy5hmgBhgSjF` |
| Pyth SOL / BTC / ETH | `7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE`, `4cSM2e6rvbGQUFiJbqytoVMi5GgghSMr8LwVrT9VPSPo`, `42amVS4KgzR9rA28tkVYqVXjq9Qa8dcZQMbH5EYFX6XC` |

Everything else is in `deployments/devnet.json`.

## Run and test

```bash
# Program tests (anchor-bankrun against the compiled program; run in WSL)
bash scripts/wsl-build.sh        # builds target/deploy/if_only.so
npm test                         # 57 tests: perps, pm-AMM, lifecycle, security regressions, conservation fuzz

# Web app
cd web && npm ci && npm run dev  # http://localhost:3000, reads live devnet by default

# Read the public API
curl -s https://iff-ten.vercel.app/api/v1/impact | jq '.impact[0]'
```

The keeper and bots need their own keys and a Google Cloud project for the indexer; see `keeper/VERCEL-ENV.md` and `keeper/deploy/`.

## Security notes

Judges' first round found real problems, and the program was changed for them (v2, regression tests in `tests/security.ts`):

- **Integer casts.** A swap with an amount of 2^63 or more could mint balance. Every u64 is now converted with checks, and each handler asserts that ledgers and escrow still balance. Swaps are capped at 4x the pool's reserves.
- **Public events.** Anyone could create a vault-funded event at any odds and resolve it themselves. Public creators now fund their pool and allocation from their own USDC, manual events need an allowlisted resolver, and the admin can slash the creator's bond until 24 hours after resolution. Public creation is off on devnet (`max_alloc_public = 0`); this site lists events by curation and the events page takes proposals.
- **Margin and liquidation.** Equity is valued at the price a position can close at, liquidation uses the oracle price within the premium cap, and a second account can no longer trade a victim into liquidation.
- **Oracle.** Prices older than 120 seconds, or with a confidence interval wider than 2%, block anything that adds risk; 600 seconds applies to risk-reducing actions and liquidations. While the devnet ETH feed runs stale, ETH branch markets are reduce-only. Price events resolve from the first Pyth update at or after the resolve time when one is posted, otherwise from the earliest stored sample within 300 seconds.
- **Landing and the vault.** Debt is carried into Reality instead of forgiven, idle accounts cannot block `land_vault`, a resolved event's expected result joins the vault's book value until it lands, LP shares lock for an hour after a deposit, and oracle-event swaps stop in the last quarter of a pool's life. An oracle event cannot list its own condition asset as a market.
- **Relayer and faucet.** The relayer co-signs only an allowlist of user instructions, with capped compute, and both are rate limited in Firestore.

**Keys and trust (devnet).** One admin key sets parameters and oracles, resolves the Fed and CPI events (with the keeper, the only allowlisted resolvers), can slash bonds, receives protocol fees and holds the program's upgrade authority. Admin powers have no timelock today. The plan for mainnet is a multisig with a timelock and an external audit. Nothing here is audited, and nothing has cash value.

## House market makers

On devnet, liquidity comes from house market makers run by the team. They quote every market toward a published fair-value model: reference odds from Kalshi and Polymarket plus historical announcement-day moves for the macro events, and a lognormal model on Binance volatility for price events. The model for any event is at `/api/indexer/model?event=ID`, the site shows it under "Why this price", and their wallets are labelled on `/stats` with a **Hide bots** switch. Volume, odds and impact on the site include their trades.

## Links

- Live app: https://iff-ten.vercel.app
- Docs: https://iff-ten.vercel.app/docs
- Event Impact API: https://iff-ten.vercel.app/api/v1/impact
- Health: https://iff-ten.vercel.app/api/health
- Android APK: [Releases](https://github.com/RohanGlitched/if-only/releases)
