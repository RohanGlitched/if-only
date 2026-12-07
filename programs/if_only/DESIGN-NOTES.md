# If Only program: design notes

This file records where the program departs from `PROGRAM-SPEC.md`, or makes a choice the spec left open.
The rule throughout was the simplest choice that keeps funds conserved.

## The invariant

For every event and every live world `w` (both worlds while open, only the winner once resolved):

```
escrow USDC == Σ acct.bal[w] + vault_bal[w] + protocol_bal[w] + creator_bal[w] + pool reserve[w]
```

Every instruction does one of two things:
- It moves value between two ledger entries of the same world of the same event, for example a fee, realised pnl, a swap leg or a decay release.
- It moves USDC between token accounts and changes the matching ledger entries by the same amount: split, merge, allocate, reclaim, land, land_vault and the claims.

`event.total_split` mirrors the escrow token balance at all times.

**Post-conditions (v2).** Every handler that moves ledgers snapshots the ledger total of each world it touches (event ledgers, pool reserve and the accounts involved) and requires the change to equal the change of `total_split`. Every handler that moves USDC reloads the program token account and requires its balance change to equal the ledger change. The check uses deltas, so a donation to an escrow cannot block anything. Every u64 → i64 conversion goes through `i64::try_from`, so an amount ≥ 2^63 is an `Overflow` error rather than a negative number.
Aggregates are kept exact with stored deltas: `skew == Σ size` and `entry_sum == Σ size·entry`.
The tests check all of this after every step of a seeded 240-step fuzz. They also check the global identity `Σ escrows + vault_usdc == minted − held in wallets`.

**Ledger signs.**
- `vault_bal` never goes negative, because profit payouts are capped at what the world vault holds and the shortfall is emitted as `haircut`.
- Bad debt is absorbed by the world vault, up to what it holds, once the account has no positions left in that world. At landing, a negative balance of an account that still has positions moves to Reality with them (see Landing).
- A trader balance can be negative only as residual, uncollectable debt after the world vault is empty. That account cannot withdraw, because every outflow checks `bal ≥ amount`.

## Deviations and choices

**Naming and layout**
- The program is `if_only` (brand "If Only") and the IDL is `sdk/idl/if_only.json`.
- `Oracle` is zero-copy (`AccountLoader`). Deserialising the 128-sample history with Borsh overflowed the 4 KB SBF stack frame. Its fields are ordered so the C layout has no padding (bytemuck `Pod` enforces this at compile time), so Anchor's TS coder decodes it like any other account.
- `pool_l0` is stored as a plain `f64`, not as u64 bits. `pool_l_last` (the L after the last decay step) is added.
- Strings are fixed byte arrays (`question [u8;160]`, `source_url [u8;96]`, `symbol [u8;8]`). Use `decodeText()` in the SDK.

**Tokens**
- Collateral goes through `token_interface` with `transfer_checked`, so Token-2022 works. The devnet test USDC is a Token-2022 mint with on-mint metadata ("If Only test USDC", symbol USDC).
- `config.token_program` pins the token program.
- Every program token account (`vault_usdc`, the escrows) has the config PDA as its authority.

