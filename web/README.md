# If Only web app

The site at https://iff-ten.vercel.app: landing page, trading terminal, events, portfolio, World Vault, stats, docs, and the server routes behind them. See the [root README](../README.md) for what If Only is.

## Run

```bash
npm ci
npm run dev        # http://localhost:3000
```

It reads the live devnet program by default. `NEXT_PUBLIC_IFONLY_DATA=mock` switches to the built-in preview simulator, and the top bar says so.

Environment (names only; see `.env.example` and `../keeper/VERCEL-ENV.md`): `SOLANA_RPC_URL`, `IFONLY_PROGRAM_ID`, `NEXT_PUBLIC_IFONLY_PROGRAM_ID`, `IFONLY_USDC_MINT`, `RELAYER_SECRET_KEY`, `FAUCET_SECRET_KEY`, `IFONLY_FIRESTORE`, `GCP_PROJECT_ID`, `GCP_WIF_AUDIENCE`, and optionally `NEXT_PUBLIC_CANONICAL_URL` once the custom domain serves.

## Layout

| Path | What |
|---|---|
| `app/` | Pages and route handlers. Public API under `app/api/v1` (events, impact). |
| `app/api/relay`, `app/api/faucet` | Fee relayer (allowlisted user instructions only) and practice USDC faucet. |
| `app/api/indexer` | History from the keeper's Firestore indexer: premium series, activity, candles, stats, leaderboard, bots, the market makers' model. Contract: `INDEXER-CONTRACT.md`. |
| `app/api/facts` | Measured chain facts for "Why Solana": slot time, fees and compute of the program's recent transactions, upgrade authority. |
| `app/api/proposals` | Event proposals from `/events`, stored for review. |
| `components/fork` | The Fork chart (canvas): history, the fork, both worlds, resolution and landing. |
| `components/landing`, `components/pages`, `components/trade`, `components/docs` | Page sections. |
| `lib/data` | Chain decoders, derived views, the indexer client. |
| `lib/math` | pm-AMM and branch perp math, matching the program. |
| `lib/tx` | Instruction builders and the relayer client. |

## Checks

```bash
npx tsc --noEmit
npm run build
```

Screenshots and the live devnet flow: `node scripts/shots.mjs`, `node scripts/liveflow.mjs http://localhost:3000 8` (system Chrome through playwright-core).
