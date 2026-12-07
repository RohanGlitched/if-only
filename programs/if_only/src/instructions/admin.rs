use anchor_lang::prelude::*;
use anchor_spl::token_interface::{Mint, TokenAccount, TokenInterface};

use crate::errors::IfOnlyError;
use crate::events::*;
use crate::oracle;
use crate::state::*;
use crate::util::now;

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct InitConfigArgs {
    pub keeper: Pubkey,
    pub protocol: Pubkey,
    pub bond_usdc: u64,
    pub max_alloc_public: u64,
    pub allow_manual_oracle: bool,
}

/// The full parameter set. Read the config, change what you need, send it all back.
#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct ParamsArgs {
    pub admin: Pubkey,
    pub keeper: Pubkey,
    pub protocol: Pubkey,
    pub taker_fee_bps: u16,
    pub swap_fee_bps: u16,
    pub land_fee_bps: u16,
    pub fee_vault_pct: u8,
    pub fee_protocol_pct: u8,
    pub fee_creator_pct: u8,
    pub im_bps: u16,
    pub mm_bps: u16,
    pub im_bps_reality: u16,
    pub mm_bps_reality: u16,
    pub liq_penalty_bps: u16,
    pub liq_caller_pct: u8,
    pub max_premium_bps: u16,
    pub max_staleness: i64,
    pub bond_usdc: u64,
    pub max_alloc_public: u64,
    pub allow_manual_oracle: bool,
    pub paused: bool,
}

#[derive(Accounts)]
pub struct InitConfig<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(init, payer = admin, space = 8 + Config::INIT_SPACE, seeds = [SEED_CONFIG], bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(init, payer = admin, space = 8 + Vault::INIT_SPACE, seeds = [SEED_VAULT], bump)]
    pub vault: Box<Account<'info, Vault>>,
    #[account(mint::token_program = token_program)]
    pub usdc_mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(
        init,
        payer = admin,
        seeds = [SEED_VAULT_USDC],
        bump,
        token::mint = usdc_mint,
        token::authority = config,
        token::token_program = token_program
    )]
    pub vault_usdc: Box<InterfaceAccount<'info, TokenAccount>>,
    pub token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
}

pub fn handle_init_config(ctx: Context<InitConfig>, args: InitConfigArgs) -> Result<()> {
    let c = &mut ctx.accounts.config;
    c.version = VERSION;
    c.bump = ctx.bumps.config;
    c.vault_usdc_bump = ctx.bumps.vault_usdc;
    c.admin = ctx.accounts.admin.key();
    c.keeper = args.keeper;
    c.protocol = args.protocol;
    c.usdc_mint = ctx.accounts.usdc_mint.key();
    c.token_program = ctx.accounts.token_program.key();
    c.vault_usdc = ctx.accounts.vault_usdc.key();
    c.taker_fee_bps = 6;
    c.swap_fee_bps = 30;
    c.land_fee_bps = 2;
    c.fee_vault_pct = 70;
    c.fee_protocol_pct = 20;
    c.fee_creator_pct = 10;
    c.im_bps = 1000;
    c.mm_bps = 500;
    c.im_bps_reality = 500;
    c.mm_bps_reality = 250;
    c.liq_penalty_bps = 100;
    c.liq_caller_pct = 20;
    c.max_premium_bps = 1500;
    c.max_staleness = 120;
    c.bond_usdc = args.bond_usdc;
    c.max_alloc_public = args.max_alloc_public;
    c.next_event_id = 1;
    c.allow_manual_oracle = args.allow_manual_oracle;
    c.paused = false;

    let v = &mut ctx.accounts.vault;
    v.version = VERSION;
    v.bump = ctx.bumps.vault;

    emit!(ConfigUpdated { admin: c.admin, keeper: c.keeper, protocol: c.protocol, paused: false, ts: now()? });
    Ok(())
}

