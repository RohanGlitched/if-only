use anchor_lang::prelude::*;

pub const VERSION: u8 = 1;

pub const YES: u8 = 0;
pub const NO: u8 = 1;

pub const MAX_MARKETS: usize = 3;
pub const N_ASSETS: u8 = 3;
pub const HISTORY_LEN: usize = 128;

/// 1_000_000 = $1 / 1 asset unit / probability 1.
pub const ONE: i128 = 1_000_000;
pub const BPS: i128 = 10_000;

pub const KIND_ORACLE: u8 = 0;
pub const KIND_MANUAL: u8 = 1;
pub const KIND_REALITY: u8 = 2;

pub const STATUS_OPEN: u8 = 0;
pub const STATUS_RESOLVED: u8 = 1;
pub const STATUS_LANDED: u8 = 2;

pub const CMP_GTE: u8 = 0;
pub const CMP_LT: u8 = 1;

pub const SOURCE_PYTH: u8 = 0;
pub const SOURCE_MANUAL: u8 = 1;

pub const REALITY_ID: u64 = 0;

/// How far after `resolve_ts` an oracle sample may be and still resolve the event.
pub const RESOLVE_WINDOW: i64 = 300;
/// After this long past `resolve_ts` with no resolution, the admin may resolve an oracle event by hand.
pub const ORACLE_FALLBACK_DELAY: i64 = 3_600;
/// Minimum spacing of oracle history samples.
pub const SAMPLE_SPACING: i64 = 5;

pub const SEED_CONFIG: &[u8] = b"config";
pub const SEED_VAULT: &[u8] = b"vault";
pub const SEED_VAULT_USDC: &[u8] = b"vault_usdc";
pub const SEED_ORACLE: &[u8] = b"oracle";
pub const SEED_EVENT: &[u8] = b"event";
pub const SEED_ESCROW: &[u8] = b"escrow";
pub const SEED_ACCT: &[u8] = b"acct";
pub const SEED_LP: &[u8] = b"lp";

#[account]
#[derive(InitSpace)]
pub struct Config {
    pub version: u8,
    pub bump: u8,
    pub vault_usdc_bump: u8,
    pub admin: Pubkey,
    pub keeper: Pubkey,
    /// Collects the protocol share of fees.
    pub protocol: Pubkey,
    pub usdc_mint: Pubkey,
    pub token_program: Pubkey,
    pub vault_usdc: Pubkey,
    pub taker_fee_bps: u16,
    pub swap_fee_bps: u16,
    pub land_fee_bps: u16,
    /// Fee split in percent; must add up to 100.
    pub fee_vault_pct: u8,
    pub fee_protocol_pct: u8,
    pub fee_creator_pct: u8,
    /// Initial / maintenance margin for event worlds (1000 = 10x).
    pub im_bps: u16,
    pub mm_bps: u16,
    /// Initial / maintenance margin in Reality (500 = 20x).
    pub im_bps_reality: u16,
    pub mm_bps_reality: u16,
    pub liq_penalty_bps: u16,
    /// Share of the liquidation penalty paid to the caller, in percent.
    pub liq_caller_pct: u8,
    pub max_premium_bps: u16,
    pub max_staleness: i64,
    pub bond_usdc: u64,
    /// Largest vault allocation a non-admin event creator may request.
    pub max_alloc_public: u64,
    pub next_event_id: u64,
    /// Allows oracles with the manual source (post_price). Off on devnet.
    pub allow_manual_oracle: bool,
    pub paused: bool,
    pub padding: [u8; 64],
}

#[account]
#[derive(InitSpace)]
pub struct Vault {
    pub version: u8,
    pub bump: u8,
    pub total_shares: u128,
    /// USDC in vault_usdc not allocated to events (bonds excluded).
    pub free_usdc: u64,
    /// Book value of the vault's ledgers in all events.
    pub allocated: u64,
    /// Event bonds held in vault_usdc, owed back to creators.
    pub bonds_held: u64,
    pub fees_earned_yes: u64,
    pub fees_earned_no: u64,
    pub pnl_realized: i64,
    pub total_deposited: u64,
    pub total_withdrawn: u64,
    pub padding: [u8; 64],
}

#[account]
#[derive(InitSpace)]
pub struct LpPosition {
    pub version: u8,
    pub bump: u8,
    pub owner: Pubkey,
    pub shares: u128,
    pub deposited: u64,
    pub withdrawn: u64,
    pub padding: [u8; 64],
}

#[zero_copy]
#[derive(Default)]
pub struct PriceSample {
    pub ts: i64,
    pub price: u64,
}

/// Zero-copy (the 128-sample history is too large to deserialize on the SBF stack).
/// Field order keeps the C layout free of padding, so it decodes like Borsh off-chain.
#[account(zero_copy)]
pub struct Oracle {
    pub pyth_account: Pubkey,
    pub feed_id: [u8; 32],
    pub symbol: [u8; 8],
    /// Last price read, USD 6dp per whole asset unit.
    pub price: u64,
    pub conf: u64,
    pub publish_ts: i64,
    /// Next ring-buffer slot to write.
    pub hist_head: u16,
    pub hist_len: u16,
    pub version: u8,
    pub bump: u8,
    pub asset_id: u8,
    /// 0 = Pyth PriceUpdateV2 account, 1 = manual (post_price).
    pub source: u8,
    pub reserved: [u8; 8],
    pub history: [PriceSample; 128],
    pub padding: [u8; 64],
}

