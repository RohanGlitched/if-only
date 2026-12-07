# Vercel environment for the web app (`iff/web`, Vercel project `iff`)

This file lists names only. All secret values are already in `iff/web/.env.local`, which is gitignored. Copy them from there into Vercel (Production and Preview). Never commit them.

| Name | Secret | Value comes from |
|---|---|---|
| `SOLANA_RPC_URL` | yes | Helius devnet RPC: `https://devnet.helius-rpc.com/?api-key=…`. The key is in `hackathons/25-colosseum-worlds-fair/.env.helius`, after the text `Helius_API_Key`. |
| `RELAYER_SECRET_KEY` | yes | `iff/keys/relayer.json` (JSON byte array). Address `BZdSF6gtBiopkracGsQdyvPsbcyQXBE9ngbi4VqM3cU4`, funded with 0.75 devnet SOL. It pays fees for `/api/relay`, plus ATA rent and the practice-wallet SOL top-up for `/api/faucet`. |
| `FAUCET_SECRET_KEY` | yes | `iff/keys/faucet.json` (JSON byte array). Address `4Rd7rr9T1HFw6Q7UK7w5StiPKfuuBdUES8W2Y7ZMbLFB`. It is the test-USDC mint authority and has no program role: it is not the keeper, the admin or the relayer, and it holds no SOL. The faucet only signs `mint_to` with it; the relayer pays. The keeper and bots on the VM mint their top-ups with the same key (`FAUCET_KEYPAIR`). |
| `IFONLY_PROGRAM_ID` | no | `HnUBnTfGvLezvU7VgsZu9y6bb3yhzK8CaMWrCkwh8ngt` (`deployments/devnet.json` → `programId`) |
| `NEXT_PUBLIC_IFONLY_PROGRAM_ID` | no | same as above |
| `IFONLY_USDC_MINT` | no | `ACSyQ1j6MWxKKt37e1rt8yY97XR9bk8v3rZDgirFwC76` (`deployments/devnet.json` → `usdcMint`) |
| `NEXT_PUBLIC_IFONLY_DATA` | no | `chain` |
| `NEXT_PUBLIC_SOLANA_CLUSTER` | no | `devnet` |
| `NEXT_PUBLIC_SITE_URL` | no | the production URL |
| `IFONLY_FIRESTORE` | no | `1`. This makes `/api/indexer/*` read the keeper's Firestore documents directly. |
| `GCP_WIF_AUDIENCE` | no | `//iam.googleapis.com/projects/194851097912/locations/global/workloadIdentityPools/vercel/providers/vercel` |
| `GCP_PROJECT_ID` | no | `project-5523359e-5941-4df4-998` |
| `IFONLY_INDEXER_URL` | — | **Leave unset.** There is no HTTP indexer. If it is set, the route proxies to it instead of reading Firestore. |

## Relayer SOL policy
These values are `RELAYER_POLICY` in `web/lib/server/env.ts`.
- **Rent for practice wallets.** `/api/faucet` sends a nearly empty practice wallet 0.012 SOL for account rent. It only does this while the relayer keeps at least 0.1 SOL afterwards.
  - Below that, the faucet still mints. Its answer then carries a polite `notice` that the rent top-up was skipped.
- **Fees.** `/api/relay` keeps paying fees down to a 0.05 SOL reserve.
  - Below it, both routes answer `503` with a polite message saying sponsored transactions are paused for now.
- **Monitoring.** `/api/health` reports both balances.
  - `relayer.sol` and `relayer.status`: `ok`, `low` (rent top-ups paused) or `paused`.
  - `keeper.sol`, flagged below 0.1 SOL.
- **Refill.** Top up the relayer from the admin key with `solana transfer` on devnet.

## Vercel project settings
- **OIDC federation must be on** (Settings → Security → Secure backend access with OIDC federation, issuer mode "Team").
  - `/api/indexer/*` reads the request's `x-vercel-oidc-token`, or `VERCEL_OIDC_TOKEN`, and exchanges it at Google STS.
  - The prod, preview and dev principals of project `iff` already have `roles/datastore.user`.
- No service-account key is needed.

## Checks after deploy
- `GET /api/health` should return `ok: true`. Check these fields:
  - `faucet.mint_authority: true` and `faucet.separate_from_keeper: true`;
  - `indexer.mode: "firestore"`, `reachable: true` and `fresh: true`, with a small `slot_lag`;
  - `listing.flagship` = `[8, 9]` and `listing.delisted` = `[2, 3, 6]`.
- `GET /api/indexer/activity?limit=5` should return rows with headers `x-ifonly-data: live` and `x-ifonly-indexer: firestore`.
- `GET /api/indexer/premium?event=8` should return the Fed flagship's fork points.
- `GET /api/relay` should return `feePayer = BZdSF6…`.
