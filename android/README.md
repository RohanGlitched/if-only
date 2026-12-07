# If Only for Android

Native Kotlin and Jetpack Compose app for If Only, a perp exchange for markets that exist only if an event happens. It includes Mobile Wallet Adapter (Solflare, Phantom, Backpack, Seed Vault) and a practice wallet sealed by the Android Keystore.

## Screens

- **Onboarding.** One dollar splits into an azure YES$ half and an amber NO$ half. A self-running Fork chart resolves itself. Then you choose a wallet: the practice wallet, or Solflare, Phantom or Backpack through Mobile Wallet Adapter, with Solflare first.
- **Events.** Each event shows:
  - its countdown;
  - its odds two ways, from the pm-AMM pool and implied by the branch perps, plus the gap between them;
  - a mini Fork chart and the event's impact on the asset.
- **Event.** The full Fork chart:
  - history, the fork at now, and both branches weighted by probability;
  - the impact gap;
  - drag to read both worlds' prices and your P&L in each;
  - a resolve animation in which the loser dissolves and the winner lands.

  The **world seam** splits the panel at P(YES). Swipe across it to move between worlds, with a haptic tick on each switch. The ticket is a spring bottom sheet tinted to the world you are in. It shows side, margin, leverage, and the outcome in each world: P&L at a target, the liquidation price, and "voided if the other world happens". The screen also has split/merge and "Buy odds" (a pm-AMM swap).
- **Reality.** Plain SOL, BTC and ETH perps, where winning worlds land.
- **Portfolio.** Balances and equity per world per event, positions with liquidation distance, landed positions, and the Land button.
- **Settings.** Theme (system, light or dark), wallet, notifications, network, a debug "Simulated" toggle, and verify links.
- **Notifications.** A periodic WorkManager check, plus a live check while the app is open. Examples: "Your YES world landed: +$12.40" or "NO world voided, your dollar is back".

The app supports predictive back, edge-to-edge insets, and both themes. It opts out of OEM forced dark (`forceDarkAllowed=false`). With "remove animations" turned on, motion becomes crossfades.

## Modules

- `core/` is plain Kotlin/JVM and needs no Android SDK. It contains:
  - `math/`: the pm-AMM (a line-for-line mirror of `programs/if_only/src/pmamm.rs`, using fdlibm `erfc`) and branch-perp math (`perp.rs` rounding).
  - `solana/`: Base58, PDAs with an ed25519 curve check, Borsh, legacy message compile, and an Anchor IDL client.
  - `program/`: account decoders and instruction builders for `if_only`, plus the program's error table.
  - `data/`: `Repository`, `ChainRepository` (devnet JSON-RPC), the relay/faucet API, and RPC.
  - `sim/`: `FakeRepository`, a full on-device simulation of the program over a deterministic background market. It includes ten-minute SOL events, so resolution and landing can be watched live.
  - `trade/`: the ticket preview, shared by the UI and the tests.
- `app/` is the Compose UI, wallets, and notifications.

## Build

You need JDK 21 and the Android SDK (platform 36, build-tools 36). `local.properties` must contain `sdk.dir`.

```bash
./gw.sh :core:test               # math, Borsh, IDL cross-check, SDK golden vectors, simulator
./gw.sh :app:testDebugUnitTest   # renders every screen to app/build/shots/*.png (Robolectric + Roborazzi)
./gw.sh :app:assembleDebug
./gw.sh :core:test -Pdevnet=true --tests '*DevnetSmoke*'                # live program: decoders, quote_swap vs our pm-AMM (exact), swap cut-off, trade/split/swap simulations
./gw.sh :core:test -Pdevnet=true --tests '*DevnetLand*'                 # v4 land_v2 paid to the wallet, simulated on a live resolved account
./gw.sh :core:test -Pdevnet=true --tests '*DevnetFlow*'                 # a fresh 0-SOL practice key: faucet (rent: false), then open_account_v2/split/trade_v2/swap/merge through the relayer
./gw.sh :app:testDebugUnitTest -Pdevnet=true --tests '*DevnetScreens*'  # screens rendered from a live devnet snapshot
```

The app reads devnet in one `getMultipleAccounts` call per refresh: config, oracles, Pyth updates, every event (ids from `config.next_event_id`), the owner's world account in each, the USDC account, and the owner's lamports. It never calls `getProgramAccounts`, which public devnet RPC throttles hard.

When no SDK is found, `settings.gradle.kts` leaves `:app` out, so `:core` still builds anywhere.

Gradle properties:

| Property | Default | What it sets |
|---|---|---|
| `-PapiBase=` | `https://ifonlymarkets.xyz` | Web app serving `/api/relay`, `/api/faucet` and `/api/rpc/devnet`. |
| `-PapiFallback=` | `https://iff-ten.vercel.app` | Used automatically when the primary doesn't resolve or answer. |
| `-Prpc=` | `{apiBase}/api/rpc/devnet` | Primary RPC (the site's proxy keeps the Helius key server-side). Then the fallback site's proxy, then public devnet. |
| `-PprogramId=` | the Anchor.toml devnet ID | Program ID. |
| `-Psource=sim` | `devnet` | Starts on the simulator. Settings has the same switch, labelled "Simulated", under Debug. |

## Wallets and fees

- **Program v3: a wallet with 0 SOL can do everything.**
  - `open_account_v2` and `land_v2` take the relayer as the rent `payer`, recorded as the account's `rent_payer`; `close_account` refunds the rent there.
  - The faucet is called with `rent: false`, so it sends no SOL.
  - Trades use `trade_v2` with a worst price: the program's fill at signing, ±75 bps for opens and ±100 bps for closes.
  - Odds swaps pay the ramped fee (`swapFeeAt`, 30 to 90 bps over the pool's life) and stop at least 300 s before an oracle event resolves.
- **Practice wallet:** a Keystore-sealed key, with the relayer as fee payer. Settings can show the key behind a warning (64-byte base58, which Solflare and Phantom import) and can restore one by paste (base58 or the web app's JSON array).
- **Phone wallets (Solflare, Phantom, Backpack over MWA):** also go through the relayer, as the web app does, so they never need SOL for fees.
  - The relayer is the fee payer and the wallet signs as owner (sign-only, built inside the session on a finalized blockhash). The relayer then co-signs and sends.
  - If no relayer answers, or the wallet won't sign for another fee payer, the app falls back to sign-and-send with the wallet paying its own fee.
  - Authorization uses chain `solana:devnet`.
  - A newly connected wallet with no USDC gets the faucet automatically.
  - The status pill reads "Approve in Solflare", then "Confirming on Solana". A rejection reads "Cancelled in Solflare. Nothing was sent."
- **Program v4:**
  - Liquidation distance follows the program's EMA curve: the premium EMA is advanced by dt/(dt+600 s), and a position is liquidatable when its equity on the curve at the EMA skew falls below maintenance.
  - Landings with no winning positions pass the owner's USDC account and are paid straight to the wallet ("Paid $x to your wallet").
  - Every trade is `trade_v2`; the legacy builder is gone.
  - Swaps ask for 600k compute units, the relay's cap.
- **Positions:** each card shows "If you close now: net", meaning the exit price with impact, less the fee, which is what Close pays. The mark P&L is shown underneath. Close takes two taps: "Close", then "Close for −$0.60?".
- **Landing:** "Land now" lands your own account. For the first 10 minutes after resolution only the owner can land; after that the keeper lands every account. Reality's price accounts go along read-only.
- **Margin (program v2):** checked at exit prices and against oracle equity minus closing impact. Liquidation is at the oracle price. Risk-increasing trades need a fresh feed (120 s) and at least $1 notional, so ETH is reduce-only while its devnet feed is stale. Oracle events stop odds swaps in the last quarter of the pool's life.
- **MWA identity:** `https://ifonlymarkets.xyz` with `icon-512.png` (checked: 200, image/png). Only a real rejection reads as "Cancelled"; timeouts and wallet errors say what happened.

## Screenshots

- `app/build/shots/devnet/devnet-*.png` come from live devnet only. The wallet shown is the practice key that `DevnetFlowTest` funded and traded with through the relayer.
- `app/build/shots/simulated/SIMULATED-*.png` are the on-device simulator, for layout review only. Their badge reads "Simulated" and their data is invented, so never use them publicly.

## API contract (served by the web app)

- `GET /api/relay` returns `{ feePayer }`.
- `POST /api/relay { tx }` takes a base64 legacy transaction with the relayer as fee payer, already signed by the owner. It returns `{ signature }`.
- `POST /api/faucet { owner }` mints 1,000 test USDC and returns `{ signature }`.

## Release

Signing uses `keys/ifonly-release.keystore` (alias `ifonly`) with its passwords in `keys/keystore.properties`. Both are gitignored and never committed; CI can use `IFONLY_KEYSTORE_PASSWORD` instead.

Run `./gw.sh :app:assembleRelease` to build `app/build/outputs/apk/release/app-release.apk`.

Release certificate SHA-256, for `/.well-known/assetlinks.json` (package `xyz.ifonly.app`):

    66:FA:08:56:97:61:C3:D6:5B:76:7C:16:8D:BD:13:76:78:1D:EF:7D:1A:F1:3A:14:B6:05:8F:B0:FC:43:64:BC

## Fonts

Mona Sans and JetBrains Mono load at runtime from Google Fonts through Play services (`ui-text-google-fonts`, the standard GMS certificates in `res/values/font_certs.xml`). The system sans shows until they arrive, or if Play services is missing. A bundled `res/font/mona_sans.ttf` takes precedence, because it carries the width axis for the Expanded display cut (width 125).
