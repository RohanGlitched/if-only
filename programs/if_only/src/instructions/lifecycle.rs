use anchor_lang::prelude::*;
use anchor_spl::token_interface::{Mint, TokenAccount, TokenInterface};

use crate::errors::IfOnlyError;
use crate::events::*;
use crate::pmamm;
use crate::state::*;
use crate::util::{now, pull, push, write_text};

pub const REALITY_ID_BYTES: [u8; 8] = [0u8; 8];

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy)]
pub struct MarketArgs {
    pub asset_id: u8,
    pub skew_scale: u64,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct CreateRealityArgs {
    pub question: String,
    pub markets: Vec<MarketArgs>,
    pub alloc: u64,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct CreateEventArgs {
    pub question: String,
    pub category: u8,
    pub source_url: String,
    /// 0 oracle condition, 1 manual resolver.
    pub kind: u8,
    pub cond_asset: u8,
    pub cond_cmp: u8,
    pub cond_threshold: u64,
    pub resolver: Pubkey,
    pub close_ts: i64,
    pub resolve_ts: i64,
    pub markets: Vec<MarketArgs>,
    /// Vault USDC allocated to the event (lands in both worlds).
    pub alloc: u64,
    /// Starting P(YES), 6dp (500_000 = 50%).
    pub p0: u32,
    /// Starting pool liquidity L0 in USD 6dp.
    pub l0: u64,
}

fn set_markets(e: &mut Event, markets: &[MarketArgs]) -> Result<()> {
    require!(!markets.is_empty() && markets.len() <= MAX_MARKETS, IfOnlyError::BadMarkets);
    for (i, m) in markets.iter().enumerate() {
        require!(m.asset_id < N_ASSETS && m.skew_scale > 0, IfOnlyError::BadMarkets);
        for prev in &markets[..i] {
            require!(prev.asset_id != m.asset_id, IfOnlyError::BadMarkets);
        }
        e.markets[i] = Market { asset_id: m.asset_id, skew_scale: m.skew_scale, worlds: Default::default() };
    }
    e.n_markets = markets.len() as u8;
    Ok(())
}

#[derive(Accounts)]
pub struct CreateReality<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(seeds = [SEED_CONFIG], bump = config.bump, has_one = admin @ IfOnlyError::NotAdmin)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [SEED_VAULT], bump = vault.bump)]
    pub vault: Box<Account<'info, Vault>>,
    #[account(init, payer = admin, space = 8 + Event::INIT_SPACE, seeds = [SEED_EVENT, REALITY_ID_BYTES.as_ref()], bump)]
    pub event: Box<Account<'info, Event>>,
    #[account(
        init,
        payer = admin,
        seeds = [SEED_ESCROW, REALITY_ID_BYTES.as_ref()],
        bump,
        token::mint = usdc_mint,
        token::authority = config,
        token::token_program = token_program
    )]
    pub escrow: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(address = config.usdc_mint @ IfOnlyError::WrongMint)]
    pub usdc_mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(mut, address = config.vault_usdc)]
    pub vault_usdc: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(address = config.token_program @ IfOnlyError::WrongTokenProgram)]
    pub token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
}

pub fn handle_create_reality(ctx: Context<CreateReality>, args: CreateRealityArgs) -> Result<()> {
    let t = now()?;
    {
        let v = &mut ctx.accounts.vault;
        require!(v.free_usdc >= args.alloc, IfOnlyError::VaultInsufficientFree);
        v.free_usdc -= args.alloc;
        v.allocated = v.allocated.checked_add(args.alloc).ok_or(IfOnlyError::Overflow)?;
    }
    let e = &mut ctx.accounts.event;
    e.version = VERSION;
    e.bump = ctx.bumps.event;
    e.escrow_bump = ctx.bumps.escrow;
    e.id = REALITY_ID;
    e.creator = ctx.accounts.admin.key();
    e.question = write_text::<160>(&args.question)?;
    e.kind = KIND_REALITY;
    e.resolver = ctx.accounts.admin.key();
    e.close_ts = i64::MAX;
    e.resolve_ts = t;
    e.created_ts = t;
    e.resolved_ts = t;
    e.status = STATUS_RESOLVED;
    e.outcome = YES;
    e.escrow = ctx.accounts.escrow.key();
    set_markets(e, &args.markets)?;
    e.vault_bal[YES as usize] = args.alloc as i64;
    e.vault_alloc = args.alloc;
    e.total_split = args.alloc;
    let mut ids = [u8::MAX; 3];
    for i in 0..e.n_markets as usize {
        ids[i] = e.markets[i].asset_id;
    }
    let a = &ctx.accounts;
    push(&a.vault_usdc, &a.escrow, &a.config, &a.usdc_mint, &a.token_program, args.alloc)?;
    emit!(EventCreated {
        event_id: REALITY_ID,
        creator: a.admin.key(),
        kind: KIND_REALITY,
        category: 0,
        close_ts: i64::MAX,
        resolve_ts: t,
        n_markets: a.event.n_markets,
        asset_ids: ids,
        alloc: args.alloc,
        bond: 0,
        pool_x: 0,
        pool_y: 0,
        pool_l0: 0.0,
        p_yes: 1_000_000,
        ts: t
    });
    Ok(())
}

