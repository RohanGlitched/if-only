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

The web server calls `${IFONLY_INDEXER_URL}` (no trailing slash) with plain `GET` requests and an 8 second timeout. Answer `200` with `content-type: application/json`. On error, answer a non-2xx status with `{ "error": "One plain sentence." }`. The browser never calls the indexer directly; it goes through `/api/indexer/*` on the web app.

Empty results are `200` with an empty array, not `404`.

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
