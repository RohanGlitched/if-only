# If Only indexer contract

This is what the web app expects from the keeper's indexer. The web side of the contract lives in `lib/data/indexer.ts` (types and browser client) and `lib/data/serverIndexer.ts` (server client). Keep all three in sync.

Accounts give the web app the present (balances, marks, pool reserves). The indexer gives it the past: branch premium history for the Fork chart, the activity feed, candles and revenue stats.

## Conventions

- **Times** are unix seconds (integers). Bucket times are the bucket's start.
- **Money** is US dollars as JSON numbers (`12.345678`), already divided by 1e6. Never send 6-decimal integers or strings.
- **Sizes** are whole asset units as numbers (1.5 = 1.5 SOL), already divided by 1e6. Signed: positive is long.
- **Prices** are dollars per whole asset unit.
- **Probabilities** are numbers from 0 to 1 (the program's ppm `p_yes` divided by 1e6).
- **World**: `0` = YES, `1` = NO. Reality is event `0` and only uses world `0`.
- **Addresses and signatures** are base58 strings.
- Arrays are sorted ascending by `t`, except `activity`, which is newest first.
- Every collection name starts with `iff_`.

## Transport

As built, there is no HTTP indexer service. The keeper's indexer (`iff/keeper/src/indexer.ts`, systemd `ifonly-indexer` on the GCP VM) writes every answer below **pre-aggregated into Firestore**. The web route `/api/indexer/*` (`app/api/indexer/[...path]/route.ts`) reads those documents through `lib/data/indexerFirestore.ts` and returns the response shapes below unchanged.
- **Auth.** On Vercel the route uses OIDC → Google STS workload identity federation (`GCP_WIF_AUDIENCE`). Locally it uses gcloud.
- **Switch.** The Firestore path is on when `IFONLY_FIRESTORE=1` or `GCP_WIF_AUDIENCE` is set and `IFONLY_INDEXER_URL` is unset.
- **HTTP indexer.** If `IFONLY_INDEXER_URL` is set, the route proxies `GET ${IFONLY_INDEXER_URL}/{route}?…` with an 8 second timeout, as before. An HTTP indexer must answer `200` with `content-type: application/json`. On error it answers a non-2xx status with `{ "error": "One plain sentence." }`.
- The browser never calls Firestore or the indexer directly.

Empty results are `200` with an empty array, not `404`.

### Firestore documents (project `project-5523359e-5941-4df4-998`, database `(default)`)

Each document holds the response JSON as a string in a `json` field, plus `n` (the item count) and `updatedAt` (unix seconds). The indexer flushes changed documents every ~3 s.

| Document | `json` holds | Route reads |
|---|---|---|
| `iff_activity/all` | `{ rows }`, newest 200 overall | `activity` with no filter |
| `iff_activity/event_{id}` | `{ rows }`, newest 200 of the event | `activity?event=` |
| `iff_activity/owner_{address}` | `{ rows }`, newest 200 of the wallet | `activity?owner=` (filtered by `event` if given) |
| `iff_premium/{eventId}_{utcDayStart}` | `{ points }` of that UTC day | `premium`, one doc per day in range, downsampled to 1,500 |
| `iff_candles/{eventId}_{world}_{market}_{interval}_{chunkStart}` | `{ candles }` | `candles`. Chunks: `1m` 1 day, `5m` 7 days, `1h` 60 days (chunk start = floor(t / size)·size). |
| `iff_stats/hourly_{chunkStart}` | `{ points }`, hourly buckets of a 30-day chunk | `stats?bucket=1h` |
| `iff_stats/daily` | `{ points }`, all daily buckets | `stats?bucket=1d` |
| `iff_event_stats/all` | `{ rows }` | `event-stats` |
| `iff_leaderboard/all` | `{ rows }`, top 200 by volume | `leaderboard` |
| `iff_bots/all` | `{ rows }` | `bots` |
| `iff_stats/summary` | `{ uniqueWallets, uniqueBots, uniquePeople, activeWallets24h, activePeople24h }` (also as plain fields) | merged into `stats` |
| `iff_model/{eventId}` | one event's fair-value model (below); plain fields `kind`, `pFair`, `updatedAt` | `model?event=` |
| `iff_model/all` | `{ rows }`, a summary row per open event | `model` with no `event` |
| `iff_predict/{eventId}` | one PREDICT pm-AMM twin market (below); plain fields `price`, `status`, `updatedAt` | `predict?event=` |
| `iff_predict/all` | `{ program, authority, authoritySol, authorityUsdc, faucetClaims, arbSpentTodayUsdc, rows }` | `predict` with no `event` |
| `iff_meta/indexer` | (plain fields) `updatedAt`, `processed`, `lastSig`, `lastSlot`, `lastSlotAt`, `events`, `activity`. Written at least once a minute. `lastSlot` is the newest program slot seen, keeper samples included. | `/api/health`: reachable, `updatedAt` within 5 min, `lastSlot` within ~750 slots of the RPC |

The per-row `iff_*/{…}_{t}` collections named under each endpoint below were the original plan. They are **not** written; the documents in this table replace them.

## Endpoints

### `GET /premium?event={id}&from={t}&to={t}`

Branch premium history for the Fork chart: spot and both world marks of the event's **headline market** (market index 0), plus pool odds.

```json
{ "points": [ { "t": 1796600040, "spot": 178.83, "cYes": 183.23, "cNo": 175.52, "pAmm": 0.4248 } ] }
```

| Field | Meaning |
|---|---|
| `t` | sample time |
| `spot` | oracle price of the headline asset at `t` |
| `cYes` | YES-world mark of market 0: `spot × (1 + skew_yes / skew_scale)` |
| `cNo` | NO-world mark of market 0: `spot × (1 + skew_no / skew_scale)` |
| `pAmm` | pm-AMM probability of YES at `t`: `Φ((y − x) / L_last)` |

- **Cadence:** one point every 60 s per open event, plus one point immediately after every `Traded` and `Swapped` in that event (the post-trade state). Keep sampling until the event resolves; write a final point at `resolve_ts`.
- **Window:** the web asks for at most 31 days. If the range holds more than 1,500 points, downsample evenly (keep the last point).
- **Source:** read the Event account (skews, pool reserves, `pool_l_last`) and the Oracle account price each minute. After a `Traded` event, `post_mark` and `oracle_price` give the new mark of that world directly; after a `Swapped` event, `p_yes / 1e6` is the new `pAmm`.
- **Firestore:** `iff_premium/{eventId}_{t}` with the fields above plus `eventId`. Index on `(eventId, t)`.

### `GET /activity?event={id}&owner={address}&limit={n}`

The activity feed. All parameters optional; `limit` defaults to 50, max 200. Newest first.

```json
{
  "rows": [
    {
      "sig": "5h3x...",
      "t": 1796621606,
      "kind": "trade",
      "eventId": 1,
      "owner": "7xKp...",
      "world": 0,
      "marketIdx": 0,
      "size": -3.8456,
      "price": 183.41,
      "notional": 705.32,
      "fee": 0.42,
      "pnl": null
    }
  ]
}
```

| `kind` | From program event | `world` | `marketIdx` | `size` | `price` | `notional` | `fee` | `pnl` |
|---|---|---|---|---|---|---|---|---|
| `trade` | `Traded` | `world` | `market_idx` | `size_delta / 1e6` | `fill_price / 1e6` | `notional / 1e6` | `fee / 1e6` | `realized_pnl / 1e6`, or `null` when 0 and the trade only adds |
| `swap` | `Swapped` | world paid in: `dir 0` → `1` (paid NO$), `dir 1` → `0` | `null` | `amount_in / 1e6` | `amount_out / amount_in` | `amount_in / 1e6` | `fee / 1e6` | `null` |
| `split` | `Split` | `null` | `null` | `usdc / 1e6` | `null` | `usdc / 1e6` | `0` | `null` |
| `merge` | `Merged` | `null` | `null` | `usdc / 1e6` | `null` | `usdc / 1e6` | `0` | `null` |
| `liquidate` | `Liquidated` | `world` | `null` | `notional_closed / 1e6` | `null` | `notional_closed / 1e6` | `penalty / 1e6` | `realized_pnl / 1e6` |
| `land` | `Landed` | `world` (the winner) | `null` | `bal_moved / 1e6` | `null` | `bal_moved / 1e6` | `fee / 1e6` | `realized_on_net / 1e6` |
| `resolve` | `Resolved` | `outcome` | `null` | `0` | `resolved_price / 1e6` | `0` | `0` | `null` |
| `create` | `EventCreated` | `null` | `null` | `alloc / 1e6` | `p_yes / 1e6` | `alloc / 1e6` | `0` | `null` |

- `owner` is the event's `owner` field; for `resolve` use `by`, for `create` use `creator`.
- `t` is the transaction block time (fall back to the event's `ts`).
- **Firestore:** `iff_activity/{sig}_{ix}` (one document per program event; `ix` is the event's position in the transaction's logs). Indexes on `(eventId, t desc)`, `(owner, t desc)` and `(t desc)`.

### `GET /candles?event={id}&world={0|1}&market={idx}&interval={1m|5m|1h}&from={t}&to={t}`

OHLC of one world's mark for one market, for the terminal's detailed chart.

```json
{ "candles": [ { "t": 1796599950, "o": 183.23, "h": 183.24, "l": 183.20, "c": 183.20, "v": 1250.5 } ] }
```

- `o/h/l/c` are the world mark (`post_mark` of `Traded`, and the 60 s premium samples for that market); `v` is the dollar notional traded in the bucket in that world and market (0 if none).
- Buckets with no samples are omitted.
- **Firestore:** `iff_candles/{eventId}_{world}_{marketIdx}_{interval}_{t}`.

### `GET /stats?bucket={1h|1d}&from={t}&to={t}`

Protocol-wide revenue and volume per bucket, for `/stats` and the landing page.

```json
{
  "points": [
    { "t": 1796515200, "feesYes": 1538.19, "feesNo": 1117.42, "feesReality": 820.02, "volume": 3904882.88, "trades": 1727, "wallets": 169 }
  ]
}
```

| Field | Meaning |
|---|---|
| `feesYes` | fees booked in YES worlds of open or resolved events (all events except 0): taker fees from `Traded` with `world = 0`, swap fees from `Swapped` paid in YES$ (`dir = 1`), landing fees from `Landed` with `world = 0` |
| `feesNo` | the same for NO worlds |
| `feesReality` | taker fees in event 0 |
| `volume` | trade notional plus swap `amount_in`, all events |
| `trades` | count of `Traded` plus `Swapped` |
| `wallets` | distinct `owner`s with any activity in the bucket |

The response also carries lifetime totals from `iff_stats/summary`, each wallet counted once across all events and buckets:

```json
{ "points": [ … ], "uniqueWallets": 19, "uniqueBots": 8, "uniquePeople": 11, "activeWallets24h": 14, "activePeople24h": 6 }
```

- `uniqueWallets` = distinct owners that ever split, merged, swapped, traded, were liquidated or landed. `uniqueBots` are the ones in `iff_bots`; `uniquePeople = uniqueWallets − uniqueBots`.
- **Never sum `wallets` across buckets, or `n_accounts` across events**: the same wallet appears in many. Use `uniqueWallets` for "traders". A per-event account count is "event accounts", not wallets.
- The fields are absent (not 0) until the indexer has written the summary once.

Fees are the full fee (before the 70/20/10 vault/protocol/creator split). The web computes the split and the expected revenue `p·feesYes + (1 − p)·feesNo` itself.

- **Firestore:** `iff_stats_hourly/{t}` and `iff_stats_daily/{t}` (UTC buckets). Update on every indexed program event.

### `GET /event-stats`

One row per event, lifetime totals.

```json
{ "rows": [ { "eventId": 1, "feesYes": 16178.05, "feesNo": 21269.66, "volume": 61188284.81, "trades": 4210, "traders": 311, "creator": "Crtr..." } ] }
```

- `feesYes` / `feesNo` should match the Event account's `fees_total[0]` / `fees_total[1]` divided by 1e6; read them from the account when in doubt.
- `traders` is distinct owners with a `Traded`, `Swapped`, `Split` or `Merged` in the event.
- **Firestore:** `iff_event_stats/{eventId}`.

### `GET /leaderboard?limit={n}` (added)

Wallet leaderboard, lifetime. `limit` defaults to 100, max 200. Sorted by volume.

```json
{ "rows": [ { "owner": "9h6W…", "name": "Bridge arb bot", "bot": true, "volume": 12406.54, "trades": 9, "fees": 11.18, "pnl": -3.2, "liquidations": 0, "lands": 1, "events": 6, "lastT": 1796624547 } ] }
```

- `volume` is trade notional plus swap `amount_in`. `trades` counts trades plus swaps. `fees` is fees paid.
- `pnl` is realised pnl from trades, liquidations (after the penalty) and landing nets. It does not include open uPnL.
- `events` is the number of distinct events the wallet touched.
- `bot` and `name` come from `iff_bots`. **Bots are automated wallets run by the team. The UI must label them as bots and should offer a "hide bots" filter.**

### `GET /bots` (added)

```json
{ "rows": [ { "address": "7eXp…", "name": "Atlas MM bot", "style": "mm", "blurb": "Market maker: small two-sided swaps and branch quotes.", "bot": true } ] }
```

### `GET /model?event={id}` (added)

The fair-value model the market-making bots quote toward (`keeper/src/model`, written by `ifonly-bots` about once a minute per open event). Use it to show **where each number comes from**. Without `event`, returns `{ rows }` with one summary row per open event (`eventId`, `question`, `kind`, `model`, `pFair`, `pAmm`, `gapPts`, `pPerp`, `headline`, `updatedAt`). With `event`, returns `{ "model": <doc> | null }` (`null` for Reality, delisted or closed events and before the first write).

```json
{
  "model": {
    "eventId": 13, "question": "Will ETH be at or above $1,489 at 08:00 UTC?", "kind": "oracle",
    "model": "lognormal digital + bivariate lognormal conditional expectations (zero drift)",
    "status": "open", "updatedAt": 1796630000,
    "inputs": {
      "spot": { "ETH": 1492.31, "SOL": 61.95 }, "spotSource": "Pyth price feeds as stored in the program's Oracle accounts …",
      "timeLeftS": 1383, "resolveTs": 1796630400,
      "condition": { "asset": "ETH", "cmp": ">=", "threshold": 1489, "d2": 0.349, "sigmaSqrtT": 0.0063 },
      "vol": { "window": "last 6 hours of 1-minute bars", "interval": "1m", "lookbackH": 6, "n": 359,
               "annualised": { "SOL": 1.0075, "BTC": 0.9545, "ETH": 0.9526 },
               "corr": { "SOL-BTC": 0.836, "SOL-ETH": 0.863, "BTC-ETH": 0.894 },
               "source": "https://api.binance.com/api/v3/klines?symbol={SOLUSDT,BTCUSDT,ETHUSDT}&interval=1m&limit=361", "fetchedAt": 1796629990 }
    },
    "outputs": {
      "pFair": 0.6365,
      "markets": [ { "m": 0, "asset": "ETH", "spot": 1492.31, "cYes": 1497.86, "cNo": 1482.60, "impactUsd": 15.26, "impactPct": 1.022,
                     "piYes": 0.00372, "piNo": -0.00651, "rho": 1, "vol": 0.9526,
                     "targetSkew": [62868, -110019], "targetPremium": [0.00372, -0.00651],
                     "premium": [0.01525, -0.01828], "skewUsd": [3854.1, 4619.5], "pPerp": 0.5452 } ],
      "headline": { "asset": "ETH", "impactUsd": 15.26, "impactPct": 1.022 }
    },
    "target": { "pPool": 0.6365, "note": "…" },
    "live": { "pAmm": 0.5639, "gapPts": -7.26, "pPerp": 0.5452, "pPerpNote": "…" }
  }
}
```

| Field | Meaning |
|---|---|
| `kind` | `oracle` (price-threshold event) or `macro` (Fed, CPI) |
| `inputs.spot` | the program's Pyth oracle prices used, per asset |
| `inputs.condition` | oracle events: condition asset, comparison, threshold, `d2 = (ln(S/K) − σ²τ/2)/(σ√τ)` and `σ√τ` |
| `inputs.vol` | oracle events: realised vol (annualised) and correlations, the kline window, sample size, the exact Binance URL and fetch time |
| `inputs.reference` | macro events: `pYes`, `sides` (e.g. `hike`/`hold`/`cut`), `match` (how the venue question maps to ours), `method`, and `venues[]` with `venue`, `api` (the URL fetched), `page` (human page), `question`, `pYes`, `buckets[]` (`id`, `title`, `bid`, `ask`, `mid`, `side`) and `fetchedAt` |
| `inputs.historical` | macro events: the reactions dataset (`keeper/src/model/data/macro-reactions.json`), window (announcement → +2 h), prior sd of the shrinkage, sources, the YES/NO outcome split, and per asset id `buckets` (`n`, `mean`, `sd`, `se`, `shrunk`, `dates`) and `mYes`, `mNo`, `delta` |
| `outputs.pFair` | model probability of YES. Oracle: lognormal digital `Φ(d2)`. Macro: the reference odds |
| `outputs.markets[].cYes` / `cNo` | model branch prices. Oracle: `E[X_T | cond]`, `E[X_T | not cond]` (bivariate lognormal, realised ρ and σ). Macro: `S·(1 + (1−p)·Δ)` and `S·(1 − p·Δ)`, `Δ = mYes − mNo` from history |
| `impactUsd` / `impactPct` | `cYes − cNo`, in dollars and percent of spot |
| `piYes` / `piNo` | model premia `C/S − 1`; `targetPremium` is the same after the program's premium cap; `targetSkew` is the skew (asset units ×1e6) the bots aim for |
| `premium`, `skewUsd`, `pPerp` | the live branch book: current premia per world, skew notional per world, and perp-implied odds. **`pPerp` is null when either world has under $250 of skew, the premia share a sign, or they differ by under 0.15%** (show "Not priced yet") |
| `target.pPool` | pool odds the bots trade toward: `pFair` inside the program's 1%–99% band |
| `live.pAmm`, `live.gapPts` | current pool odds and `(pAmm − pFair)·100` |

**What to show (suggested):** on each event page a "Model" panel: model odds next to pool odds, the inputs that produced them (spot vs threshold, σ, time left, ρ for oracle events; venue odds with links and fetch time for macro events; `n` and dates per outcome for the historical moves), and `cYes`/`cNo`/impact per market labelled "model". Label bot-made activity as such; the bots trade toward this model.

### `GET /predict?event={id}` (added)

The event's twin market on PREDICT's deployed pm-AMM program (`GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`, devnet, mock USDC `3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ`), written every 90 s by `ifonly-predict` (`keeper/src/predict.ts`). Always read from Firestore (the HTTP indexer does not serve it). With `event`, returns `{ "twin": <row> | null }` (`null` for events without a twin). Without `event`, returns the `iff_predict/all` summary with one row per twin. Twins: `deployments/devnet.json` `predictTwins`.

| Field | Meaning |
|---|---|
| `eventId`, `market`, `marketId` | If Only event id; the twin's Market PDA and numeric market id (`7700000000000 + eventId`) |
| `yesMint`, `noMint`, `authority`, `program` | the twin's outcome mints, its market authority (the key that resolves it) and PREDICT's program id |
| `name`, `endTs` | the twin's question (the event's) and end time (the event's `closeTs`) |
| `status` | `awaiting liquidity` (no deposit yet: `price` is null), `open`, `closed` (past `endTs`, not resolved yet), `resolved`, or `missing` |
| `price` | YES price in [0, 1] now: reserves rescaled to the decayed `L_eff = L₀·√(T−t)` as the program does (PREDICT's `marketState`); 1 or 0 once resolved |
| `winner` | `yes`, `no` or null |
| `reserves.yes`, `reserves.no`, `lEff` | curve reserves (mUSDC) and effective liquidity (raw units) at now |
| `poolValueUsdc`, `lpDepositedUsdc` | pool value `L_eff·φ(Φ⁻¹(P))` and the keeper's deposited liquidity, mUSDC |
| `initialPriceBps` | seed price (the model's fair odds at creation, inside 100..9900) |
| `volumeUsdc`, `trades`, `outsideTrades`, `lastTradeTs` | USDC leg of every swap on the twin since creation; trades by wallets other than the keeper's authority |
| `modelFair`, `ifOnlyOdds`, `gapPts` | the model's `pFair`, If Only's pool odds (`iff_model` `live.pAmm`), and `(price − modelFair)·100` |
| `lastArbSig`, `lastArbTs` | the keeper's last swap toward the model (only when the gap is over PREDICT's 2% fee; at most 40 mUSDC a swap, 300 a day) |
| `resolveSig` | the twin's resolution transaction, sent once the If Only event resolves, with the same outcome |
| `appUrl`, `explorerUrl` | the market on PREDICT's reference app (`/market/<marketId>`) and on Solana Explorer |
| `updatedAt` | unix seconds of the write |

**What to show (suggested):** "PREDICT pm-AMM: X%" next to the pool and model odds, linked to `explorerUrl`; hide it while `price` is null.

## Which program events feed what

| Program event | premium | activity | candles | stats | event-stats |
|---|---|---|---|---|---|
| `Traded` | post-trade point | yes | yes | fees, volume, trades, wallets | yes |
| `Swapped` | post-swap point | yes | | fees, volume, trades, wallets | yes |
| `Split` / `Merged` | | yes | | wallets | traders |
| `Liquidated` | | yes | | wallets | |
| `Landed` | | yes | | landing fee, wallets | |
| `Resolved` | final point | yes | | | |
| `EventCreated` | first point | yes | | | creates the row |
| `PricePosted` | (spot source) | | | | |

Parse events from transaction logs with the IDL at `iff/sdk/idl/if_only.json` (Anchor `EventParser`). Index every transaction that mentions the program id, including ones signed by the relayer as fee payer.

## Freshness

- The terminal polls `premium` once a minute and `activity` every few seconds. Aim for under 5 s from block time to visibility.
- If the indexer falls behind, keep answering with what you have; the web app shows live account data alongside.