#[derive(Accounts)]
pub struct CreateEvent<'info> {
    #[account(mut)]
    pub creator: Signer<'info>,
    #[account(mut, seeds = [SEED_CONFIG], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [SEED_VAULT], bump = vault.bump)]
    pub vault: Box<Account<'info, Vault>>,
    #[account(
        init,
        payer = creator,
        space = 8 + Event::INIT_SPACE,
        seeds = [SEED_EVENT, config.next_event_id.to_le_bytes().as_ref()],
        bump
    )]
    pub event: Box<Account<'info, Event>>,
    #[account(
        init,
        payer = creator,
        seeds = [SEED_ESCROW, config.next_event_id.to_le_bytes().as_ref()],
        bump,
        token::mint = usdc_mint,
        token::authority = config,
        token::token_program = token_program
    )]
    pub escrow: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(address = config.usdc_mint @ IfOnlyError::WrongMint)]
    pub usdc_mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(mut, address = config.vault_usdc)]
    pub vault_usdc: Box<InterfaceAccount<'info, TokenAccount>>,
    /// The creator's USDC account, for the bond. Not needed when the admin creates the event.
    #[account(mut, token::mint = usdc_mint, token::authority = creator, token::token_program = token_program)]
    pub creator_usdc: Option<Box<InterfaceAccount<'info, TokenAccount>>>,
    #[account(address = config.token_program @ IfOnlyError::WrongTokenProgram)]
    pub token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
}

