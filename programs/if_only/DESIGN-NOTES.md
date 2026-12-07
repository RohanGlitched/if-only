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
- Without that account, it falls back to the oracle history: the earliest sample with `resolve_ts ≤ ts ≤ resolve_ts + 300`. **v3:** this fallback opens only at `resolve_ts + 300` (`RESOLVE_FALLBACK_DELAY`), so for five minutes only the canonical update resolves and it always wins the race. The fallback is deterministic once open (the earliest sample, whoever cranks). The keeper has no Hermes key, so it resolves through the fallback at +300 s; the residual choice is which Pyth update is recorded first after `resolve_ts` (the keeper samples every ~10 s), and anyone holding the canonical update overrides it inside the window.
- If no sample exists, the admin may `resolve_manual` an oracle event, but only once `resolve_ts + 3600` has passed.
- With 5 s minimum spacing and a 10 s keeper, the 128-sample ring covers about 20 minutes, so resolve promptly. (v4: see "Program v4" for the canonical stored sample and the minute-straddle exception.)

**Margin**
- Reality uses its own margins, `im_bps_reality` = 500 and `mm_bps_reality` = 250 (20x), in line with "20x after landing". Event worlds use `im_bps` = 1000 and `mm_bps` = 500 (10x).
- The IM check and the vault guard apply only to trades that are not risk-reducing. A trade is risk-reducing when `|new| ≤ |old|` and the sign does not change.
- The premium cap rejects a trade only if `|new skew|` is above the cap and larger than `|old skew|`, so trades that reduce imbalance always pass. **v3:** risk-reducing trades and liquidations are never blocked by the cap, so a minority position can always exit.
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
- **v3:** every position in the world is closed in full at the oracle price (no skew premium, no premium cap). v2 closed at fill prices and cut closes to the cap, which locked minority positions and let a push before the liquidation set its fill. See "Program v3" below for the choice.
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

## Program v3 (pass after judging round 2)

Account sizes are unchanged again: new fields use padding (`WorldAccount.rent_payer`; `Event.last_risk_slot`, `last_liq_slot`; `Config.min_free_bps`, `swap_fee_ramp_pct`, `swap_fee_max_bps`, `swap_cutoff_min`), zero means the old behaviour, error codes 6082–6088 are appended, and emitted events only gain trailing fields. Every v2 instruction keeps its accounts and arguments except `close_account` (an optional remaining account) and `set_guards` (four more fields).

**Sponsored rent (R2-security fix 1).**
- `open_account_v2` has a separate `payer` signer (the fee relayer), recorded in `rent_payer`. `land_v2` does the same for the owner's Reality account; plain `land` records the cranker (the keeper after the owner window). `open_account` records the owner.
- `close_account` refunds the rent only to `rent_payer` (remaining account 0 when it is not the owner), so a Sybil wallet cannot open sponsored accounts and pull the rent out. `reclaim_rent` lets the payer close an empty or landed account it paid for, so rent left in abandoned accounts is not lost.
- The web relay allows the relayer only as the `payer` of these two instructions, counts the rent in its spend bound, and caps it per wallet (12/h), per IP (40/h) and globally (400/h). The faucet sends no SOL to v3 clients. A wallet with 0 SOL can open, split, swap, trade, merge and land.