#[derive(Accounts)]
pub struct SetParams<'info> {
    pub admin: Signer<'info>,
    #[account(mut, seeds = [SEED_CONFIG], bump = config.bump, has_one = admin @ IfOnlyError::NotAdmin)]
    pub config: Box<Account<'info, Config>>,
}

pub fn handle_set_params(ctx: Context<SetParams>, a: ParamsArgs) -> Result<()> {
    require!(
        a.fee_vault_pct as u16 + a.fee_protocol_pct as u16 + a.fee_creator_pct as u16 == 100,
        IfOnlyError::BadFeeSplit
    );
    require!(a.liq_caller_pct <= 100, IfOnlyError::BadParams);
    require!(a.taker_fee_bps <= 1000 && a.swap_fee_bps <= 1000 && a.land_fee_bps <= 1000, IfOnlyError::BadParams);
    require!(a.mm_bps > 0 && a.mm_bps <= a.im_bps && a.im_bps <= 10_000, IfOnlyError::BadParams);
    require!(a.mm_bps_reality > 0 && a.mm_bps_reality <= a.im_bps_reality && a.im_bps_reality <= 10_000, IfOnlyError::BadParams);
    require!(a.max_premium_bps > 0 && a.max_premium_bps <= 5000, IfOnlyError::BadParams);
    require!(a.max_staleness > 0, IfOnlyError::BadParams);
    require!(a.liq_penalty_bps <= 2000, IfOnlyError::BadParams);
    let c = &mut ctx.accounts.config;
    c.admin = a.admin;
    c.keeper = a.keeper;
    c.protocol = a.protocol;
    c.taker_fee_bps = a.taker_fee_bps;
    c.swap_fee_bps = a.swap_fee_bps;
    c.land_fee_bps = a.land_fee_bps;
    c.fee_vault_pct = a.fee_vault_pct;
    c.fee_protocol_pct = a.fee_protocol_pct;
    c.fee_creator_pct = a.fee_creator_pct;
    c.im_bps = a.im_bps;
    c.mm_bps = a.mm_bps;
    c.im_bps_reality = a.im_bps_reality;
    c.mm_bps_reality = a.mm_bps_reality;
    c.liq_penalty_bps = a.liq_penalty_bps;
    c.liq_caller_pct = a.liq_caller_pct;
    c.max_premium_bps = a.max_premium_bps;
    c.max_staleness = a.max_staleness;
    c.bond_usdc = a.bond_usdc;
    c.max_alloc_public = a.max_alloc_public;
    c.allow_manual_oracle = a.allow_manual_oracle;
    c.paused = a.paused;
    emit!(ConfigUpdated { admin: c.admin, keeper: c.keeper, protocol: c.protocol, paused: c.paused, ts: now()? });
    Ok(())
}

#[derive(Accounts)]
#[instruction(asset_id: u8)]
pub struct InitOracle<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(seeds = [SEED_CONFIG], bump = config.bump, has_one = admin @ IfOnlyError::NotAdmin)]
    pub config: Box<Account<'info, Config>>,
    #[account(init, payer = admin, space = ORACLE_SPACE_V4, seeds = [SEED_ORACLE, &[asset_id]], bump)]
    pub oracle: AccountLoader<'info, Oracle>,
    /// CHECK: the Pyth PriceUpdateV2 account; owner, layout and feed id are checked on every read.
    pub pyth_account: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