**Prices**
- Instructions that need prices take them as remaining accounts: `[oracle PDA (writable), Pyth account]` for each market of the event, in market order. `IfOnlyClient.priceAccounts(event)` builds the list.
- Oracle accounts are recognised by owner, discriminator and `asset_id`. Only `init_oracle` can create them, as one PDA per asset.
- `source` is 0 for Pyth and 1 for manual. `post_price` (keeper or admin) works only on manual oracles, and only while `config.allow_manual_oracle` is set. It is off on devnet.
- **Two staleness limits (v2).** `max_staleness` (600 s on devnet) applies to every price read, so risk-reducing trades and liquidations keep working. Risk-increasing actions also need the price of the market they add risk in to be at most `staleness_risk` old (default 120 s, `set_guards`) with conf/price ≤ `conf_bps` (default 2%). These actions are opening or adding to a position, and a merge or swap out of a world that holds positions; for those two, every market with a position counts. On devnet the sponsored ETH feed is often 120–170 s old, so while it is stale, ETH branch markets are effectively reduce-only.
- Oracles may be passed read-only. The program then uses the newer of the cache and the Pyth account without writing, so trades do not have to write-lock the shared Oracle PDAs.
- **Staleness on devnet is set to 600 s.** The sponsored devnet PriceUpdateV2 accounts lag: ETH was 3–5 minutes old in repeated checks and BTC up to ~90 s. At 120 s, ETH trades would fail most of the time. The keeper can push fresher Full-verified updates into its own Pyth price-feed shard and point oracles at them with `set_oracle`. After that, `set_params` can set `max_staleness` back to 120.
- **Resolution (v2).** `resolve_oracle` takes an optional remaining account: any Full-verified PriceUpdateV2 for the condition feed, owned by the Pyth receiver, with `prev_publish_time < resolve_ts ≤ publish_time`. Only one Pyth update meets that rule (the first at or after `resolve_ts`), so nobody can choose the resolution price. Posting it needs that update from Hermes, and Hermes now requires an API key.
- Without that account, it falls back to the oracle history: the earliest sample with `resolve_ts ≤ ts ≤ resolve_ts + 300`. The keeper calls `sample` every ~10 s. This fallback still leaves whoever samples first a few seconds of choice, so it is the weaker path.
- If no sample exists, the admin may `resolve_manual` an oracle event, but only once `resolve_ts + 3600` has passed.
- With 5 s minimum spacing and a 10 s keeper, the 128-sample ring covers about 20 minutes, so resolve promptly.

**Margin**
- Reality uses its own margins, `im_bps_reality` = 500 and `mm_bps_reality` = 250 (20x), in line with "20x after landing". Event worlds use `im_bps` = 1000 and `mm_bps` = 500 (10x).
- The IM check and the vault guard apply only to trades that are not risk-reducing. A trade is risk-reducing when `|new| ≤ |old|` and the sign does not change.
- The premium cap rejects a trade only if `|new skew|` is above the cap and larger than `|old skew|`, so trades that reduce imbalance always pass. Liquidations ignore the cap.
- **Margin (v2).** Positions are valued two ways:
  - exit: the fill price for closing the full size now, `fill(S, skew, −size)`;
  - oracle: `S`, with the closing impact `Σ notional·|size|/(2·skew_scale)`.
- The initial-margin test (risk-increasing trades, merges, swaps out of a world) requires `exit equity ≥ IM` and `oracle equity − impact ≥ IM`, with IM on the oracle notional. A position bought into its own premium therefore needs real margin; there is no unrealisable "phantom" equity to withdraw. Large positions relative to the skew scale get less leverage, Synthetix-style.
- Liquidation: `oracle equity < MM + impact`. This does not depend on skew, so a second account cannot trade someone into liquidation.
- The vault guard values the traders' aggregate at the price that closes the whole net skew, `S·(1 + skew/(2·skew_scale))`.
- Risk-increasing trades need a notional of at least $1. The fee of a risk-reducing trade is capped at the remaining balance.

**Event lifecycle**
- After `close_ts` but before resolution:
  - Only risk-reducing trades are allowed.
  - Swaps stop.
  - Split, merge and liquidation keep working.
- A resolved event that has not landed:
  - Accepts only risk-reducing trades in the winning world.
  - Split and merge touch the winning world only.
  - Liquidation works in the winning world only.
  - The losing world is void, and its trades, liquidations and swaps are rejected.