pub const ORACLE_SPACE: usize = 8 + std::mem::size_of::<Oracle>();

impl Oracle {
    pub fn last_sample_ts(&self) -> i64 {
        if self.hist_len == 0 {
            return i64::MIN;
        }
        let idx = (self.hist_head as usize + HISTORY_LEN - 1) % HISTORY_LEN;
        self.history[idx].ts
    }

    /// Appends (ts, price) if it is at least SAMPLE_SPACING after the last sample. Returns true if appended.
    pub fn push_sample(&mut self, ts: i64, price: u64) -> bool {
        if self.hist_len > 0 && ts < self.last_sample_ts().saturating_add(SAMPLE_SPACING) {
            return false;
        }
        let h = self.hist_head as usize;
        self.history[h] = PriceSample { ts, price };
        self.hist_head = ((h + 1) % HISTORY_LEN) as u16;
        if (self.hist_len as usize) < HISTORY_LEN {
            self.hist_len += 1;
        }
        true
    }
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Default, InitSpace)]
pub struct MarketWorld {
    /// Net trader position (Σ size), asset 6dp. Positive = traders net long.
    pub skew: i64,
    pub oi_long: u64,
    pub oi_short: u64,
    pub volume_usd: u64,
    /// Σ size·entry over all trader positions (asset 6dp × USD 6dp).
    pub entry_sum: i128,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Default, InitSpace)]
pub struct Market {
    pub asset_id: u8,
    /// Skew (asset 6dp) at which the premium reaches 100%.
    pub skew_scale: u64,
    pub worlds: [MarketWorld; 2],
}

#[account]
#[derive(InitSpace)]
pub struct Event {
    pub version: u8,
    pub bump: u8,
    pub escrow_bump: u8,
    pub id: u64,
    pub creator: Pubkey,
    pub question: [u8; 160],
    pub category: u8,
    pub source_url: [u8; 96],
    /// 0 oracle condition, 1 manual resolver, 2 Reality.
    pub kind: u8,
    pub cond_asset: u8,
    /// 0 = price ≥ threshold means YES, 1 = price < threshold means YES.
    pub cond_cmp: u8,
    pub cond_threshold: u64,
    pub resolver: Pubkey,
    pub close_ts: i64,
    pub resolve_ts: i64,
    pub created_ts: i64,
    pub resolved_ts: i64,
    /// Oracle price used for resolution (oracle events), else 0.
    pub resolved_price: u64,
    /// 0 open, 1 resolved, 2 landed.
    pub status: u8,
    /// 0 YES, 1 NO. Meaningful once resolved.
    pub outcome: u8,
    pub escrow: Pubkey,
    /// Mirrors the escrow token balance.
    pub total_split: u64,
    pub bond: u64,
    /// Book cost of the vault's stake in this event.
    pub vault_alloc: u64,
    pub n_markets: u8,
    pub markets: [Market; 3],
    pub vault_bal: [i64; 2],
    pub protocol_bal: [i64; 2],
    pub creator_bal: [i64; 2],
    /// pm-AMM YES$ reserve.
    pub pool_x: u64,
    /// pm-AMM NO$ reserve.
    pub pool_y: u64,
    pub pool_l0: f64,
    /// Liquidity after the last decay step.
    pub pool_l_last: f64,
    pub pool_t0: i64,
    pub pool_volume: u64,
    pub pool_fees_yes: u64,
    pub pool_fees_no: u64,
    pub n_accounts: u32,
    /// Accounts not yet landed.
    pub n_open: u32,
    pub fees_total: [u64; 2],
    pub trades: u64,
    pub padding: [u8; 64],
}

impl Event {
    pub fn winner(&self) -> u8 {
        self.outcome
    }
    pub fn is_reality(&self) -> bool {
        self.kind == KIND_REALITY
    }
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Default, InitSpace)]
pub struct Pos {
    /// Signed size, asset 6dp. Positive = long.
    pub size: i64,
    /// Entry price, USD 6dp.
    pub entry: u64,
}

#[account]
#[derive(InitSpace)]
pub struct WorldAccount {
    pub version: u8,
    pub bump: u8,
    pub owner: Pubkey,
    pub event_id: u64,
    /// Conditional dollars per world (YES$, NO$), 6dp. Negative only as uncollectable bad debt.
    pub bal: [i64; 2],
    /// Positions [world][market].
    pub pos: [[Pos; 3]; 2],
    pub landed: bool,
    pub realized_pnl: [i64; 2],
    pub fees_paid: u64,
    pub created_ts: i64,
    pub padding: [u8; 64],
}

impl WorldAccount {
    pub fn has_positions(&self, w: usize) -> bool {
        self.pos[w].iter().any(|p| p.size != 0)
    }
}