pub fn handle_init_oracle(ctx: Context<InitOracle>, asset_id: u8, symbol: [u8; 8], feed_id: [u8; 32], source: u8) -> Result<()> {
    require!(asset_id < N_ASSETS, IfOnlyError::BadAsset);
    require!(source <= SOURCE_MANUAL, IfOnlyError::BadParams);
    if source == SOURCE_MANUAL {
        require!(ctx.accounts.config.allow_manual_oracle, IfOnlyError::ManualOracleDisabled);
    }
    let pyth_key = ctx.accounts.pyth_account.key();
    {
        let mut o = ctx.accounts.oracle.load_init()?;
        o.version = VERSION;
        o.bump = ctx.bumps.oracle;
        o.asset_id = asset_id;
        o.source = source;
        o.symbol = symbol;
        o.feed_id = feed_id;
        o.pyth_account = pyth_key;
    }
    {
        // v4: the prev_publish_time extension starts with every slot unknown.
        let info = ctx.accounts.oracle.to_account_info();
        let mut data = info.try_borrow_mut_data()?;
        let (head, ext) = data.split_at_mut(ORACLE_SPACE);
        ext_init(ext);
        let o: &mut Oracle = bytemuck::from_bytes_mut(&mut head[8..]);
        if source == SOURCE_PYTH {
            let p = oracle::read_pyth(&ctx.accounts.pyth_account.to_account_info(), &feed_id)?;
            o.price = p.price;
            o.conf = p.conf;
            o.publish_ts = p.publish_ts;
            oracle::record_sample(o, ext, p.publish_ts, p.price, p.prev_publish_ts);
        }
    }
    emit!(OracleUpdated { asset_id, source, pyth_account: pyth_key, ts: now()? });
    Ok(())
}

#[derive(Accounts)]
pub struct SetOracle<'info> {
    pub admin: Signer<'info>,
    #[account(seeds = [SEED_CONFIG], bump = config.bump, has_one = admin @ IfOnlyError::NotAdmin)]
    pub config: Box<Account<'info, Config>>,
    /// Only init_oracle creates Oracle accounts (one PDA per asset), so owner + discriminator identify it.
    #[account(mut)]
    pub oracle: AccountLoader<'info, Oracle>,
    /// CHECK: the new Pyth PriceUpdateV2 account; checked on every read.
    pub pyth_account: UncheckedAccount<'info>,
}

pub fn handle_set_oracle(ctx: Context<SetOracle>, source: u8, feed_id: [u8; 32]) -> Result<()> {
    require!(source <= SOURCE_MANUAL, IfOnlyError::BadParams);
    if source == SOURCE_MANUAL {
        require!(ctx.accounts.config.allow_manual_oracle, IfOnlyError::ManualOracleDisabled);
    }
    let mut o = ctx.accounts.oracle.load_mut()?;
    o.source = source;
    o.feed_id = feed_id;
    o.pyth_account = ctx.accounts.pyth_account.key();
    if source == SOURCE_PYTH {
        // Validate the account now so a typo fails here, not on the next trade, and restart the cache from
        // it (a new feed whose publish time is behind the old one would otherwise never be read).
        let p = oracle::read_pyth(&ctx.accounts.pyth_account.to_account_info(), &feed_id)?;
        o.price = p.price;
        o.conf = p.conf;
        o.publish_ts = p.publish_ts;
    }
    emit!(OracleUpdated { asset_id: o.asset_id, source, pyth_account: o.pyth_account, ts: now()? });
    Ok(())
}

#[derive(Accounts)]
pub struct PostPrice<'info> {
    pub signer: Signer<'info>,
    #[account(seeds = [SEED_CONFIG], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut)]
    pub oracle: AccountLoader<'info, Oracle>,
}

pub fn handle_post_price(ctx: Context<PostPrice>, price: u64, conf: u64, ts: i64) -> Result<()> {
    let c = &ctx.accounts.config;
    let s = ctx.accounts.signer.key();
    require!(s == c.keeper || s == c.admin, IfOnlyError::NotKeeper);
    require!(c.allow_manual_oracle, IfOnlyError::ManualOracleDisabled);
    let info = ctx.accounts.oracle.to_account_info();
    let mut data = info.try_borrow_mut_data()?;
    let (o, ext) = oracle::split_oracle(&mut data)?;
    require!(o.source == SOURCE_MANUAL, IfOnlyError::ManualOracleDisabled);
    require!(price > 0, IfOnlyError::BadPrice);
    let t = now()?;
    require!(ts <= t && ts > o.publish_ts, IfOnlyError::BadPriceTimestamp);
    // v4: a post's predecessor is the previous post, so a manual oracle has canonical samples too.
    let prev = if o.publish_ts > 0 { o.publish_ts } else { PREV_UNKNOWN };
    o.price = price;
    o.conf = conf;
    o.publish_ts = ts;
    let sampled = oracle::record_sample(o, ext, ts, price, prev);
    emit!(PricePosted { asset_id: o.asset_id, price, conf, publish_ts: ts, sampled, source: o.source });
    Ok(())
}