- `open_account` works only on open events and Reality. Liquidators and the `land` crank create accounts with `init_if_needed`.
- **`n_open` (v2)** counts accounts from the first time they hold something: a split, or a liquidation reward. A new account starts `idle` and is not counted. Accounts created before v2 have `idle = false` and were already counted. `close_account` lets the owner close an empty or landed account and refunds its rent. The keeper lands every counted account (`getProgramAccounts`, memcmp `event_id` at offset 42), then calls `land_vault`.
- **Swap cut-off (v2).** For oracle events, swaps stop at `min(close_ts, resolve_ts − clamp(life/4, 60 s, 2 h))`, where life is `resolve_ts − pool_t0`. That is when the pool's odds lag the oracle the most. Manual events keep `close_ts`. The SDK exposes the same rule as `swapCutoff(event)`.
- **Condition-asset markets (v2).** An oracle event cannot list a branch market on its own condition asset (`CondAssetMarket`): a YES-world long bought below the threshold would be a free option. Events created before v2 can still have such a market. For those, while the event is open, fills in that market are clamped to the world's side of the threshold.

**pm-AMM**
- Before each swap, decay runs first, then the fee is taken from the input, and only the remainder enters the curve. The fee is split into the input world's ledgers.
- The output is rounded down, so the pool always keeps at least what the curve says.
- The Newton solvers allow up to 60 iterations with a bisection safeguard, instead of 20. They converge in about 5–8 iterations in practice, and the safeguard makes them robust near p ≈ 0 or 1.
- `quote_swap(dir, amount_in)` is an added read-only instruction that returns `SwapQuote` as return data.
- `p0` is 6dp (500_000 = 50%) and must be within 1%–99%. `l0` is in USD 6dp. The seeded reserves must fit inside `alloc`.

**Liquidation**
- Every position in the world is closed at fill prices (skew premium included). A close that would push |skew| past the premium cap is cut to what fits (a partial liquidation), unless the account's oracle equity is already negative. If nothing fits, the call fails with `LiquidationCapped`.
- A liquidator account that has already landed gets no reward, and its share stays with the world vault.
- The penalty is `liq_penalty_bps` × the notional closed, capped at the account's remaining balance.
- `liq_caller_pct` (20%) of the penalty goes to the caller as conditional dollars of the same world in the caller's own `WorldAccount` for that event. The rest goes to the world vault.
- Self-liquidation is rejected.

**Landing**
- `land` moves the winning world's balance, minus a 2 bps land fee that goes into the event's ledgers, to the owner's Reality account.
- Positions keep their entry price and net into the Reality position with `apply_fill(q = size, price = entry)`. Netting opposite positions realises pnl against Reality's vault.
- The event market's skew/OI/entry_sum drop and Reality's rise by the same position delta.
- **Landing (v2).**
  - Only the owner can land in the first 10 minutes after resolution; anyone can after that.
  - An account with no winning positions and a balance ≤ 0 lands without a Reality account: residual debt is absorbed by the event vault, and no profits are kept.
  - Otherwise the balance is settled first. A positive balance moves, minus the fee. A negative balance moves to the Reality account as debt, and Reality's escrow pays the event the same amount.
  - Then the positions move.
  - Reality's premium cap must hold for every touched market. Reality's vault guard must hold too, counting the event vault that is about to land: `re.vault_bal + e.vault_bal[w] ≥ traders_upnl(re)`. Both checks lapse 24 h after resolution, so landing cannot stall forever.
  - Reality's price accounts are passed as remaining accounts when positions move.
- `land_vault` moves the event escrow, minus unclaimed creator fees, into Reality: protocol fees to `reality.protocol_bal` and the rest to `reality.vault_bal`.
  - **Creator fees stay in the event escrow** and are claimed with `claim_fees(event)`. Reality has a single `creator_bal`, so moving them there would lose per-creator attribution.
- `claim_fees(event)` works on any resolved, landed or Reality event:
  - `config.protocol` claims `protocol_bal[winner]`.
  - `event.creator` claims `creator_bal[winner]`.
  - Protocol fees from landed events are claimed from Reality.

