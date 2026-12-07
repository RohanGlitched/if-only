use anchor_lang::prelude::*;

#[event]
pub struct ConfigUpdated {
    pub admin: Pubkey,
    pub keeper: Pubkey,
    pub protocol: Pubkey,
    pub paused: bool,
    pub ts: i64,
}

#[event]
pub struct OracleUpdated {
    pub asset_id: u8,
    pub source: u8,
    pub pyth_account: Pubkey,
    pub ts: i64,
}

#[event]
pub struct PricePosted {
    pub asset_id: u8,
    pub price: u64,
    pub conf: u64,
    pub publish_ts: i64,
    /// True if the sample went into the history ring.
    pub sampled: bool,
    pub source: u8,
}

#[event]
pub struct VaultDeposited {
    pub owner: Pubkey,
    pub usdc: u64,
    pub shares: u128,
    pub total_shares: u128,
    pub book_value: u64,
    pub ts: i64,
}

#[event]
pub struct VaultWithdrawn {
    pub owner: Pubkey,
    pub usdc: u64,
    pub shares: u128,
    pub total_shares: u128,
    pub book_value: u64,
    pub ts: i64,
}

#[event]
pub struct VaultAllocated {
    pub event_id: u64,
    /// Positive = vault to event, negative = event back to vault.
    pub amount: i64,
    pub vault_bal_yes: i64,
    pub vault_bal_no: i64,
    pub free_usdc: u64,
    pub allocated: u64,
    pub ts: i64,
}

#[event]
pub struct EventCreated {
    pub event_id: u64,
    pub creator: Pubkey,
    pub kind: u8,
    pub category: u8,
    pub close_ts: i64,
    pub resolve_ts: i64,
    pub n_markets: u8,
    pub asset_ids: [u8; 3],
    pub alloc: u64,
    pub bond: u64,
    pub pool_x: u64,
    pub pool_y: u64,
    pub pool_l0: f64,
    /// P(YES), 6dp.
    pub p_yes: u64,
    pub ts: i64,
}

#[event]
pub struct AccountOpened {
    pub event_id: u64,
    pub owner: Pubkey,
    pub ts: i64,
    /// v3 (appended): who paid the rent.
    pub payer: Pubkey,
}

#[event]
pub struct Split {
    pub event_id: u64,
    pub owner: Pubkey,
    pub usdc: u64,
    /// True on an open event (both worlds); false on a resolved event or Reality (winning world only).
    pub both_worlds: bool,
    pub bal_yes: i64,
    pub bal_no: i64,
    pub total_split: u64,
    pub ts: i64,
}

#[event]
pub struct Merged {
    pub event_id: u64,
    pub owner: Pubkey,
    pub usdc: u64,
    pub both_worlds: bool,
    pub bal_yes: i64,
    pub bal_no: i64,
    pub total_split: u64,
    pub ts: i64,
}

#[event]
pub struct Swapped {
    pub event_id: u64,
    pub owner: Pubkey,
    /// 0 = bought YES$ with NO$, 1 = bought NO$ with YES$.
    pub dir: u8,
    pub amount_in: u64,
    pub fee: u64,
    pub amount_out: u64,
    pub pool_x: u64,
    pub pool_y: u64,
    /// Liquidity after decay.
    pub pool_l: f64,
    /// P(YES) after the swap, 6dp.
    pub p_yes: u64,
    /// Reserves released to the vault by time decay before this swap.
    pub released_yes: u64,
    pub released_no: u64,
    pub bal_yes: i64,
    pub bal_no: i64,
    pub ts: i64,
}

#[event]
pub struct Traded {
    pub event_id: u64,
    pub world: u8,
    pub market_idx: u8,
    pub asset_id: u8,
    pub owner: Pubkey,
    pub size_delta: i64,
    pub oracle_price: u64,
    pub fill_price: u64,
    pub notional: u64,
    pub fee: u64,
    pub realized_pnl: i64,
    /// Profit not paid because the world vault ran dry.
    pub haircut: u64,
    pub new_size: i64,
    pub new_entry: u64,
    pub bal_after: i64,
    pub post_skew: i64,
    /// Post-trade premium skew/skew_scale, 6dp (10_000 = 1%).
    pub post_premium: i64,
    pub post_mark: u64,
    pub oi_long: u64,
    pub oi_short: u64,
    pub ts: i64,
}