#[derive(Accounts)]
pub struct SampleOracle<'info> {
    #[account(mut)]
    pub oracle: AccountLoader<'info, Oracle>,
    /// CHECK: must equal oracle.pyth_account; owner, layout and feed id are checked on read.
    pub pyth_account: UncheckedAccount<'info>,
}

pub fn handle_sample(ctx: Context<SampleOracle>) -> Result<()> {
    let info = ctx.accounts.oracle.to_account_info();
    let mut data = info.try_borrow_mut_data()?;
    let (o, ext) = oracle::split_oracle(&mut data)?;
    require!(o.source == SOURCE_PYTH, IfOnlyError::BadParams);
    let before = (o.hist_len, o.hist_head);
    oracle::refresh(o, ext, Some(&ctx.accounts.pyth_account.to_account_info()))?;
    let sampled = before != (o.hist_len, o.hist_head);
    emit!(PricePosted { asset_id: o.asset_id, price: o.price, conf: o.conf, publish_ts: o.publish_ts, sampled, source: o.source });
    Ok(())
}

/// Risk guards added in v2 (kept out of ParamsArgs so set_params keeps its signature).
#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct GuardsArgs {
    /// Oracle age limit for risk-increasing actions, seconds (0 = 120 s default).
    pub max_staleness_risk: i64,
    /// Largest conf/price for risk-increasing actions, bps (0 = 200 bps default).
    pub max_conf_bps: u16,
    /// Largest vault allocation of a keeper event, USDC 6dp (0 = 60,000 USDC default).
    pub max_alloc_keeper: u64,
    /// Allowlisted manual resolver besides the admin and keeper (Pubkey::default() = none).
    pub resolver_allow: Pubkey,
    /// v3: free USDC floor for vault allocations, bps of book value (0 = none).
    pub min_free_bps: u16,
    /// v3: swap fee ramp over the pool's life, percent of the base fee (0 = flat), and its cap in bps.
    pub swap_fee_ramp_pct: u16,
    pub swap_fee_max_bps: u16,
    /// v3: shortest lead (seconds) between the oracle-event swap cut-off and resolve_ts (0 = 60 s).
    pub swap_cutoff_min: u16,
}

pub fn handle_set_guards(ctx: Context<SetParams>, a: GuardsArgs) -> Result<()> {
    require!(a.max_staleness_risk >= 0 && a.max_staleness_risk <= 3_600, IfOnlyError::BadParams);
    require!(a.max_conf_bps <= 10_000, IfOnlyError::BadParams);
    require!(a.min_free_bps <= 5_000, IfOnlyError::BadParams);
    require!(a.swap_fee_max_bps <= 1_000 && a.swap_fee_ramp_pct <= 10_000 && a.swap_cutoff_min <= 7_200, IfOnlyError::BadParams);
    let c = &mut ctx.accounts.config;
    c.max_staleness_risk = a.max_staleness_risk;
    c.max_conf_bps = a.max_conf_bps;
    c.max_alloc_keeper = a.max_alloc_keeper;
    c.resolver_allow = a.resolver_allow;
    c.min_free_bps = a.min_free_bps;
    c.swap_fee_ramp_pct = a.swap_fee_ramp_pct;
    c.swap_fee_max_bps = a.swap_fee_max_bps;
    c.swap_cutoff_min = a.swap_cutoff_min;
    emit!(ConfigUpdated { admin: c.admin, keeper: c.keeper, protocol: c.protocol, paused: c.paused, ts: now()? });
    Ok(())
}
