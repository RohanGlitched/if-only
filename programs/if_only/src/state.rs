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
/// v3: the history-sample fallback resolves only this long after `resolve_ts`. Until then only the canonical
/// Pyth update (prev_publish_time < resolve_ts <= publish_time) resolves, so it always wins the race.
pub const RESOLVE_FALLBACK_DELAY: i64 = 300;
/// v3: at landing, an account with no positions and a balance below this (USD 6dp) gets no Reality account:
/// the dust goes to the event's vault ledger, so nobody can make the cranker pay rent for dust accounts.
pub const LAND_DUST: i64 = 1_000_000;
/// After this long past `resolve_ts` with no resolution, the admin may resolve an oracle event by hand.
pub const ORACLE_FALLBACK_DELAY: i64 = 3_600;
/// Minimum spacing of oracle history samples. v4: an update that straddles a whole minute
/// (prev_publish_time < k·60 <= publish_time) is stored even inside the spacing, so the canonical update of
/// any minute-aligned resolve_ts is never dropped.
pub const SAMPLE_SPACING: i64 = 5;
pub const SAMPLE_STRADDLE: i64 = 60;
/// v4: the oracle history extension (after the Oracle struct): a magic word, then prev_publish_time per sample.
pub const ORACLE_EXT_MAGIC: u64 = 0x3476_5645_5250_4649; // "IFPREVv4"
pub const ORACLE_EXT_LEN: usize = 8 + 8 * HISTORY_LEN;
/// prev_publish_time of a sample with no known predecessor (never canonical).
pub const PREV_UNKNOWN: i64 = i64::MAX;
/// v4: default time constant of the liquidation mark's premium EMA, seconds.
pub const DEFAULT_LIQ_EMA_SECS: i64 = 600;
/// v4: default largest move of reprice_pool per call, bps of probability.
pub const DEFAULT_REPRICE_MAX_BPS: u16 = 1_000;
/// v4: the keeper may sweep the rent of an idle open-event or empty Reality account this long after creation.
pub const SWEEP_IDLE_AFTER: i64 = 3_600;
/// v4: premium EMA fixed point (1e8 = a premium of 100%).
pub const EMA_SCALE: i128 = 100_000_000;
/// After this long past `resolve_ts` with no resolution, the admin may resolve a manual event by hand.
pub const MANUAL_FALLBACK_DELAY: i64 = 86_400;
/// Events resolve at most this far in the future.
pub const MAX_EVENT_HORIZON: i64 = 90 * 86_400;
/// Longest gap between close_ts and resolve_ts.
pub const MAX_CLOSE_GAP: i64 = 7 * 86_400;
/// Keeper events resolve at most this far in the future.
pub const MAX_KEEPER_HORIZON: i64 = 2 * 86_400;
/// A creator's bond can be claimed this long after resolution; until then the admin may slash it.
pub const BOND_DISPUTE_WINDOW: i64 = 86_400;
/// For this long after resolution only the owner may land an account.
pub const LAND_OWNER_WINDOW: i64 = 600;
/// After this long past resolution, landing skips Reality's premium cap and vault guard.
pub const LAND_FORCE_AFTER: i64 = 86_400;
/// LP shares cannot be withdrawn for this long after a deposit.
pub const LP_LOCK: i64 = 3_600;
/// Smallest notional (USD 6dp) of a risk-increasing trade.
pub const MIN_NOTIONAL: i128 = 1_000_000;
/// A swap's input may be at most this many times the pool's reserves.
pub const MAX_SWAP_RESERVE_MULT: u128 = 4;
/// Oracle events stop swaps this share of their life before resolve_ts (1/4), between 60 s and 2 h.
pub const SWAP_CUTOFF_DIV: i64 = 4;
pub const SWAP_CUTOFF_MIN: i64 = 60;
pub const SWAP_CUTOFF_MAX: i64 = 7_200;
/// Defaults for Config fields that read as zero on accounts created before they existed.
pub const DEFAULT_MAX_STALENESS_RISK: i64 = 120;
pub const DEFAULT_MAX_CONF_BPS: u16 = 200;
pub const DEFAULT_MAX_ALLOC_KEEPER: u64 = 60_000_000_000;
/// Keeper oracle events must start near the money: |threshold - price| <= price / 200 (0.5%),
/// with p0 (the keeper's fair-value seed) between 25% and 75%.
pub const KEEPER_ATM_DIV: u64 = 200;
pub const KEEPER_P0_MIN: u32 = 250_000;
pub const KEEPER_P0_MAX: u32 = 750_000;
/// Starting probability bounds (6dp): everyone, and creators other than the admin and keeper.
pub const P0_MIN: u32 = 20_000;
pub const P0_MAX: u32 = 980_000;
pub const P0_MIN_PUBLIC: u32 = 100_000;
pub const P0_MAX_PUBLIC: u32 = 900_000;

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
    /// Oracle age limit for risk-increasing actions (0 = DEFAULT_MAX_STALENESS_RISK).
    /// `max_staleness` is the looser limit for risk-reducing actions and liquidations.
    pub max_staleness_risk: i64,
    /// Largest conf/price in bps for risk-increasing actions (0 = DEFAULT_MAX_CONF_BPS).
    pub max_conf_bps: u16,
    /// Largest vault allocation of a keeper event (0 = DEFAULT_MAX_ALLOC_KEEPER).
    pub max_alloc_keeper: u64,
    /// A resolver allowed for manual events besides the admin and the keeper (default = none).
    pub resolver_allow: Pubkey,
    /// v3: vault allocations must leave free_usdc >= min_free_bps of book value (0 = no floor).
    pub min_free_bps: u16,
    /// v3: the swap fee rises linearly over the pool's life by this percent of the base fee
    /// (fee = base·(1 + ramp_pct/100·elapsed/life)), capped at `swap_fee_max_bps` (0 = no ramp).
    pub swap_fee_ramp_pct: u16,
    pub swap_fee_max_bps: u16,
    /// v3: oracle-event swaps stop at least this many seconds before resolve_ts (0 = SWAP_CUTOFF_MIN).
    pub swap_cutoff_min: u16,
    /// v4: the legacy `trade` instruction (slippage from the pre-trade mark) is refused; use `trade_v2`.
    pub legacy_trade_off: bool,
    /// v4: time constant (s) of the premium EMA that values positions for liquidation (0 = 600 s).
    pub liq_ema_secs: u16,
    /// v4: largest probability move of one reprice_pool call, bps (0 = 1000).
    pub reprice_max_bps: u16,
    pub padding: [u8; 1],
}