pub fn handle_create_event(ctx: Context<CreateEvent>, args: CreateEventArgs) -> Result<()> {
    let t = now()?;
    // The admin and the keeper (rolling oracle events) create events without a bond or allocation cap.
    let creator_key = ctx.accounts.creator.key();
    let is_admin = creator_key == ctx.accounts.config.admin || creator_key == ctx.accounts.config.keeper;
    require!(!ctx.accounts.config.paused, IfOnlyError::Paused);
    require!(args.kind == KIND_ORACLE || args.kind == KIND_MANUAL, IfOnlyError::BadParams);
    if args.kind == KIND_ORACLE {
        require!(args.cond_asset < N_ASSETS, IfOnlyError::BadAsset);
        require!(args.cond_cmp <= CMP_LT && args.cond_threshold > 0, IfOnlyError::BadParams);
    } else {
        require!(args.resolver != Pubkey::default(), IfOnlyError::BadParams);
    }
    require!(args.close_ts > t && args.close_ts <= args.resolve_ts, IfOnlyError::BadTimes);
    require!(args.p0 >= 10_000 && args.p0 <= 990_000, IfOnlyError::BadProbability);
    require!(args.l0 > 0, IfOnlyError::AllocTooSmall);
    if !is_admin {
        require!(args.alloc <= ctx.accounts.config.max_alloc_public, IfOnlyError::AllocTooLarge);
    }

    // Pool seed.
    let l0 = args.l0 as f64;
    let (x, y) = pmamm::init_reserves(l0, args.p0 as f64 / 1_000_000.0);
    require!(x > 0 && y > 0 && x <= args.alloc && y <= args.alloc, IfOnlyError::AllocTooSmall);

    // Vault allocation.
    {
        let v = &mut ctx.accounts.vault;
        require!(v.free_usdc >= args.alloc, IfOnlyError::VaultInsufficientFree);
        v.free_usdc -= args.alloc;
        v.allocated = v.allocated.checked_add(args.alloc).ok_or(IfOnlyError::Overflow)?;
    }

    // Bond from non-admin creators.
    let bond = if is_admin { 0 } else { ctx.accounts.config.bond_usdc };
    if bond > 0 {
        let a = &ctx.accounts;
        let from = a.creator_usdc.as_ref().ok_or(IfOnlyError::InsufficientBalance)?;
        pull(from, &a.vault_usdc, &a.creator, &a.usdc_mint, &a.token_program, bond)?;
        let v = &mut ctx.accounts.vault;
        v.bonds_held = v.bonds_held.checked_add(bond).ok_or(IfOnlyError::Overflow)?;
    }

    let id = ctx.accounts.config.next_event_id;
    ctx.accounts.config.next_event_id = id + 1;

    let e = &mut ctx.accounts.event;
    e.version = VERSION;
    e.bump = ctx.bumps.event;
    e.escrow_bump = ctx.bumps.escrow;
    e.id = id;
    e.creator = ctx.accounts.creator.key();
    e.question = write_text::<160>(&args.question)?;
    e.category = args.category;
    e.source_url = write_text::<96>(&args.source_url)?;
    e.kind = args.kind;
    e.cond_asset = args.cond_asset;
    e.cond_cmp = args.cond_cmp;
    e.cond_threshold = args.cond_threshold;
    e.resolver = args.resolver;
    e.close_ts = args.close_ts;
    e.resolve_ts = args.resolve_ts;
    e.created_ts = t;
    e.status = STATUS_OPEN;
    e.escrow = ctx.accounts.escrow.key();
    e.bond = bond;
    e.vault_alloc = args.alloc;
    set_markets(e, &args.markets)?;
    e.vault_bal = [(args.alloc - x) as i64, (args.alloc - y) as i64];
    e.total_split = args.alloc;
    e.pool_x = x;
    e.pool_y = y;
    e.pool_l0 = l0;
    e.pool_l_last = l0;
    e.pool_t0 = t;

    let mut ids = [u8::MAX; 3];
    for i in 0..e.n_markets as usize {
        ids[i] = e.markets[i].asset_id;
    }
    let p_yes = pmamm::to_ppm(pmamm::price(x, y, l0));
    let (kind, category, close_ts, resolve_ts, n_markets) = (e.kind, e.category, e.close_ts, e.resolve_ts, e.n_markets);

    let a = &ctx.accounts;
    push(&a.vault_usdc, &a.escrow, &a.config, &a.usdc_mint, &a.token_program, args.alloc)?;
    emit!(EventCreated {
        event_id: id,
        creator: a.creator.key(),
        kind,
        category,
        close_ts,
        resolve_ts,
        n_markets,
        asset_ids: ids,
        alloc: args.alloc,
        bond,
        pool_x: x,
        pool_y: y,
        pool_l0: l0,
        p_yes,
        ts: t
    });
    Ok(())
}

#[derive(Accounts)]
pub struct OpenAccount<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(mut, seeds = [SEED_EVENT, event.id.to_le_bytes().as_ref()], bump = event.bump)]
    pub event: Box<Account<'info, Event>>,
    #[account(
        init,
        payer = owner,
        space = 8 + WorldAccount::INIT_SPACE,
        seeds = [SEED_ACCT, event.id.to_le_bytes().as_ref(), owner.key().as_ref()],
        bump
    )]
    pub acct: Box<Account<'info, WorldAccount>>,
    pub system_program: Program<'info, System>,
}

pub fn init_world_account(acct: &mut WorldAccount, event: &mut Event, owner: Pubkey, bump: u8, t: i64) {
    acct.version = VERSION;
    acct.bump = bump;
    acct.owner = owner;
    acct.event_id = event.id;
    acct.created_ts = t;
    event.n_accounts = event.n_accounts.saturating_add(1);
    if !event.is_reality() {
        event.n_open = event.n_open.saturating_add(1);
    }
}

pub fn handle_open_account(ctx: Context<OpenAccount>) -> Result<()> {
    let t = now()?;
    let e = &mut ctx.accounts.event;
    require!(e.status == STATUS_OPEN || e.is_reality(), IfOnlyError::EventNotOpen);
    let owner = ctx.accounts.owner.key();
    init_world_account(&mut ctx.accounts.acct, e, owner, ctx.bumps.acct, t);
    emit!(AccountOpened { event_id: e.id, owner, ts: t });
    Ok(())
}

