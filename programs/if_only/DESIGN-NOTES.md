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
Aggregates are kept exact with stored deltas: `skew == Σ size` and `entry_sum == Σ size·entry`.
The tests check all of this after every step of a seeded 240-step fuzz. They also check the global identity `Σ escrows + vault_usdc == minted − held in wallets`.

**Ledger signs.**
- `vault_bal` never goes negative, because profit payouts are capped at what the world vault holds and the shortfall is emitted as `haircut`.
- Bad debt is absorbed by the world vault, up to what it holds, once the account has no positions left in that world.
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
- **Staleness on devnet is set to 600 s.** The sponsored devnet PriceUpdateV2 accounts lag: ETH was 3–5 minutes old in repeated checks and BTC up to ~90 s. At 120 s, ETH trades would fail most of the time. The keeper can push fresher Full-verified updates into its own Pyth price-feed shard and point oracles at them with `set_oracle`. After that, `set_params` can set `max_staleness` back to 120.
- `resolve_oracle` reads the oracle history only and takes no Pyth account. The keeper calls `sample` every ~10 s, including around `resolve_ts`.
- It picks the earliest sample with `resolve_ts ≤ ts ≤ resolve_ts + 300`.
- If no sample exists, the admin may `resolve_manual` an oracle event, but only once `resolve_ts + 3600` has passed.
- With 5 s minimum spacing and a 10 s keeper, the 128-sample ring covers about 20 minutes, so resolve promptly.

**Margin**
- Reality uses its own margins, `im_bps_reality` = 500 and `mm_bps_reality` = 250 (20x), in line with "20x after landing". Event worlds use `im_bps` = 1000 and `mm_bps` = 500 (10x).
- The IM check and the vault guard apply only to trades that are not risk-reducing. A trade is risk-reducing when `|new| ≤ |old|` and the sign does not change.
- The premium cap rejects a trade only if `|new skew|` is above the cap and larger than `|old skew|`, so trades that reduce imbalance always pass. Liquidations ignore the cap.
- Equity for margin uses the current mark, which includes the skew premium.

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
- `n_open` counts every non-Reality account until it lands, including empty ones. The keeper must crank `land` for every account (`getProgramAccounts`, memcmp `event_id` at offset 42), then `land_vault`.

**pm-AMM**
- Before each swap, decay runs first, then the fee is taken from the input, and only the remainder enters the curve. The fee is split into the input world's ledgers.
- The output is rounded down, so the pool always keeps at least what the curve says.
- The Newton solvers allow up to 60 iterations with a bisection safeguard, instead of 20. They converge in about 5–8 iterations in practice, and the safeguard makes them robust near p ≈ 0 or 1.
- `quote_swap(dir, amount_in)` is an added read-only instruction that returns `SwapQuote` as return data.
- `p0` is 6dp (500_000 = 50%) and must be within 1%–99%. `l0` is in USD 6dp. The seeded reserves must fit inside `alloc`.

**Liquidation**
- Every position in the world is closed at fill prices (skew premium included).
- The penalty is `liq_penalty_bps` × the notional closed, capped at the account's remaining balance.
- `liq_caller_pct` (20%) of the penalty goes to the caller as conditional dollars of the same world in the caller's own `WorldAccount` for that event. The rest goes to the world vault.
- Self-liquidation is rejected.

**Landing**
- `land` moves the winning world's balance, minus a 2 bps land fee that goes into the event's ledgers, to the owner's Reality account.
- Positions keep their entry price and net into the Reality position with `apply_fill(q = size, price = entry)`. Netting opposite positions realises pnl against Reality's vault.
- The event market's skew/OI/entry_sum drop and Reality's rise by the same position delta.
- A negative winning balance is absorbed by the event vault, up to what it holds.
- `land_vault` moves the event escrow, minus unclaimed creator fees, into Reality: protocol fees to `reality.protocol_bal` and the rest to `reality.vault_bal`.
  - **Creator fees stay in the event escrow** and are claimed with `claim_fees(event)`. Reality has a single `creator_bal`, so moving them there would lose per-creator attribution.
- `claim_fees(event)` works on any resolved, landed or Reality event:
  - `config.protocol` claims `protocol_bal[winner]`.
  - `event.creator` claims `creator_bal[winner]`.
  - Protocol fees from landed events are claimed from Reality.

**Vault (LP)**
- Share price is book value: `(free_usdc + allocated) / total_shares`. Withdrawals are limited to `free_usdc`.
- `allocated` changes when value is realised:
  - Allocation into an event raises it by the amount allocated.
  - `land_vault` adds the event's realised vault pnl (`vault_credit − event.vault_alloc`).
  - `vault_reclaim` lowers it by the reclaimed book cost.
- Two admin instructions were added:
  - `vault_allocate(amount)` adds liquidity to an event: both worlds if open, the winner otherwise.
  - `vault_reclaim(amount)` pulls it back, subject to the vault guard. Price accounts are required.
- `fees_earned_yes/no` are updated at `land_vault`, so trades do not write-lock the Vault account.

**Permissionless events**
- The admin and `config.keeper` (which creates rolling oracle events) create events without a bond or allocation cap.
- Other creators pay `bond_usdc` into `vault_usdc`. It is tracked as `bonds_held` and is not LP money.
- The creator takes the bond back with `claim_bond` after resolution. v1 has no slashing.
- Those other creators may allocate at most `max_alloc_public` from the vault, because a mispriced `p0` would be arbitraged at the LP's expense.

**Admin**
- `init_config` can be called by whoever runs it first. This is fine for a devnet deployment that we bootstrap ourselves.
- `set_params` takes the full parameter set, including `paused`. Pausing blocks new risk (risk-increasing trades, swaps and event creation) but never risk reduction.

## Build and test

- **The deployed binary is SBPF v3; the tests run v0.** Devnet now rejects deployments of SBPF v0, v1 and v2 (SIMD-0500, active since epoch 1224), and solana-bankrun 0.4 can only execute v0.
  - `scripts/wsl-build.sh` builds both from the same source: `target/deploy-v3/if_only.so` is deployed and `target/deploy/if_only.so` is tested.
  - A devnet smoke test (`scripts/smoke.ts`) exercises the v3 binary.
- The build uses `opt-level = "z"` (about 550 KB). Compute use is small: a three-market trade takes about 41k CU and a swap about 54k CU.
- Tests: `bash scripts/test.sh` (WSL). It mirrors the repo to `~/iff-build`, where Node is fast.