#[event]
pub struct Liquidated {
    pub event_id: u64,
    pub world: u8,
    pub owner: Pubkey,
    pub liquidator: Pubkey,
    pub equity_before: i64,
    pub mm_before: u64,
    pub notional_closed: u64,
    pub realized_pnl: i64,
    pub penalty: u64,
    pub caller_reward: u64,
    pub bad_debt: u64,
    pub bal_after: i64,
    pub ts: i64,
    /// v3 (appended): profit the world vault could not pay.
    pub haircut: u64,
}

#[event]
pub struct Resolved {
    pub event_id: u64,
    pub outcome: u8,
    pub kind: u8,
    pub resolved_price: u64,
    pub sample_ts: i64,
    pub pool_to_vault: u64,
    pub by: Pubkey,
    pub ts: i64,
    /// v4: 0 canonical PriceUpdateV2 account, 1 canonical stored sample, 2 history fallback, 3 manual.
    pub path: u8,
}

#[event]
pub struct Landed {
    pub event_id: u64,
    pub owner: Pubkey,
    pub world: u8,
    pub bal_moved: u64,
    pub fee: u64,
    pub positions_moved: u8,
    /// Sizes moved per event market slot.
    pub sizes: [i64; 3],
    pub entries: [u64; 3],
    pub realized_on_net: i64,
    pub reality_bal_after: i64,
    pub ts: i64,
    /// v3 (appended): profit the paying vault could not pay (netting in Reality, or cash settlement).
    pub haircut: u64,
    /// v3: balance below LAND_DUST swept to the event vault instead of opening a Reality account.
    pub dust_swept: u64,
    /// v3: positions cash-settled at the oracle inside a creator-funded event, and their pnl.
    pub settled_n: u8,
    pub settled_pnl: i64,
    /// v4: USDC paid straight to the owner's token account (no positions: no Reality account needed).
    pub paid_to_owner: u64,
}

#[event]
pub struct VaultLanded {
    pub event_id: u64,
    pub world: u8,
    pub usdc_moved: u64,
    pub vault_credit: u64,
    pub protocol_credit: u64,
    pub creator_kept: u64,
    pub vault_pnl: i64,
    pub ts: i64,
}

#[event]
pub struct FeesClaimed {
    pub event_id: u64,
    pub claimant: Pubkey,
    pub protocol_amount: u64,
    pub creator_amount: u64,
    pub ts: i64,
}

#[event]
pub struct BondClaimed {
    pub event_id: u64,
    pub creator: Pubkey,
    pub amount: u64,
    pub ts: i64,
}

#[event]
pub struct BondSlashed {
    pub event_id: u64,
    pub creator: Pubkey,
    pub amount: u64,
    pub ts: i64,
}

#[event]
pub struct AccountClosed {
    pub event_id: u64,
    pub owner: Pubkey,
    pub ts: i64,
    /// v3 (appended): where the rent went.
    pub refund_to: Pubkey,
}

// ---- v4

#[event]
pub struct PoolRepriced {
    pub event_id: u64,
    /// P(YES) before and after, 6dp.
    pub p_before: u64,
    pub p_after: u64,
    pub pool_x: u64,
    pub pool_y: u64,
    pub pool_l: f64,
    /// Change of the vault ledger in each world (reserve moved out of the pool is positive).
    pub vault_delta_yes: i64,
    pub vault_delta_no: i64,
    pub released_yes: u64,
    pub released_no: u64,
    pub ts: i64,
}

#[event]
pub struct VaultDonated {
    pub donor: Pubkey,
    pub usdc: u64,
    pub donated_total: u64,
    pub total_shares: u128,
    pub book_value: u64,
    pub ts: i64,
}

#[event]
pub struct BackstopUnwound {
    pub event_id: u64,
    pub world: u8,
    pub market_idx: u8,
    pub size_delta: i64,
    /// The backstop's implicit position after the unwind (skew − Σ size), asset 6dp.
    pub backstop_after: i64,
    pub post_skew: i64,
    pub ts: i64,
}

#[event]
pub struct FlagsUpdated {
    pub legacy_trade_off: bool,
    pub liq_ema_secs: u16,
    pub reprice_max_bps: u16,
    pub ts: i64,
}

#[event]
pub struct OracleGrown {
    pub asset_id: u8,
    pub size: u64,
    pub ts: i64,
}
