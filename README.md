<p align="center">
  <img src="docs/cover.png" alt="The If Only landing page: one event splits the market into a YES world and a NO world, each with its own live price for the same asset, and a fork chart where today's price splits into the two worlds." width="100%" />
</p>

# If Only

**Perps that only exist if an event happens.** Every event, such as a Fed decision or a price at a set time, splits the market into a YES world and a NO world. One dollar of USDC becomes one YES dollar and one NO dollar, so the same dollar margins a leveraged position in each world. When the event resolves, the world that happened lands in the real perpetual market at its entry prices, and the other world is void. If you only traded the world that did not happen, your stake comes back. Both worlds trade live before the event, with their own prices, so you can take profit or close in either world any time.

A pm-AMM between the two dollars prices the event itself, so one product is both a perp exchange and a prediction market. It runs as one Anchor program on Solana devnet with practice USDC.

**Live:** https://ifonlymarkets.xyz
**Program (devnet):** `HnUBnTfGvLezvU7VgsZu9y6bb3yhzK8CaMWrCkwh8ngt`
**Android:** https://ifonlymarkets.xyz/android ([APK, version 1.0.1](https://github.com/RohanGlitched/if-only/releases/download/v1.0.0/if-only.apk))

## Try it in 60 seconds

1. Open https://ifonlymarkets.xyz and press **Connect**, then **Start with a practice wallet**. A key is created in your browser and the faucet sends 1,000 practice USDC. No SOL is needed: on program v4 the relayer pays every network fee and the rent for your trader accounts (it gets the rent back when an account closes), within its hourly budgets.
2. Open the week-long flagship event, https://ifonlymarkets.xyz/trade/17: *Will BTC be at or above $48,080 at 00:00 UTC on Monday Dec 14?* SOL and ETH trade in each of its two worlds. On the ticket, choose **Split $100**: you now hold 100 YES$ and 100 NO$.
3. Pick the **YES world** and open a long or a short on SOL. The ticket shows what happens to the trade in each world before you send it.
4. Optional: **Buy odds** swaps NO$ for YES$ in the event's pool; **Merge** turns pairs back into USDC.
5. Optional: **Share as Blink** gives a link to https://ifonlymarkets.xyz/blink/17, our own Blink page. It renders the event's Solana Action and lets any wallet, including a fresh 0-SOL one, sign a long-if-YES or short-if-NO in one transaction.
6. Every 20 minutes a short price event resolves on its own. Watch the losing world dissolve and the winning positions land in Reality, the plain perp market. Every toast links the transaction on the Solana explorer.

The Fed decision (event 8) resolves and lands on Dec 9 at 19:00 UTC (Dec 10, 00:30 IST), during judging: https://ifonlymarkets.xyz/trade/8.

## How it works

