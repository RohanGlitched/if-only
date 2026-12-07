//! If Only: perps that only exist if.
//!
//! Every event splits the market into a YES world and a NO world. One USDC splits into one YES$
//! and one NO$; a pm-AMM trades YES$ against NO$ (its price is P(YES)); branch perps in each world
//! are margined only in that world's dollars. When the event resolves, the losing world is void and
//! the winning world lands in Reality (event 0) at the original entry prices.
//!
//! Conservation: for every event and every live world w,
//!   escrow USDC == Σ acct.bal[w] + vault_bal[w] + protocol_bal[w] + creator_bal[w] + pool reserve[w]
//! and every USDC movement between token accounts mirrors a ledger move of the same size.

use anchor_lang::prelude::*;

pub mod errors;
pub mod events;
pub mod instructions;
pub mod oracle;
pub mod perp;
pub mod pmamm;
pub mod state;
pub mod util;

use instructions::*;

declare_id!("HnUBnTfGvLezvU7VgsZu9y6bb3yhzK8CaMWrCkwh8ngt");

#[program]
pub mod if_only {
    use super::*;

    // ------------------------------------------------------------ admin and oracles

    pub fn init_config(ctx: Context<InitConfig>, args: InitConfigArgs) -> Result<()> {
        admin::handle_init_config(ctx, args)
    }

    pub fn set_params(ctx: Context<SetParams>, args: ParamsArgs) -> Result<()> {
        admin::handle_set_params(ctx, args)
    }

    /// Admin: v2 risk guards (oracle freshness for risk-increasing actions, keeper limits, resolver allowlist).
    pub fn set_guards(ctx: Context<SetParams>, args: GuardsArgs) -> Result<()> {
        admin::handle_set_guards(ctx, args)
    }

    pub fn init_oracle(ctx: Context<InitOracle>, asset_id: u8, symbol: [u8; 8], feed_id: [u8; 32], source: u8) -> Result<()> {
        admin::handle_init_oracle(ctx, asset_id, symbol, feed_id, source)
    }

    pub fn set_oracle(ctx: Context<SetOracle>, source: u8, feed_id: [u8; 32]) -> Result<()> {
        admin::handle_set_oracle(ctx, source, feed_id)
    }

    /// Keeper/admin fallback for oracles with the manual source (local validator, tests).
    pub fn post_price(ctx: Context<PostPrice>, price: u64, conf: u64, ts: i64) -> Result<()> {
        admin::handle_post_price(ctx, price, conf, ts)
    }

    /// Permissionless crank: reads the Pyth account and appends to the oracle history.
    pub fn sample(ctx: Context<SampleOracle>) -> Result<()> {
        admin::handle_sample(ctx)
    }

    // ------------------------------------------------------------ vault (LP)

    pub fn vault_deposit(ctx: Context<VaultDeposit>, usdc: u64) -> Result<()> {
        vault::handle_vault_deposit(ctx, usdc)
    }

    pub fn vault_withdraw(ctx: Context<VaultWithdraw>, shares: u128) -> Result<()> {
        vault::handle_vault_withdraw(ctx, shares)
    }

    pub fn vault_allocate(ctx: Context<VaultAllocate>, amount: u64) -> Result<()> {
        vault::handle_vault_allocate(ctx, amount)
    }