**Vault (LP)**
- Share price is book value: `(free_usdc + allocated + pending_pnl) / total_shares`. Withdrawals are limited to `free_usdc`.
  - **`pending_pnl` (v2)**: at resolution, the event's expected vault pnl (`vault_bal[winner] − vault_alloc`) joins the book. land_vault replaces it with the realised pnl. This narrows the window in which an LP can exit before a known loss, or enter before a known gain, to the time between `resolve_ts` and the resolution transaction.
  - Deposits are refused when shares exist but book value is 0. Shares are locked for an hour after each deposit. Reality's open trader pnl is still not marked into the book.
- `allocated` changes when value is realised:
  - Allocation into an event raises it by the amount allocated.
  - `land_vault` adds the event's realised vault pnl (`vault_credit − event.vault_alloc`).
  - `vault_reclaim` lowers it by the reclaimed book cost.
- Two admin instructions were added:
  - `vault_allocate(amount)` adds liquidity to an event: both worlds if open, the winner otherwise.
  - `vault_reclaim(amount)` pulls it back, subject to the vault guard. Price accounts are required.
- `fees_earned_yes/no` are updated at `land_vault`, so trades do not write-lock the Vault account.

**Permissionless events**
- **v2.**
  - The **admin** creates any event, funded by the vault, with no bond, and `p0` within 2%–98%.
  - The **keeper** creates oracle events only, within limits the admin sets (`set_guards`):
    - vault allocation ≤ `max_alloc_keeper` (default 60,000 USDC);
    - `resolve_ts` within 2 days;
    - `p0` within 25%–75% (the keeper's fair-value seed);
    - threshold within 0.5% of the cached oracle price. The condition asset's Oracle is remaining account 0.
  - **Anyone else** funds the event themselves:
    - They pay `bond_usdc` and the whole `alloc` from their own USDC (alloc ≤ `max_alloc_public`; 0 disables public events, as on devnet now). The vault puts in nothing.
    - `creator_funded` is set, and land_vault pays the vault-role ledger to `creator_bal`, which the creator claims with `claim_fees`.
    - The vault cannot allocate to or reclaim from such an event.
    - `p0` must be within 10%–90%.
  - Manual events need an allowed resolver: the admin, the keeper or `config.resolver_allow`.
  - The admin may resolve a manual event 24 h after `resolve_ts` if its resolver has not.
  - `source_url` must be empty or https.
  - `resolve_ts` ≤ now + 90 days and `resolve_ts − close_ts` ≤ 7 days.
- Bonds can be claimed 24 h after resolution. Until then, and while the event is open, the admin can `slash_bond` it into the vault's free USDC.

**Admin**
- `init_config` can be called by whoever runs it first. This is fine for a devnet deployment that we bootstrap ourselves.
- `set_params` takes the full parameter set, including `paused`. Pausing blocks new risk (risk-increasing trades, swaps and event creation) but never risk reduction.
- `set_guards` (v2) sets the fields carved out of Config's padding: `max_staleness_risk`, `max_conf_bps`, `max_alloc_keeper` and `resolver_allow`. Zero means the default.
- v2 kept every account size: new fields use the old `padding` bytes, and zero means "old behaviour or default". New error codes are appended after `WrongTokenProgram`.
- Admin powers have no timelock: `set_params`, `set_oracle`, the admin fallback resolutions and `slash_bond`. This is a trust assumption of the devnet deployment.

## Build and test

- **The deployed binary is SBPF v3; the tests run v0.** Devnet now rejects deployments of SBPF v0, v1 and v2 (SIMD-0500, active since epoch 1224), and solana-bankrun 0.4 can only execute v0.
  - `scripts/wsl-build.sh` builds both from the same source: `target/deploy-v3/if_only.so` is deployed and `target/deploy/if_only.so` is tested.
  - A devnet smoke test (`scripts/smoke.ts`) exercises the v3 binary.
- The build uses `opt-level = "z"` (about 550 KB). Compute use is small: a three-market trade takes about 41k CU and a swap about 54k CU.
- Tests: `bash scripts/test.sh` (WSL). It mirrors the repo to `~/iff-build`, where Node is fast.