fn finish_resolution(e: &mut Event, outcome: u8, t: i64) -> Result<u64> {
    let w = outcome as usize;
    let reserve = if outcome == YES { e.pool_x } else { e.pool_y };
    e.vault_bal[w] = e.vault_bal[w].checked_add(reserve as i64).ok_or(IfOnlyError::Overflow)?;
    e.pool_x = 0;
    e.pool_y = 0;
    e.status = STATUS_RESOLVED;
    e.outcome = outcome;
    e.resolved_ts = t;
    Ok(reserve)
}

#[derive(Accounts)]
pub struct ResolveOracle<'info> {
    #[account(mut, seeds = [SEED_EVENT, event.id.to_le_bytes().as_ref()], bump = event.bump)]
    pub event: Box<Account<'info, Event>>,
    pub oracle: AccountLoader<'info, Oracle>,
}

/// Anyone, after resolve_ts: uses the earliest oracle sample in [resolve_ts, resolve_ts + 300].
pub fn handle_resolve_oracle(ctx: Context<ResolveOracle>) -> Result<()> {
    let t = now()?;
    let e = &mut ctx.accounts.event;
    require!(e.kind == KIND_ORACLE, IfOnlyError::NotOracleEvent);
    require!(e.status == STATUS_OPEN, IfOnlyError::EventNotOpen);
    require!(t >= e.resolve_ts, IfOnlyError::TooEarlyToResolve);
    let o = ctx.accounts.oracle.load()?;
    require!(o.asset_id == e.cond_asset, IfOnlyError::OracleMismatch);
    let mut best: Option<PriceSample> = None;
    for i in 0..o.hist_len as usize {
        let s = o.history[i];
        if s.ts >= e.resolve_ts && s.ts <= e.resolve_ts + RESOLVE_WINDOW {
            if best.map_or(true, |b| s.ts < b.ts) {
                best = Some(s);
            }
        }
    }
    let s = best.ok_or(IfOnlyError::NoResolutionSample)?;
    let yes = if e.cond_cmp == CMP_GTE { s.price >= e.cond_threshold } else { s.price < e.cond_threshold };
    let outcome = if yes { YES } else { NO };
    e.resolved_price = s.price;
    let to_vault = finish_resolution(e, outcome, t)?;
    emit!(Resolved {
        event_id: e.id,
        outcome,
        kind: e.kind,
        resolved_price: s.price,
        sample_ts: s.ts,
        pool_to_vault: to_vault,
        by: Pubkey::default(),
        ts: t
    });
    Ok(())
}

#[derive(Accounts)]
pub struct ResolveManual<'info> {
    pub resolver: Signer<'info>,
    #[account(seeds = [SEED_CONFIG], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [SEED_EVENT, event.id.to_le_bytes().as_ref()], bump = event.bump)]
    pub event: Box<Account<'info, Event>>,
}

/// Manual events: the resolver, after resolve_ts. Oracle events: the admin, only if nobody
/// resolved from the oracle within an hour of resolve_ts (fallback when history was missed).
pub fn handle_resolve_manual(ctx: Context<ResolveManual>, outcome: u8) -> Result<()> {
    let t = now()?;
    require!(outcome <= NO, IfOnlyError::BadOutcome);
    let signer = ctx.accounts.resolver.key();
    let e = &mut ctx.accounts.event;
    require!(e.status == STATUS_OPEN, IfOnlyError::EventNotOpen);
    match e.kind {
        KIND_MANUAL => {
            require_keys_eq!(signer, e.resolver, IfOnlyError::NotResolver);
            require!(t >= e.resolve_ts, IfOnlyError::TooEarlyToResolve);
        }
        KIND_ORACLE => {
            require_keys_eq!(signer, ctx.accounts.config.admin, IfOnlyError::NotResolver);
            require!(t >= e.resolve_ts + ORACLE_FALLBACK_DELAY, IfOnlyError::TooEarlyToResolve);
        }
        _ => return err!(IfOnlyError::NotManualEvent),
    }
    let to_vault = finish_resolution(e, outcome, t)?;
    emit!(Resolved {
        event_id: e.id,
        outcome,
        kind: e.kind,
        resolved_price: 0,
        sample_ts: 0,
        pool_to_vault: to_vault,
        by: signer,
        ts: t
    });
    Ok(())
}