    pub fn vault_reclaim<'info>(ctx: Context<'_, '_, 'info, 'info, VaultAllocate<'info>>, amount: u64) -> Result<()> {
        vault::handle_vault_reclaim(ctx, amount)
    }

    // ------------------------------------------------------------ events

    pub fn create_reality(ctx: Context<CreateReality>, args: CreateRealityArgs) -> Result<()> {
        lifecycle::handle_create_reality(ctx, args)
    }

    pub fn create_event(ctx: Context<CreateEvent>, args: CreateEventArgs) -> Result<()> {
        lifecycle::handle_create_event(ctx, args)
    }

    pub fn open_account(ctx: Context<OpenAccount>) -> Result<()> {
        lifecycle::handle_open_account(ctx)
    }

    /// v3: open_account with a separate rent payer (e.g. the fee relayer); only the payer gets the rent back.
    pub fn open_account_v2(ctx: Context<OpenAccountV2>) -> Result<()> {
        lifecycle::handle_open_account_v2(ctx)
    }

    /// Remaining account 0: the Pyth PriceUpdateV2 with prev_publish_time < resolve_ts <= publish_time.
    pub fn resolve_oracle(ctx: Context<ResolveOracle>) -> Result<()> {
        lifecycle::handle_resolve_oracle(ctx)
    }

    pub fn resolve_manual(ctx: Context<ResolveManual>, outcome: u8) -> Result<()> {
        lifecycle::handle_resolve_manual(ctx, outcome)
    }

    pub fn claim_fees(ctx: Context<ClaimFees>) -> Result<()> {
        lifecycle::handle_claim_fees(ctx)
    }

    pub fn claim_bond(ctx: Context<ClaimBond>) -> Result<()> {
        lifecycle::handle_claim_bond(ctx)
    }

    pub fn slash_bond(ctx: Context<SlashBond>) -> Result<()> {
        lifecycle::handle_slash_bond(ctx)
    }

    /// Remaining account 0 (v3, when someone else paid the rent): the account's rent payer, writable.
    pub fn close_account<'info>(ctx: Context<'_, '_, 'info, 'info, CloseWorldAccount<'info>>) -> Result<()> {
        lifecycle::handle_close_account(ctx)
    }

    /// v3: the rent payer closes an empty or landed account it paid for and takes its rent back.
    pub fn reclaim_rent(ctx: Context<ReclaimRent>) -> Result<()> {
        lifecycle::handle_reclaim_rent(ctx)
    }

    // ------------------------------------------------------------ trading

    pub fn split(ctx: Context<MoveUsdc>, usdc: u64) -> Result<()> {
        trade::handle_split(ctx, usdc)
    }

    pub fn merge<'info>(ctx: Context<'_, '_, 'info, 'info, MoveUsdc<'info>>, usdc: u64) -> Result<()> {
        trade::handle_merge(ctx, usdc)
    }

    pub fn swap<'info>(ctx: Context<'_, '_, 'info, 'info, UserAction<'info>>, dir: u8, amount_in: u64, min_out: u64) -> Result<()> {
        trade::handle_swap(ctx, dir, amount_in, min_out)
    }

    pub fn quote_swap(ctx: Context<QuoteSwap>, dir: u8, amount_in: u64) -> Result<SwapQuote> {
        trade::handle_quote_swap(ctx, dir, amount_in)
    }

    pub fn trade<'info>(
        ctx: Context<'_, '_, 'info, 'info, UserAction<'info>>,
        world: u8,
        market_idx: u8,
        size_delta: i64,
        max_slippage_bps: u16,
    ) -> Result<()> {
        trade::handle_trade(ctx, world, market_idx, size_delta, max_slippage_bps)
    }

    /// v3: `trade` bounded by the worst acceptable fill price (highest for a buy, lowest for a sell).
    pub fn trade_v2<'info>(
        ctx: Context<'_, '_, 'info, 'info, UserAction<'info>>,
        world: u8,
        market_idx: u8,
        size_delta: i64,
        worst_price: u64,
    ) -> Result<()> {
        trade::handle_trade_v2(ctx, world, market_idx, size_delta, worst_price)
    }

    pub fn liquidate<'info>(ctx: Context<'_, '_, 'info, 'info, Liquidate<'info>>, world: u8) -> Result<()> {
        trade::handle_liquidate(ctx, world)
    }

    // ------------------------------------------------------------ landing

    /// Remaining accounts (when positions move): Reality's price accounts.
    pub fn land<'info>(ctx: Context<'_, '_, 'info, 'info, Land<'info>>) -> Result<()> {
        land::handle_land(ctx)
    }

    /// v3: `land` with a separate payer for the owner's Reality account (the fee relayer for a wallet with no
    /// SOL); the payer is recorded and gets the rent back when the account closes.
    pub fn land_v2<'info>(ctx: Context<'_, '_, 'info, 'info, LandV2<'info>>) -> Result<()> {
        land::handle_land_v2(ctx)
    }

    pub fn land_vault(ctx: Context<LandVault>) -> Result<()> {
        land::handle_land_vault(ctx)
    }

    // ------------------------------------------------------------ v4

    /// Keeper: re-centres the pm-AMM at `target_p_bps` inside the vault's books (no value leaves the vault).
    pub fn reprice_pool(ctx: Context<RepricePool>, target_p_bps: u16) -> Result<()> {
        v4::handle_reprice_pool(ctx, target_p_bps)
    }

    /// Anyone: adds USDC to the vault's free balance with no shares minted.
    pub fn vault_donate(ctx: Context<VaultDonate>, usdc: u64) -> Result<()> {
        v4::handle_vault_donate(ctx, usdc)
    }

    /// Keeper: shrinks the vault backstop's implicit position left by liquidations.
    pub fn unwind_backstop(ctx: Context<UnwindBackstop>, world: u8, market_idx: u8, size_delta: i64) -> Result<()> {
        v4::handle_unwind_backstop(ctx, world, market_idx, size_delta)
    }

    /// The rent payer, or the keeper for it: closes an account someone else paid for; the rent goes to the payer.
    pub fn sweep_rent(ctx: Context<SweepRent>) -> Result<()> {
        v4::handle_sweep_rent(ctx)
    }

    /// Admin: v4 flags (legacy trade off, liquidation EMA time constant, re-pricing step).
    pub fn set_flags(ctx: Context<SetFlags>, args: FlagsArgs) -> Result<()> {
        v4::handle_set_flags(ctx, args)
    }

    /// Admin: adds the prev_publish_time history extension to an Oracle created before v4.
    pub fn grow_oracle(ctx: Context<GrowOracle>) -> Result<()> {
        v4::handle_grow_oracle(ctx)
    }
}