**Liquidation (R2-risk fix 1, security fix 2).** Two designs were considered:
- Transfer the position to the liquidator at oracle ∓ a discount (skew unchanged). Safest for the LP, but the liquidator must post margin in that world and then manage the position, and the keeper's liquidator holds no balance in event worlds. Too much new keeper risk for this pass.
- **Chosen:** close in full at the oracle price minus the penalty, Synthetix-style. The fill cannot be moved by trading, the cap cannot block it, and the trigger (oracle equity < MM + impact) and the close use the same price, so a liquidatable account is closed at the equity the trigger saw. The world vault takes the skew change.
- Same-slot guards: a liquidation fails (`LiquidationSameSlot`) in a slot where any risk-increasing trade touched one of its markets, and no trade in a market may follow a liquidation there in the same slot (`TradeAfterLiquidation`). A push, liquidate and unwind cannot share a transaction or a bundle.
- Residual: an attacker can still push the skew in one slot, liquidate in the next and unwind in a third, taking about `Q·S·V/ss` from the world vault (V the liquidated size, Q the push, Q + V within the cap). Between the slots the pushed premium is open to every other trader, and the attacker carries the oracle risk. The position-transfer design removes this and is the next step.
- A minority position can also choose liquidation over a normal close to skip the exit premium, but only after losing its margin down to MM plus impact, and it pays the penalty.

**Slippage (R2-risk fix 2).** `trade_v2(world, market, size, worst_price)` bounds the fill by the worst acceptable price (highest for a buy, lowest for a sell). The web app computes it from the program's fill at signing plus the user's tolerance (75 bps on the ticket, 100 bps for closes), with `perp.worstPrice` in the SDK. `trade` (bps from the pre-trade mark) stays for old clients and is still sandwichable; the web uses `trade_v2` only.

**Resolution (fix 4).** See Prices above: fallback only from `resolve_ts + 300`, earliest sample.

**Landing (fixes 5 and 6).**
- An account with no positions and a balance under $1 (`LAND_DUST`), whose owner has no Reality account yet, lands without one: the dust goes to the event vault ledger (`Landed.dust_swept`). The cranker never pays rent for dust, and sponsored rent always goes back to its payer.
- Creator-funded events: at landing, positions are cash-settled at the oracle inside the event, against the creator's ledger (`Landed.settled_n`, `settled_pnl`), and only cash lands. Reality's LP vault never inherits their pnl, and the landing guard no longer counts a creator-funded vault ledger as Reality backing. Remaining accounts for such a land are the event's own price accounts. `max_alloc_public` stays 0.

**Extras.**
- Risk-increasing trades require fresh prices for every market with a position in that world, not just the traded one.
- `Liquidated.haircut` and `Landed.haircut` (with `Traded.haircut`) show profit the vault could not pay.
- `min_free_bps` (devnet: 10%): vault-funded allocations (`create_event` by admin or keeper, `vault_allocate`) must leave `free_usdc ≥ min_free_bps × book`. The keeper tops the vault up to the floor before creating an event.
- Swap fee ramp (R2-business fix 1, devnet: base 30 bps, `swap_fee_ramp_pct` 200, max 90 bps): `fee = base·(1 + ramp/100 · elapsed/life)`, capped. `swap_cutoff_min` (devnet: 300 s) is the shortest lead between the oracle-event swap cut-off and `resolve_ts`. The SDK mirrors both (`swapFeeAt`, `swapCutoff(event, minLead)`); quotes must pass `swapFeeAt(...)` as the fee.

## Program v4 (pass after judging round 3)

Account sizes are unchanged except the Oracle, which gains an optional 1,032-byte extension (`grow_oracle`). New fields use padding (`Config.legacy_trade_off`, `liq_ema_secs`, `reprice_max_bps`; `Vault.donated`; the Event tail), zero means the default, error codes 6089–6096 are appended, and emitted events only gain trailing fields (`Resolved.path`, `Landed.paid_to_owner`). Every v3 instruction keeps its accounts and arguments. New instructions: `reprice_pool`, `vault_donate`, `unwind_backstop`, `sweep_rent`, `set_flags`, `grow_oracle`.

The Event tail was re-laid in place: `last_risk_slot` is now `[u32; 3]` (low 32 bits of the slot), followed by `ema_prem: [[i32; 3]; 2]` and `ema_ts: u32`; `last_liq_slot` is gone. Old values only ever compare unequal to a new slot, and `ema_ts` sits in what was zero padding, so the EMA of an event created before v4 starts from its live skew on the first touch.

