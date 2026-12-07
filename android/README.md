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
- **Settings.** Theme (system, light or dark), wallet, notifications, network (simulated or live devnet program), and verify links.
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
```

When no SDK is found, `settings.gradle.kts` leaves `:app` out, so `:core` still builds anywhere.

Gradle properties:

| Property | Default | What it sets |
|---|---|---|
| `-Prpc=` | `https://api.devnet.solana.com` | RPC URL. Use a Helius devnet URL for production. |
| `-PapiBase=` | `https://ifonlymarkets.xyz` | Web app serving `/api/relay` and `/api/faucet`. |
| `-PprogramId=` | the Anchor.toml devnet ID | Program ID. |
| `-Psource=devnet` | `sim` | Starts on the live program instead of the simulator. Users can switch in Settings. |

## API contract (served by the web app)

- `GET /api/relay` returns `{ feePayer }`.
- `POST /api/relay { tx }` takes a base64 legacy transaction with the relayer as fee payer, already signed by the owner. It returns `{ signature }`.
- `POST /api/faucet { owner }` mints 1,000 test USDC and returns `{ signature }`.

## Release

Signing uses `keys/ifonly-release.keystore` (alias `ifonly`) and `IFONLY_KEYSTORE_PASSWORD`. Keys are never committed. Publish `/.well-known/assetlinks.json` with the release certificate's SHA-256 so `https://ifonlymarkets.xyz/trade/{id}` opens the app.

## Fonts

Drop `MonaSans[wdth,wght].ttf` into `app/src/main/res/font/mona_sans.ttf` (OFL, github.com/github/mona-sans), and optionally `jetbrains_mono.ttf`. The theme picks them up at runtime: display text uses width 125 at weight 600. Without them, the system sans stands in.