impl Config {
    pub fn staleness_risk(&self) -> i64 {
        let v = if self.max_staleness_risk > 0 { self.max_staleness_risk } else { DEFAULT_MAX_STALENESS_RISK };
        v.min(self.max_staleness)
    }
    pub fn conf_bps(&self) -> u16 {
        if self.max_conf_bps > 0 {
            self.max_conf_bps
        } else {
            DEFAULT_MAX_CONF_BPS
        }
    }
    pub fn alloc_keeper(&self) -> u64 {
        if self.max_alloc_keeper > 0 {
            self.max_alloc_keeper
        } else {
            DEFAULT_MAX_ALLOC_KEEPER
        }
    }
    /// Swap fee in bps at time `t` for a pool that started at `t0` and resolves at `resolve_ts`.
    pub fn swap_fee_at(&self, t0: i64, resolve_ts: i64, t: i64) -> u16 {
        let base = self.swap_fee_bps as u128;
        if self.swap_fee_ramp_pct == 0 || self.swap_fee_max_bps == 0 {
            return self.swap_fee_bps;
        }
        let life = resolve_ts.saturating_sub(t0).max(1) as u128;
        let elapsed = t.saturating_sub(t0).clamp(0, life as i64) as u128;
        let f = base + base * self.swap_fee_ramp_pct as u128 * elapsed / (100 * life);
        let cap = (self.swap_fee_max_bps as u128).max(base);
        f.min(cap) as u16
    }
    /// Free USDC the vault must keep after an allocation, given its book value.
    pub fn free_floor(&self, book: u64) -> u64 {
        (book as u128 * self.min_free_bps as u128 / BPS as u128) as u64
    }
    pub fn ema_tau(&self) -> i64 {
        if self.liq_ema_secs > 0 {
            self.liq_ema_secs as i64
        } else {
            DEFAULT_LIQ_EMA_SECS
        }
    }
    pub fn reprice_max(&self) -> u16 {
        if self.reprice_max_bps > 0 {
            self.reprice_max_bps
        } else {
            DEFAULT_REPRICE_MAX_BPS
        }
    }
    pub fn resolver_allowed(&self, k: &Pubkey) -> bool {
        *k == self.admin || *k == self.keeper || (*k == self.resolver_allow && *k != Pubkey::default())
    }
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
    /// Expected vault pnl of events that resolved but have not run land_vault yet (part of book value).
    pub pending_pnl: i64,
    /// v4: USDC added with vault_donate (no shares minted), e.g. house profits returned to LPs.
    pub donated: u64,
    pub padding: [u8; 48],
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
    pub last_deposit_ts: i64,
    pub padding: [u8; 56],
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
/// v4: Oracle accounts with the prev_publish_time extension.
pub const ORACLE_SPACE_V4: usize = ORACLE_SPACE + ORACLE_EXT_LEN;

impl Oracle {
    pub fn last_sample_ts(&self) -> i64 {
        if self.hist_len == 0 {
            return i64::MIN;
        }
        let idx = (self.hist_head as usize + HISTORY_LEN - 1) % HISTORY_LEN;
        self.history[idx].ts
    }