**Vault-owned re-pricing (R3-risk fix 2, R3-business fix 1).** `reprice_pool(target_p_bps)` (keeper) re-centres the pm-AMM at the target probability at the current L, after the same decay a swap would apply. The reserves move to the curve point of the target and the differences go to or come from `vault_bal` of the same world, so per world `pool reserve + vault_bal` is unchanged, every other ledger and the escrow are unchanged, and the post-condition checks it. The vault's claim is the same in either outcome before and after; the next trader just meets a pool at fair value, so the gap an arbitrageur would have taken stays with the LP (`tests/v4.ts`: an arbitrageur who trades a fresh pool to new odds takes $1,961.64 from the vault; when the vault re-prices to the same odds it loses $0.00). Bounds: open vault-funded events, before the swap cut-off, 1%–99%, and at most `reprice_max_bps` (default 1,000 bps) per call. The vault ledger must cover a move toward an extreme. `vault_donate(usdc)` (anyone) adds USDC to `free_usdc` with no shares minted, counted in `Vault.donated`, so the house can return its bots' profit to every LP's share price.

**Liquidation (R3-risk fix 1, R3-security fixes 3 and 4).** Three changes:
- **Trigger on the world's time-weighted price.** Each market-world keeps an EMA of its premium (skew/skew_scale), time constant `liq_ema_secs` (default 600 s), updated before anything changes a skew (trades, liquidations, landings, unwinds; also before the margin checks of merges and swaps). An account is liquidatable when its equity on the skew curve at the EMA skew, `fill(S, ema_skew, −size)`, is below MM. That counts the premium the position can realise (unlike v3's raw oracle, which let a minority position sit insolvent on the curve), and a push must be held in the open for minutes to move it: within a slot dt = 0, and holding Q for a few seconds moves the EMA by about `Q·dt/τ`.
- **Fill on the curve, never better than either curve.** Each position closes at the worse, for the account, of the live curve exit and the EMA curve exit. Nobody can push the live curve to improve a liquidation, and a lagging EMA never pays more than the curve.
- **Into the vault backstop, with the skew unchanged.** The liquidated size leaves OI and Σ size·entry; the skew (the pricing curve) does not move. The vault's backstop position is implicit, `skew − (oi_long − oi_short)` (`perp::backstop_size`). Economically it is a curve close followed by the vault re-opening the same size on the same curve segment, so it is path-independent: a push before the liquidation and its unwind after it are a closed loop on the curve and earn nothing. The vault guard values the traders' net (Σ size) at the price that closes it from the current skew. `unwind_backstop(world, market, size_delta)` (keeper) shrinks the backstop toward zero, moving only the skew, as the vault closing its own position on the curve would; it matters mostly for Reality, which never lands. In an event the backstop simply stays in the skew until the event lands.
- **Every trade marks the slot.** `last_risk_slot[m]` is set by every trade (reductions too), by landings that move positions and by unwinds, so a liquidation can never follow a skew move in the same slot or transaction (R3 S3). Since liquidations no longer move the skew, v3's `TradeAfterLiquidation` check is gone.
- **Margin.** The IM test adds `EMA equity ≥ IM` to the exit and oracle tests, so nothing opened now is liquidatable the moment it opens (for example a short opened while the EMA still remembers a long premium that has just gone).
- **The condition clamp** (old events with a branch market on their condition asset) now applies to every valuation: exit, oracle, EMA, and the vault guard, as it applies to fills.
- **Results** on the R3 pair paths (`judging/sims/risk/r3/bankrun-r3.ts`, unchanged, v4 binary): S1a +$536.62 → +$212.98; S1b +$322.29 (unchanged: a one-step +16.7% gap through a 10x position is bad debt in any margin design, and S1a is now below it); S1c −$9.34; S2a −$17.47; S2b +$106.50 → −$421.05; S2c +$1,141.16 → −$706.17; S3 now fails `LiquidationSameSlot`. With the move in 1% steps and the premium settled (`tests/v4.ts` S1g) the keeper liquidates with no bad debt and the pair nets −$141.39. On devnet after the upgrade (event 17 YES, SOL, a 60 SOL pair, premium 10.88%, EMA 10.69%): B's minimum deposit is $371.61 (10.07%), B is liquidatable after a +3.92% move and insolvent on the curve only after +8.92% (v3: liquidatable after +14.82%, insolvent after +8.95%), and the liquidation fill equals the curve close.
- **Residuals.** A fresh skew that the EMA has not caught up with can still let a minority position opened into it go insolvent on the curve before the EMA trigger fires, if the price moves ~10% within about τ; the vault takes that bad debt. And a push against an account that is already liquidatable makes its fill worse (the vault, not the pusher, gains). Liquidation still accepts prices up to `max_staleness` old.