| Step | What happens on chain |
|---|---|
| Split | `split` takes USDC into the event's escrow and credits one YES$ and one NO$ per dollar. Merge reverses it. |
| Trade inside a world | `trade_v2` opens a branch perp on SOL, BTC or ETH inside one world, margined only by that world's dollars. Price = Pyth spot × (1 + skew / skew scale), with a 15% premium cap. |
| Buy odds | `swap` trades YES$ against NO$ in a dynamic pm-AMM (Paradigm's construction). Its price is the probability of YES. On price events, swaps stop in the last quarter of the pool's life, at least 5 minutes and at most 2 hours before resolution. |
| Resolve | Price events resolve from Pyth's canonical update, the one print with `prev_publish_time < resolve_ts ≤ publish_time`. Program v4 resolves at once when that update is stored as a sample (samples now record `prev_publish_time`) or passed in. Otherwise, from `resolve_ts + 300 s`, the program uses the earliest stored sample at or after `resolve_ts`. Devnet's sponsored Pyth feeds are pushed every 10–20 s, so the canonical update is often not in the feed and the fallback decides; each event's path is in `/api/v1/events` (`resolution.path`). If nobody has resolved an hour after `resolve_ts`, the admin may resolve it by hand. The Fed and CPI events resolve from their public source by an allowlisted resolver key (see Keys and trust). |
| Land | `land` moves each winning-world account into Reality at entry prices (2 bps). The losing world is void. For the first 10 minutes after resolution only the account's owner can land it; after that anyone can, and the keeper lands every account. |

The **World Vault** is the counterparty to every branch trade in both worlds and seeds every odds pool. Fees are 6 bps per branch trade, 30 bps per odds swap when its pool opens (rising linearly toward a 90 bps cap, `swap_fee_ramp_pct 200`, `swap_fee_max_bps 90`; price-event pools stop swaps a quarter of their life early, so they top out near 75 bps) and 2 bps per landing, split by the program 70% to the vault, 20% to the protocol and 10% to the event creator. The team creates every listed event today, so during the curated beta both the protocol's 20% and the creator's 10% go to the team. A fee is booked in the world where it is paid, so revenue is counted odds-weighted: `p · fees_yes + (1 − p) · fees_no`.

## Why Solana

- **Cheap enough for two worlds.** Every event doubles the accounts, every trade reads a price, and landing runs once per trader account. A bot trade with one signature pays 5,000 lamports; a relayed user trade carries two signatures (relayer and owner) and pays 10,000 lamports, about $0.0006. A trader's account in one event holds about 0.001 SOL of rent (259 bytes), paid once and refunded when the account is closed. The live figures, measured from the program's own recent transactions and the cluster, are on the landing page and at `/api/facts`.
- **Pyth in the same transaction.** Each trade passes the newest Pyth PriceUpdateV2 account, and the program checks its owner, feed id and verification before using it. Anything older than 2 minutes is refused for new risk.
- **Token-2022 collateral** through the token interface for escrows and the vault.
- **Lineage.** The conditional dollars follow Gnosis's conditional tokens and MetaDAO's conditional vaults. What is new is the pm-AMM between the two dollars and leveraged perps inside each world.
- **Built for the Solana ecosystem.**
  - **Solflare (integrated):** the first wallet, with an "Open in Solflare" deep link on phones, and Mobile Wallet Adapter in the Android app.
  - **Phoenix (live):** the trade pages show Phoenix's mainnet mark (`/api/phoenix`) next to each world's price.
  - **Solana Actions and Blinks (live):** `GET /api/actions/trade?event=ID` is a Solana Action (it defaults to the first flagship event without `?event`), and https://ifonlymarkets.xyz/blink/17 renders it on our own site. One transaction funds a new wallet with practice USDC, splits and opens the position, and the relayer pays the fee and rent, so a 0-SOL wallet can trade. On a phone, Share as Blink opens the share sheet.
  - **PREDICT (twins created):** see below.
  - **Planned:** SDK integration inside perp venues, and a World Vault that hedges its net exposure on Phoenix.

## Architecture

| Part | Path | What it is |
|---|---|---|
| Program | `programs/if_only` | Anchor 0.31. Config, oracles (Pyth pull accounts with a sample ring), events with per-world ledgers, branch perps, the pm-AMM, landing, the World Vault. Notes: `programs/if_only/DESIGN-NOTES.md`. |
| SDK | `sdk/` | TypeScript: IDL, PDAs, decoders, instruction builders, and the pm-AMM and perp math matching the program. Import it from the repo (`./sdk/src`); it is not on npm. |
| Web | `web/` | Next.js app: landing, terminal, events, portfolio, vault, stats, docs, the public Event Impact API (`/api/v1/*`), the practice-wallet faucet and the fee relayer. |
| Keeper | `keeper/` | Services on a VM: oracle samples every 10 s, resolution, the landing crank, liquidations, rolling 20-minute events, the house market makers, and a Firestore indexer for history. |
| Android | `android/` | Native Kotlin and Jetpack Compose app with Mobile Wallet Adapter and a Keystore-sealed practice wallet. Signed release, version 1.0.1: [if-only.apk](https://github.com/RohanGlitched/if-only/releases/download/v1.0.0/if-only.apk), SHA-256 `fe32d9b8adf2feb04c809e63ecac3cb29c630163e0a3fdbe75acbd186f4a73b1`; install steps and the signing certificate at https://ifonlymarkets.xyz/android. |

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
npm test                         # 87 program tests in tests/*.ts: perp 10, pm-AMM 8, lifecycle 17, security 22, program v3 10, program v4 19, conservation fuzz 1

# Web app
cd web && npm ci && npm run dev  # http://localhost:3000, reads live devnet by default

# Read the public API
curl -s https://ifonlymarkets.xyz/api/v1/impact | jq '.impact[0]'
```

The keeper and bots need their own keys and a Google Cloud project for the indexer; see `keeper/VERCEL-ENV.md` and `keeper/deploy/`.

## Security notes

Program v4 (live on devnet; `tests/v4.ts`, notes in `programs/if_only/DESIGN-NOTES.md`):

- **Vault-owned re-pricing.** `reprice_pool` lets the keeper re-centre a vault-funded odds pool at fair odds, moving the difference to or from the vault's own ledger, so the gap an arbitrageur would have taken stays with LPs. `vault_donate` adds USDC with no shares issued (`Vault.donated`); the keeper returns the house market makers' profit with it.
- **Liquidation on a time-weighted price.** The trigger values equity on the curve at a 10-minute EMA of each world's premium, the fill is the worse of the live and EMA curve exits, and the size moves into an implicit vault backstop without moving the skew. No liquidation can follow a skew move in the same slot.
- **Resolution at once** from a stored sample that straddles `resolve_ts`, with the 300 s fallback only when none exists.
- **Rent back to the relayer.** `sweep_rent` closes empty accounts whose rent the relayer paid and returns it; `land` can pay a winning balance with no positions straight to the owner's USDC account.

Program v2 is a hardening pass, with a regression test for each item in `tests/security.ts`:

- **Integer casts.** Every u64 is converted with checks, and each handler asserts that ledgers and escrow still balance. Swaps are capped at 4x the pool's reserves.
- **Public events.** Public creators fund their pool and allocation from their own USDC and post a bond that the admin can slash until 24 hours after resolution. Manual events need an allowlisted resolver. On devnet public creation is switched off (`max_alloc_public = 0`), so this site lists events by curation and the events page takes proposals for review.
- **Margin and liquidation.** Equity is valued at the price a position can close at, liquidation uses the oracle price within the premium cap, and one account cannot trade another into liquidation.
- **Oracle.** Prices older than 120 seconds, or with a confidence interval wider than 2%, block anything that adds risk; 600 seconds applies to risk-reducing actions and liquidations. While the devnet ETH feed runs stale, ETH branch markets are reduce-only. Price events resolve by the rule in the table above.
- **Landing and the vault.** Debt is carried into Reality, idle accounts cannot block `land_vault`, a resolved event's expected result joins the vault's book value until it lands, LP shares lock for an hour after a deposit, and price-event swaps stop before resolution as described above. An oracle event cannot list its own condition asset as a market.
- **Relayer and faucet.** The relayer co-signs only an allowlist of user instructions, with capped compute, and both are rate limited in Firestore.

**Keys and trust (devnet).** One admin key sets parameters and oracles, resolves the Fed and CPI events (with the keeper, the only allowlisted resolvers), may resolve a price event by hand if nobody resolves it from Pyth within an hour, can slash bonds, receives protocol fees and holds the program's upgrade authority. Admin powers have no timelock on devnet. The mainnet plan is a multisig with a timelock and an external audit. Practice dollars have no cash value.

## House market makers

On devnet, liquidity comes from house market makers run by the team. They quote every market toward a published fair-value model: reference odds from Kalshi and Polymarket plus an event study of crypto moves on the rates surprise for the macro events (FRED 2-year yield, Binance 5-minute bars; the verdict, slopes and t-stats are published with the model), and a lognormal model on Binance volatility for price events. The model for any event is at `/api/indexer/model?event=ID`, the site shows it under "Why this price", and their wallets are labelled on `/stats` with a **Hide bots** switch. Volume, odds and impact on the site include their trades.

## PREDICT pm-AMM

If Only's odds pool runs the same Paradigm pm-AMM (dynamic form, `L_eff = L₀·√(T − t)`) as PREDICT's deployed program `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`. Events 17, 18, 8, 9 and 24 each have a twin market on PREDICT's program on devnet, created with `@pm-amm/sdk`: the same question, an end time equal to the event's trading close and a seed price equal to the model's fair odds. **The twins are created and awaiting liquidity.** Liquidity comes from PREDICT's mock-USDC faucet, which pays about 20 mUSDC a day; the keeper claims it daily and funds 17 and 18 first, toward 40 mUSDC each. Until a twin holds liquidity it has no price: the trade page lists it as "Awaiting liquidity" with a link to the market, and will show it as a third odds reading once funded. The `ifonly-predict` service (`keeper/src/predict.ts`) publishes each twin every 90 s at `/api/indexer/predict?event=ID`, makes small swaps toward the model when the twin is more than PREDICT's 2% fee away, and works as an oracle adapter: when If Only resolves an event (Pyth sample for price events, the named resolver for macro events), it resolves the twin with the same outcome and claims the LP residuals and winnings.

| If Only event | Twin market (PREDICT, devnet) | Market id |
|---|---|---|
| 17, BTC at or above $48,080 at 00:00 UTC Dec 14 | `2P3VUJAAFRCSMeJFYbvewHbdS9Ro8tUktr2U1ybGxiFf` | 7700000000017 |
| 18, ETH at or above $1,496 at 00:00 UTC Dec 14 | `5ZQDgfVuyvKSbssNKKyBJDk3Dhdquoj5QEqXYZSFxQux` | 7700000000018 |
| 8, Fed raises rates at its Dec 8–9 meeting | `9tA3BeybkTnvjeKdSwjxQF6gCsJ2fijjas3UZLcJdpNq` | 7700000000008 |
| 9, US CPI up 0.3% or more in November | `HReJxyJwaibnkuPgdVxsQGfQ8Y3SWWNDEcRfvxBBxKax` | 7700000000009 |
| 24, US CPI flat or higher in November | `4zrE97iQbrRqUPkfStmCEpDNcpiijNKG6Bm3D9XU9rmB` | 7700000000024 |

Twin authority (resolves the twins): `7YBN98kmge7mSf6uBhZUDP5WfSA6ASZLbUmgKYswh9KZ`. Mints and creation transactions are under `predictTwins` in `deployments/devnet.json`; the docs section is at https://ifonlymarkets.xyz/docs#predict.

## Links

- Live app: https://ifonlymarkets.xyz
- Flagship event: https://ifonlymarkets.xyz/trade/17
- Blink for the flagship event: https://ifonlymarkets.xyz/blink/17
- Docs: https://ifonlymarkets.xyz/docs
- Event Impact API: https://ifonlymarkets.xyz/api/v1/impact
- Health: https://ifonlymarkets.xyz/api/health
- Android app: https://ifonlymarkets.xyz/android