    /// Appends (ts, price) if it is at least SAMPLE_SPACING after the last sample, or (v4) newer than it and
    /// straddling a whole minute (prev_ts < k·60 <= ts). Returns the slot written, if any.
    pub fn push_sample(&mut self, ts: i64, price: u64, prev_ts: i64) -> Option<usize> {
        if self.hist_len > 0 {
            let last = self.last_sample_ts();
            let spaced = ts >= last.saturating_add(SAMPLE_SPACING);
            let straddles = ts > last && prev_ts != PREV_UNKNOWN && prev_ts < ts - ts.rem_euclid(SAMPLE_STRADDLE);
            if !spaced && !straddles {
                return None;
            }
        }
        let h = self.hist_head as usize;
        self.history[h] = PriceSample { ts, price };
        self.hist_head = ((h + 1) % HISTORY_LEN) as u16;
        if (self.hist_len as usize) < HISTORY_LEN {
            self.hist_len += 1;
        }
        Some(h)
    }
}

/// v4: the prev_publish_time extension of an Oracle account (the bytes after the Oracle struct), if present.
pub fn ext_valid(ext: &[u8]) -> bool {
    ext.len() >= ORACLE_EXT_LEN && u64::from_le_bytes(ext[..8].try_into().unwrap()) == ORACLE_EXT_MAGIC
}
pub fn ext_prev(ext: &[u8], i: usize) -> i64 {
    if !ext_valid(ext) {
        return PREV_UNKNOWN;
    }
    let o = 8 + 8 * i;
    i64::from_le_bytes(ext[o..o + 8].try_into().unwrap())
}
pub fn ext_set_prev(ext: &mut [u8], i: usize, prev: i64) {
    if ext_valid(ext) {
        let o = 8 + 8 * i;
        ext[o..o + 8].copy_from_slice(&prev.to_le_bytes());
    }
}
/// Writes the magic word and marks every slot unknown.
pub fn ext_init(ext: &mut [u8]) {
    ext[..8].copy_from_slice(&ORACLE_EXT_MAGIC.to_le_bytes());
    for i in 0..HISTORY_LEN {
        let o = 8 + 8 * i;
        ext[o..o + 8].copy_from_slice(&PREV_UNKNOWN.to_le_bytes());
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
    /// The creator, not the LP vault, funded the pool and the vault ledgers; land_vault pays them to creator_bal.
    pub creator_funded: bool,
    /// USDC the creator put in (creator-funded events).
    pub creator_alloc: u64,
    /// Expected vault pnl added to vault.pending_pnl at resolution, reversed at land_vault.
    pub res_vault_pnl: i64,
    /// Low 32 bits of the last slot with a trade per market (any world; v4: every trade, reductions too).
    /// Liquidations of a position in that market wait for a later slot, so a push and a liquidation can never
    /// share a slot or a transaction. (v3 stored u64s here; old values only ever compare unequal.)
    pub last_risk_slot: [u32; 3],
    /// v4: EMA of each market-world's premium (skew/skew_scale, EMA_SCALE fixed point) with time constant
    /// config.liq_ema_secs. Liquidation values positions on the skew curve at this time-weighted skew.
    pub ema_prem: [[i32; 3]; 2],
    /// v4: unix time of the last EMA update (0 = not started: the next touch seeds it from the live skew).
    pub ema_ts: u32,
    pub padding: [u8; 7],
}

impl Event {
    pub fn winner(&self) -> u8 {
        self.outcome
    }
    pub fn is_reality(&self) -> bool {
        self.kind == KIND_REALITY
    }
    /// Swaps stop at this time: close_ts, and for oracle events also the last quarter of the pool's life
    /// (between 60 s and 2 h before resolve_ts), when the pool's odds lag the oracle the most.
    /// v3: `min_lead` (config.swap_cutoff_min) raises the shortest lead before resolve_ts.
    pub fn swap_cutoff(&self, min_lead: i64) -> i64 {
        if self.kind != KIND_ORACLE {
            return self.close_ts;
        }
        let life = self.resolve_ts.saturating_sub(self.pool_t0).max(0);
        let lo = SWAP_CUTOFF_MIN.max(min_lead);
        let lead = (life / SWAP_CUTOFF_DIV).clamp(SWAP_CUTOFF_MIN, SWAP_CUTOFF_MAX).max(lo);
        self.close_ts.min(self.resolve_ts.saturating_sub(lead))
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
    /// Never funded: not counted in event.n_open, so it never blocks land_vault.
    pub idle: bool,
    /// v3: who paid the account's rent (open_account_v2 payer, or the land cranker for a Reality account).
    /// close_account refunds the rent to it. Pubkey::default() (accounts opened before v3) means the owner.
    pub rent_payer: Pubkey,
    pub padding: [u8; 31],
}

impl WorldAccount {
    pub fn empty() -> Self {
        WorldAccount {
            version: 0,
            bump: 0,
            owner: Pubkey::default(),
            event_id: 0,
            bal: [0; 2],
            pos: [[Pos::default(); 3]; 2],
            landed: false,
            realized_pnl: [0; 2],
            fees_paid: 0,
            created_ts: 0,
            idle: false,
            rent_payer: Pubkey::default(),
            padding: [0; 31],
        }
    }
    pub fn has_positions(&self, w: usize) -> bool {
        self.pos[w].iter().any(|p| p.size != 0)
    }
    /// Where close_account sends the rent.
    pub fn refund_to(&self) -> Pubkey {
        if self.rent_payer == Pubkey::default() {
            self.owner
        } else {
            self.rent_payer
        }
    }
}