**Resolution (R3-risk fix 3, R3-security fix 5).** Oracle history samples now record the Pyth `prev_publish_time` in an extension after the Oracle struct (magic word + 128 × i64, `grow_oracle` for oracles created before v4; existing samples are marked unknown and never count). `resolve_oracle` with no account resolves **at once** from a stored sample with `prev_publish_time < resolve_ts ≤ publish_time` (`Resolved.path = 1`): by construction the first Pyth update after `resolve_ts`, one per feed, read from the pinned feed by whoever refreshed the oracle, so it cannot be chosen. A canonical PriceUpdateV2 account still works (path 0), and the +300 s fallback (path 2) only runs when no such sample exists. Samples keep the 5 s spacing, except that an update straddling a whole minute (`prev < k·60 ≤ publish`) is always stored, so the canonical update of any minute-aligned `resolve_ts` is never dropped. **The keeper must sample (or trade with writable oracles) every second from a few seconds before `resolve_ts` until the canonical sample is stored**, then call `resolve_oracle`; keeper events resolve on whole minutes. Manual oracles record the previous post as the predecessor.
- **Caveat measured on devnet (Dec 7).** The sponsored PriceUpdateV2 accounts are pushed only every ~10–20 s (3–5 distinct publish times in 45 s for SOL, BTC and ETH), and each push carries `prev_publish_time = publish_time − 1`. So the pinned feed holds the canonical update for `resolve_ts` only when a push lands on that exact second. Sampling every second guarantees it is stored when it exists, but cannot create it. To resolve at once every time, someone must post that one update into the feed (or pass it as the canonical account): that needs Hermes (a free API key). The program deliberately does not accept "the first push after `resolve_ts`" as canonical, because anyone with Hermes access could choose which second's update to push.

**Rent and dust (R3-security fixes 1 and 2, R3-risk N12).**
- `land` / `land_v2` with no positions in the winning world and a positive balance, given the owner's USDC token account as remaining account 0 (owned by the token program, mint = USDC, owner = the account owner), pays the balance minus the land fee straight to it (`Landed.paid_to_owner`), for any amount (dust is no longer swept to the vault). No Reality account is created. Without that account the v3 behaviour stays (Reality's price accounts in that slot are ignored), so old clients keep working.
- `sweep_rent` closes an account whose rent someone else paid and sends the rent to that payer. The payer may sign it (as `reclaim_rent`), or the keeper cranks it so the relayer's key never sits on the keeper; the keeper may sweep landed accounts, accounts of resolved events, and never-funded accounts (or empty Reality accounts) an hour old. Same emptiness rules as `close_account`.

**Fees and legacy trade (R3-foundation fix 2, R3-risk fix 4).** `set_guards` already accepts a late swap-fee cap up to 1,000 bps (`tests/v4.ts` runs ramp 900% / cap 300 bps, which reaches 273 bps at 90% of the life). `set_flags(legacy_trade_off)` refuses the legacy `trade` instruction (`LegacyTradeDisabled`); turn it on once the bots and the docs sample use `trade_v2`.

