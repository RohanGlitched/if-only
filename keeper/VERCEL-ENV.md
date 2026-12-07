# Vercel environment for the web app (`iff/web`, Vercel project `iff`)

This file lists names only. All secret values are already in `iff/web/.env.local`, which is gitignored. Copy them from there into Vercel (Production and Preview). Never commit them.

| Name | Secret | Value comes from |
|---|---|---|
| `SOLANA_RPC_URL` | yes | Helius devnet RPC: `https://devnet.helius-rpc.com/?api-key=…`. The key is in `hackathons/25-colosseum-worlds-fair/.env.helius`, after the text `Helius_API_Key`. |
| `RELAYER_SECRET_KEY` | yes | `iff/keys/relayer.json` (JSON byte array). Address `BZdSF6gtBiopkracGsQdyvPsbcyQXBE9ngbi4VqM3cU4`, funded with 0.75 devnet SOL. It pays fees for `/api/relay`, plus ATA rent and the practice-wallet SOL top-up for `/api/faucet`. |
| `FAUCET_SECRET_KEY` | yes | `iff/keys/keeper.json` (JSON byte array). This is the test-USDC mint authority, which is also the program keeper `DT941UMupSuG5HaEVdo8T5o7nZCTGtsiTy5hmgBhgSjF`. The faucet only mints with it; the relayer pays. |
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

## Vercel project settings
- **OIDC federation must be on** (Settings → Security → Secure backend access with OIDC federation, issuer mode "Team").
  - `/api/indexer/*` reads the request's `x-vercel-oidc-token`, or `VERCEL_OIDC_TOKEN`, and exchanges it at Google STS.
  - The prod, preview and dev principals of project `iff` already have `roles/datastore.user`.
- No service-account key is needed.

## Checks after deploy
- `GET /api/indexer/activity?limit=5` should return rows with header `x-ifonly-data: live`.
- `GET /api/indexer/premium?event=8` should return the Fed flagship's fork points.
- `GET /api/relay` should return `feePayer = BZdSF6…`.