#[derive(Accounts)]
pub struct ClaimFees<'info> {
    pub claimant: Signer<'info>,
    #[account(seeds = [SEED_CONFIG], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [SEED_EVENT, event.id.to_le_bytes().as_ref()], bump = event.bump)]
    pub event: Box<Account<'info, Event>>,
    #[account(mut, address = event.escrow @ IfOnlyError::WrongEscrow)]
    pub escrow: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mut, token::mint = usdc_mint, token::token_program = token_program)]
    pub claimant_usdc: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(address = config.usdc_mint @ IfOnlyError::WrongMint)]
    pub usdc_mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(address = config.token_program @ IfOnlyError::WrongTokenProgram)]
    pub token_program: Interface<'info, TokenInterface>,
}

/// Protocol (config.protocol) and creator (event.creator) fees of the winning world, once resolved.
pub fn handle_claim_fees(ctx: Context<ClaimFees>) -> Result<()> {
    let t = now()?;
    let c = ctx.accounts.claimant.key();
    let is_protocol = c == ctx.accounts.config.protocol;
    let e = &mut ctx.accounts.event;
    let is_creator = c == e.creator;
    require!(is_protocol || is_creator, IfOnlyError::NotFeeClaimant);
    require!(e.status != STATUS_OPEN, IfOnlyError::EventNotResolved);
    let w = e.outcome as usize;
    let mut p = 0u64;
    let mut cr = 0u64;
    if is_protocol && e.protocol_bal[w] > 0 {
        p = e.protocol_bal[w] as u64;
        e.protocol_bal[w] = 0;
    }
    if is_creator && e.creator_bal[w] > 0 {
        cr = e.creator_bal[w] as u64;
        e.creator_bal[w] = 0;
    }
    let total = p + cr;
    require!(total > 0, IfOnlyError::NothingToClaim);
    e.total_split = e.total_split.checked_sub(total).ok_or(IfOnlyError::Overflow)?;
    let id = e.id;
    let a = &ctx.accounts;
    push(&a.escrow, &a.claimant_usdc, &a.config, &a.usdc_mint, &a.token_program, total)?;
    emit!(FeesClaimed { event_id: id, claimant: c, protocol_amount: p, creator_amount: cr, ts: t });
    Ok(())
}

#[derive(Accounts)]
pub struct ClaimBond<'info> {
    pub creator: Signer<'info>,
    #[account(seeds = [SEED_CONFIG], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [SEED_VAULT], bump = vault.bump)]
    pub vault: Box<Account<'info, Vault>>,
    #[account(mut, seeds = [SEED_EVENT, event.id.to_le_bytes().as_ref()], bump = event.bump, has_one = creator @ IfOnlyError::NotCreator)]
    pub event: Box<Account<'info, Event>>,
    #[account(mut, address = config.vault_usdc)]
    pub vault_usdc: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mut, token::mint = usdc_mint, token::token_program = token_program)]
    pub creator_usdc: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(address = config.usdc_mint @ IfOnlyError::WrongMint)]
    pub usdc_mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(address = config.token_program @ IfOnlyError::WrongTokenProgram)]
    pub token_program: Interface<'info, TokenInterface>,
}

pub fn handle_claim_bond(ctx: Context<ClaimBond>) -> Result<()> {
    let t = now()?;
    let e = &mut ctx.accounts.event;
    require!(e.status != STATUS_OPEN, IfOnlyError::EventNotResolved);
    let amount = e.bond;
    require!(amount > 0, IfOnlyError::NothingToClaim);
    e.bond = 0;
    let id = e.id;
    let v = &mut ctx.accounts.vault;
    v.bonds_held = v.bonds_held.checked_sub(amount).ok_or(IfOnlyError::Overflow)?;
    let a = &ctx.accounts;
    push(&a.vault_usdc, &a.creator_usdc, &a.config, &a.usdc_mint, &a.token_program, amount)?;
    emit!(BondClaimed { event_id: id, creator: a.creator.key(), amount, ts: t });
    Ok(())
}