## Operator rules (off-chain, program frozen at v4)

The program is frozen at v4 for judging. Three R4 findings are closed by the keeper and the web services instead of on chain; each rule below is enforced by our own code only, so a different keeper key holder would not be bound by it. They move into the program at the next upgrade.

**`reprice_pool` discipline (R4 G2).** On chain, one call moves the pool at most `reprice_max_bps` (1,000 bps), and calls can be chained. The keeper (`keeper/src/bots.ts`, `repriceOnce`) holds itself to:
- at most **5 points of probability per event in any 60 seconds**, summed over all its reprices (`BOT_REPRICE_MAX_60S`); a larger gap is closed over several minutes;
- **no move under 0.1 point** (`BOT_REPRICE_MIN_MOVE`), and none that rounds to the current pool price;
- **never in a slot with someone else's swap or trade**: it reprices only when no other transaction wrote the event in the last 2 slots, and checks every reprice afterwards for another transaction in its slot (counts and any hit in Firestore `iff_meta/reprice_audit`).
The bands that trigger a reprice (0.3%, flash 0.8%) stay below two swap fees, so routine reprices are not worth bracketing; the per-minute cap bounds what a bracket around a large move can take. Planned on chain: `last_reprice_ts` and `reprice_moved_bps` on the Event with the same cap, a refusal in a slot that has a swap, and a separate reprice key.

**Unblockable landing (R4 G1).** A cash landing goes only to a plain USDC account (no extension but ImmutableOwner, not frozen). If the program's push is refused anyway (for example after the owner turns on Token-2022 required memos), the keeper lands the same account without `cashTo`, through Reality, which nothing the owner does to their token account can block. Every fallback, and any account no path could land after three tries, is recorded in Firestore `iff_meta/landing` and logged, so `land_vault` is never held back silently. Planned on chain: a claimable landed balance instead of a push.

**Relayer SOL grants (R3 F1/F5, R4 top fix 1).** The relayer pays rent only through budgets shared in Firestore that fail closed: a wallet's USDC account (a few times per wallet ever, per-network, hourly and daily caps, shared by the faucet and the Blink), world-account rent through `open_account_v2` / `land_v2` (refunded to it by `sweep_rent`), and the LP account rent of `/api/rent/vault` (once per wallet ever, 10 practice USDC and no LP position, 40 a day). The relay refuses a token account paid by the relayer, the faucet sends SOL only when asked with `rent: true`, the Blink counts its grants only after its simulation passes within a spend bound, and `/api/rpc` serves reads only.

**SOL runway.** The keeper publishes the relayer's and its own balance, burn and runway every 10 minutes (`iff_meta/relayer`, `iff_meta/keeper`, shown in `/api/health`); the site shows a notice when the relayer has under 6 hours left. Event accounts cannot be closed, so their rent (about 0.0036 SOL each) is most of the keeper's burn: the keeper picks its event cadence each hour so its SOL lasts to the end of judging (flash events every 20 minutes by day and 30 at night at full cadence, fewer when the runway is short; `KEEPER_CADENCE_LEVEL` fixes it).

## Build and test

- **The deployed binary is SBPF v3; the tests run v0.** Devnet now rejects deployments of SBPF v0, v1 and v2 (SIMD-0500, active since epoch 1224), and solana-bankrun 0.4 can only execute v0.
  - `scripts/wsl-build.sh` builds both from the same source: `target/deploy-v3/if_only.so` is deployed and `target/deploy/if_only.so` is tested.
  - A devnet smoke test (`scripts/smoke.ts`) exercises the v3 binary.
- The build uses `opt-level = "z"` (about 550 KB). Compute use is small: a three-market trade takes about 41k CU and a swap about 54k CU.
- Tests: `bash scripts/test.sh` (WSL). It mirrors the repo to `~/iff-build`, where Node is fast.
