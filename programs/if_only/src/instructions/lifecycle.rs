use anchor_lang::prelude::*;
use anchor_spl::token_interface::{Mint, TokenAccount, TokenInterface};

use crate::errors::IfOnlyError;
use crate::events::*;
use crate::oracle;
use crate::perp::{self, to_i64, u2i};
use crate::pmamm;
use crate::state::*;
use crate::util::{check_token_delta, check_url, now, pull, push, write_text};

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
    e.vault_bal[YES as usize] = u2i(args.alloc)?;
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

/// Who may create what:
/// - admin: any event, funded by the LP vault, no bond.
/// - keeper (rolling events): oracle events only, p0 within 25%-75%, threshold within 0.5% of the oracle price,
///   resolving within 2 days, vault allocation up to `max_alloc_keeper`. Remaining account 0: the Oracle of
///   `cond_asset`.
/// - anyone else: pays the bond and funds the pool and the vault ledgers from their own USDC (`alloc`, at most
///   `max_alloc_public`; 0 disables public events). The vault never puts money in a public event; at land_vault
///   the vault ledger goes to the creator. p0 between 10% and 90%.
/// Manual events need an allowed resolver (admin, keeper or `resolver_allow`). Oracle events cannot list a
/// branch market on their condition asset.
pub fn handle_create_event(ctx: Context<CreateEvent>, args: CreateEventArgs) -> Result<()> {
    let t = now()?;
    let creator_key = ctx.accounts.creator.key();
    let cfg = &ctx.accounts.config;
    let is_admin = creator_key == cfg.admin;
    let is_keeper = !is_admin && creator_key == cfg.keeper;
    let public = !is_admin && !is_keeper;
    require!(!cfg.paused, IfOnlyError::Paused);
    require!(args.kind == KIND_ORACLE || args.kind == KIND_MANUAL, IfOnlyError::BadParams);
    if args.kind == KIND_ORACLE {
        require!(args.cond_asset < N_ASSETS, IfOnlyError::BadAsset);
        require!(args.cond_cmp <= CMP_LT && args.cond_threshold > 0, IfOnlyError::BadParams);
        require!(args.markets.iter().all(|m| m.asset_id != args.cond_asset), IfOnlyError::CondAssetMarket);
    } else {
        require!(cfg.resolver_allowed(&args.resolver), IfOnlyError::ResolverNotAllowed);
    }
    require!(args.close_ts > t && args.close_ts <= args.resolve_ts, IfOnlyError::BadTimes);
    require!(args.resolve_ts <= t.saturating_add(MAX_EVENT_HORIZON), IfOnlyError::BadTimes);
    require!(args.resolve_ts - args.close_ts <= MAX_CLOSE_GAP, IfOnlyError::BadTimes);
    require!(args.p0 >= P0_MIN && args.p0 <= P0_MAX, IfOnlyError::BadProbability);
    if public {
        require!(args.p0 >= P0_MIN_PUBLIC && args.p0 <= P0_MAX_PUBLIC, IfOnlyError::BadProbability);
        require!(args.alloc <= cfg.max_alloc_public, IfOnlyError::AllocTooLarge);
    }
    check_url(&args.source_url)?;
    require!(args.l0 > 0, IfOnlyError::AllocTooSmall);
    if is_keeper {
        require!(
            args.kind == KIND_ORACLE
                && args.p0 >= KEEPER_P0_MIN
                && args.p0 <= KEEPER_P0_MAX
                && args.alloc <= cfg.alloc_keeper()
                && args.resolve_ts <= t.saturating_add(MAX_KEEPER_HORIZON),
            IfOnlyError::KeeperLimits
        );
        let oi = ctx.remaining_accounts.first().ok_or(IfOnlyError::MissingPriceAccounts)?;
        let px = oracle::cached_oracle(oi, ctx.program_id, args.cond_asset)?;
        require!(t.saturating_sub(px.publish_ts) <= cfg.max_staleness, IfOnlyError::StalePrice);
        let diff = args.cond_threshold.abs_diff(px.price);
        require!((diff as u128) * (KEEPER_ATM_DIV as u128) <= px.price as u128, IfOnlyError::KeeperLimits);
    }

    // Pool seed.
    let l0 = args.l0 as f64;
    let (x, y) = pmamm::init_reserves(l0, args.p0 as f64 / 1_000_000.0);
    require!(x > 0 && y > 0 && x <= args.alloc && y <= args.alloc, IfOnlyError::AllocTooSmall);
    let alloc_i = u2i(args.alloc)?;

    // Vault allocation (admin and keeper events only).
    if !public {
        let floor = cfg.free_floor(crate::instructions::vault::book_value(&ctx.accounts.vault));
        let v = &mut ctx.accounts.vault;
        require!(v.free_usdc >= args.alloc, IfOnlyError::VaultInsufficientFree);
        require!(v.free_usdc - args.alloc >= floor, IfOnlyError::VaultFreeFloor);
        v.free_usdc -= args.alloc;
        v.allocated = v.allocated.checked_add(args.alloc).ok_or(IfOnlyError::Overflow)?;
    }

    // Public creators: bond into the vault (held, not LP money) and their own allocation into the escrow.
    let bond = if public { ctx.accounts.config.bond_usdc } else { 0 };
    if public {
        let a = &ctx.accounts;
        let from = a.creator_usdc.as_ref().ok_or(IfOnlyError::InsufficientBalance)?;
        pull(from, &a.vault_usdc, &a.creator, &a.usdc_mint, &a.token_program, bond)?;
        pull(from, &a.escrow, &a.creator, &a.usdc_mint, &a.token_program, args.alloc)?;
        let v = &mut ctx.accounts.vault;
        v.bonds_held = v.bonds_held.checked_add(bond).ok_or(IfOnlyError::Overflow)?;
    }

    let id = ctx.accounts.config.next_event_id;
    ctx.accounts.config.next_event_id = id.checked_add(1).ok_or(IfOnlyError::Overflow)?;

    let e = &mut ctx.accounts.event;
    e.version = VERSION;
    e.bump = ctx.bumps.event;
    e.escrow_bump = ctx.bumps.escrow;
    e.id = id;
    e.creator = creator_key;
    e.question = write_text::<160>(&args.question)?;
    e.category = args.category;
    e.source_url = write_text::<96>(&args.source_url)?;
    e.kind = args.kind;
    e.cond_asset = args.cond_asset;
    e.cond_cmp = args.cond_cmp;
    e.cond_threshold = args.cond_threshold;
    e.resolver = if args.kind == KIND_MANUAL { args.resolver } else { Pubkey::default() };
    e.close_ts = args.close_ts;
    e.resolve_ts = args.resolve_ts;
    e.created_ts = t;
    e.status = STATUS_OPEN;
    e.escrow = ctx.accounts.escrow.key();
    e.bond = bond;
    e.vault_alloc = if public { 0 } else { args.alloc };
    e.creator_funded = public;
    e.creator_alloc = if public { args.alloc } else { 0 };
    set_markets(e, &args.markets)?;
    e.vault_bal = [alloc_i - u2i(x)?, alloc_i - u2i(y)?];
    e.total_split = args.alloc;
    e.pool_x = x;
    e.pool_y = y;
    e.pool_l0 = l0;
    e.pool_l_last = l0;
    e.pool_t0 = t;
    // v4: the premium EMA starts at the (zero) skew now.
    perp::update_ema(e, t, 1);
    // Both worlds start with ledgers equal to the allocation.
    require!(perp::event_ledger(e, 0) == args.alloc as i128 && perp::event_ledger(e, 1) == args.alloc as i128, IfOnlyError::Conservation);

    let mut ids = [u8::MAX; 3];
    for i in 0..e.n_markets as usize {
        ids[i] = e.markets[i].asset_id;
    }
    let p_yes = pmamm::to_ppm(pmamm::price(x, y, l0));
    let (kind, category, close_ts, resolve_ts, n_markets) = (e.kind, e.category, e.close_ts, e.resolve_ts, e.n_markets);

    if !public {
        let a = &ctx.accounts;
        push(&a.vault_usdc, &a.escrow, &a.config, &a.usdc_mint, &a.token_program, args.alloc)?;
    }
    check_token_delta(&mut ctx.accounts.escrow, 0, args.alloc as i128)?;
    emit!(EventCreated {
        event_id: id,
        creator: creator_key,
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
    // New event accounts start idle: they count in n_open only once they hold something (mark_funded).
    acct.idle = !event.is_reality();
    event.n_accounts = event.n_accounts.saturating_add(1);
}

/// Counts an account in `event.n_open` the first time it receives value (split, liquidation reward).
pub fn mark_funded(acct: &mut WorldAccount, event: &mut Event) {
    if acct.idle {
        acct.idle = false;
        if !event.is_reality() {
            event.n_open = event.n_open.saturating_add(1);
        }
    }
}

pub fn handle_open_account(ctx: Context<OpenAccount>) -> Result<()> {
    let t = now()?;
    let e = &mut ctx.accounts.event;
    require!(e.status == STATUS_OPEN || e.is_reality(), IfOnlyError::EventNotOpen);
    let owner = ctx.accounts.owner.key();
    init_world_account(&mut ctx.accounts.acct, e, owner, ctx.bumps.acct, t);
    ctx.accounts.acct.rent_payer = owner;
    emit!(AccountOpened { event_id: e.id, owner, ts: t, payer: owner });
    Ok(())
}

#[derive(Accounts)]
pub struct OpenAccountV2<'info> {
    pub owner: Signer<'info>,
    /// Pays the rent (e.g. the fee relayer, so a wallet with no SOL can trade); close_account refunds it here.
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut, seeds = [SEED_EVENT, event.id.to_le_bytes().as_ref()], bump = event.bump)]
    pub event: Box<Account<'info, Event>>,
    #[account(
        init,
        payer = payer,
        space = 8 + WorldAccount::INIT_SPACE,
        seeds = [SEED_ACCT, event.id.to_le_bytes().as_ref(), owner.key().as_ref()],
        bump
    )]
    pub acct: Box<Account<'info, WorldAccount>>,
    pub system_program: Program<'info, System>,
}

/// v3: open_account with a separate rent payer. The payer is recorded, and only it gets the rent back.
pub fn handle_open_account_v2(ctx: Context<OpenAccountV2>) -> Result<()> {
    let t = now()?;
    let e = &mut ctx.accounts.event;
    require!(e.status == STATUS_OPEN || e.is_reality(), IfOnlyError::EventNotOpen);
    let owner = ctx.accounts.owner.key();
    let payer = ctx.accounts.payer.key();
    init_world_account(&mut ctx.accounts.acct, e, owner, ctx.bumps.acct, t);
    ctx.accounts.acct.rent_payer = payer;
    emit!(AccountOpened { event_id: e.id, owner, ts: t, payer });
    Ok(())
}

/// Ends the event: the winning world's pool reserve returns to its vault ledger, and the expected vault pnl
/// (winning vault ledger − allocation) is added to the vault's book value until land_vault realises it.
fn finish_resolution(e: &mut Event, v: &mut Vault, outcome: u8, t: i64) -> Result<u64> {
    let w = outcome as usize;
    let before = perp::snap(e, &[]);
    let reserve = if outcome == YES { e.pool_x } else { e.pool_y };
    e.vault_bal[w] = e.vault_bal[w].checked_add(u2i(reserve)?).ok_or(IfOnlyError::Overflow)?;
    e.pool_x = 0;
    e.pool_y = 0;
    e.status = STATUS_RESOLVED;
    e.outcome = outcome;
    e.resolved_ts = t;
    perp::check_conservation(&before, e, &[], &[w])?;
    if !e.creator_funded {
        let est = to_i64(e.vault_bal[w] as i128 - e.vault_alloc as i128)?;
        e.res_vault_pnl = est;
        v.pending_pnl = v.pending_pnl.saturating_add(est);
    }
    Ok(reserve)
}

#[derive(Accounts)]
pub struct ResolveOracle<'info> {
    #[account(mut, seeds = [SEED_EVENT, event.id.to_le_bytes().as_ref()], bump = event.bump)]
    pub event: Box<Account<'info, Event>>,
    pub oracle: AccountLoader<'info, Oracle>,
    #[account(mut, seeds = [SEED_VAULT], bump = vault.bump)]
    pub vault: Box<Account<'info, Vault>>,
}

/// Anyone, after resolve_ts. Three ways, in order:
/// - Canonical account: remaining account 0 is a Full-verified PriceUpdateV2 for the condition feed (any
///   account owned by the Pyth receiver) with prev_publish_time < resolve_ts <= publish_time. Exactly one Pyth
///   update meets that rule (the first one at or after resolve_ts), so nobody can choose the resolution price.
/// - v4, canonical sample: at once, from the oracle history, the sample whose recorded prev_publish_time <
///   resolve_ts <= its publish time. By the same rule it is that first update (one per feed), read from the
///   pinned feed when someone refreshed the oracle; no Hermes access is needed.
/// - Fallback, only from resolve_ts + RESOLVE_FALLBACK_DELAY: the earliest oracle history sample in
///   [resolve_ts, resolve_ts + RESOLVE_WINDOW].
pub fn handle_resolve_oracle(ctx: Context<ResolveOracle>) -> Result<()> {
    let t = now()?;
    let e = &mut ctx.accounts.event;
    require!(e.kind == KIND_ORACLE, IfOnlyError::NotOracleEvent);
    require!(e.status == STATUS_OPEN, IfOnlyError::EventNotOpen);
    require!(t >= e.resolve_ts, IfOnlyError::TooEarlyToResolve);
    let (price, sample_ts, path) = {
        let info = ctx.accounts.oracle.to_account_info();
        let data = info.try_borrow_data()?;
        require!(data.len() >= ORACLE_SPACE, IfOnlyError::MissingPriceAccounts);
        let o: &Oracle = bytemuck::from_bytes(&data[8..ORACLE_SPACE]);
        let ext = &data[ORACLE_SPACE..];
        require!(o.asset_id == e.cond_asset, IfOnlyError::OracleMismatch);
        if let Some(pu) = ctx.remaining_accounts.first() {
            let p = oracle::read_pyth(pu, &o.feed_id)?;
            require!(p.prev_publish_ts < e.resolve_ts && e.resolve_ts <= p.publish_ts, IfOnlyError::NotResolutionUpdate);
            (p.price, p.publish_ts, 0u8)
        } else {
            let n = (o.hist_len as usize).min(HISTORY_LEN);
            let end = e.resolve_ts.saturating_add(RESOLVE_WINDOW);
            // v4: the stored first update after resolve_ts, if anyone sampled it.
            let mut canon: Option<PriceSample> = None;
            for i in 0..n {
                let s = o.history[i];
                if s.ts >= e.resolve_ts && s.ts <= end && ext_prev(ext, i) < e.resolve_ts && canon.map_or(true, |b| s.ts < b.ts) {
                    canon = Some(s);
                }
            }
            if let Some(s) = canon {
                (s.price, s.ts, 1u8)
            } else {
                // v3: the history fallback opens only RESOLVE_FALLBACK_DELAY after resolve_ts, so the canonical
                // update always wins. It takes the earliest sample at or after resolve_ts, whoever cranks.
                require!(t >= e.resolve_ts.saturating_add(RESOLVE_FALLBACK_DELAY), IfOnlyError::FallbackTooEarly);
                let mut best: Option<PriceSample> = None;
                for i in 0..n {
                    let s = o.history[i];
                    if s.ts >= e.resolve_ts && s.ts <= end && best.map_or(true, |b| s.ts < b.ts) {
                        best = Some(s);
                    }
                }
                let s = best.ok_or(IfOnlyError::NoResolutionSample)?;
                (s.price, s.ts, 2u8)
            }
        }
    };
    let p = oracle::Px { price, conf: 0, publish_ts: sample_ts };
    let yes = if e.cond_cmp == CMP_GTE { p.price >= e.cond_threshold } else { p.price < e.cond_threshold };
    let outcome = if yes { YES } else { NO };
    e.resolved_price = p.price;
    let to_vault = finish_resolution(e, &mut ctx.accounts.vault, outcome, t)?;
    emit!(Resolved {
        event_id: e.id,
        outcome,
        kind: e.kind,
        resolved_price: p.price,
        sample_ts: p.publish_ts,
        pool_to_vault: to_vault,
        by: Pubkey::default(),
        ts: t,
        path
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
    #[account(mut, seeds = [SEED_VAULT], bump = vault.bump)]
    pub vault: Box<Account<'info, Vault>>,
}

/// Manual events: the resolver after resolve_ts, or the admin once MANUAL_FALLBACK_DELAY has passed (a
/// resolver that never acts). Oracle events: the admin, only if nobody resolved from Pyth within an hour.
pub fn handle_resolve_manual(ctx: Context<ResolveManual>, outcome: u8) -> Result<()> {
    let t = now()?;
    require!(outcome <= NO, IfOnlyError::BadOutcome);
    let signer = ctx.accounts.resolver.key();
    let admin = ctx.accounts.config.admin;
    let e = &mut ctx.accounts.event;
    require!(e.status == STATUS_OPEN, IfOnlyError::EventNotOpen);
    match e.kind {
        KIND_MANUAL => {
            if signer == e.resolver {
                require!(t >= e.resolve_ts, IfOnlyError::TooEarlyToResolve);
            } else {
                require_keys_eq!(signer, admin, IfOnlyError::NotResolver);
                require!(t >= e.resolve_ts.saturating_add(MANUAL_FALLBACK_DELAY), IfOnlyError::TooEarlyToResolve);
            }
        }
        KIND_ORACLE => {
            require_keys_eq!(signer, admin, IfOnlyError::NotResolver);
            require!(t >= e.resolve_ts.saturating_add(ORACLE_FALLBACK_DELAY), IfOnlyError::TooEarlyToResolve);
        }
        _ => return err!(IfOnlyError::NotManualEvent),
    }
    let to_vault = finish_resolution(e, &mut ctx.accounts.vault, outcome, t)?;
    emit!(Resolved {
        event_id: e.id,
        outcome,
        kind: e.kind,
        resolved_price: 0,
        sample_ts: 0,
        pool_to_vault: to_vault,
        by: signer,
        ts: t,
        path: 3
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
    let before = perp::snap(e, &[]);
    if is_protocol && e.protocol_bal[w] > 0 {
        p = e.protocol_bal[w] as u64;
        e.protocol_bal[w] = 0;
    }
    if is_creator && e.creator_bal[w] > 0 {
        cr = e.creator_bal[w] as u64;
        e.creator_bal[w] = 0;
    }
    let ds = (p as i128) + (cr as i128);
    require!(before.l[w] - perp::event_ledger(e, w) == ds, IfOnlyError::Conservation);
    let total = p.checked_add(cr).ok_or(IfOnlyError::Overflow)?;
    require!(total > 0, IfOnlyError::NothingToClaim);
    e.total_split = e.total_split.checked_sub(total).ok_or(IfOnlyError::Overflow)?;
    let id = e.id;
    let escrow_before = ctx.accounts.escrow.amount;
    {
        let a = &ctx.accounts;
        push(&a.escrow, &a.claimant_usdc, &a.config, &a.usdc_mint, &a.token_program, total)?;
    }
    check_token_delta(&mut ctx.accounts.escrow, escrow_before, -(total as i128))?;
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
    require!(t >= e.resolved_ts.saturating_add(BOND_DISPUTE_WINDOW), IfOnlyError::BondLocked);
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

#[derive(Accounts)]
pub struct SlashBond<'info> {
    pub admin: Signer<'info>,
    #[account(seeds = [SEED_CONFIG], bump = config.bump, has_one = admin @ IfOnlyError::NotAdmin)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [SEED_VAULT], bump = vault.bump)]
    pub vault: Box<Account<'info, Vault>>,
    #[account(mut, seeds = [SEED_EVENT, event.id.to_le_bytes().as_ref()], bump = event.bump)]
    pub event: Box<Account<'info, Event>>,
}

/// Admin: takes a creator's bond into the LP vault, while the event is open or within the dispute window
/// after resolution (a misleading question, a bad source, an abusive event).
pub fn handle_slash_bond(ctx: Context<SlashBond>) -> Result<()> {
    let t = now()?;
    let e = &mut ctx.accounts.event;
    let amount = e.bond;
    require!(amount > 0, IfOnlyError::NothingToClaim);
    if e.status != STATUS_OPEN {
        require!(t < e.resolved_ts.saturating_add(BOND_DISPUTE_WINDOW), IfOnlyError::DisputeWindowOver);
    }
    e.bond = 0;
    let v = &mut ctx.accounts.vault;
    v.bonds_held = v.bonds_held.checked_sub(amount).ok_or(IfOnlyError::Overflow)?;
    v.free_usdc = v.free_usdc.checked_add(amount).ok_or(IfOnlyError::Overflow)?;
    v.pnl_realized = v.pnl_realized.saturating_add(u2i(amount)?);
    emit!(BondSlashed { event_id: e.id, creator: e.creator, amount, ts: t });
    Ok(())
}

#[derive(Accounts)]
pub struct CloseWorldAccount<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(mut, seeds = [SEED_EVENT, event.id.to_le_bytes().as_ref()], bump = event.bump)]
    pub event: Box<Account<'info, Event>>,
    #[account(
        mut,
        seeds = [SEED_ACCT, event.id.to_le_bytes().as_ref(), owner.key().as_ref()],
        bump = acct.bump,
        has_one = owner @ IfOnlyError::NotOwner
    )]
    pub acct: Box<Account<'info, WorldAccount>>,
}

/// Owner: closes an account that holds nothing in any live world (landed, never funded, or emptied) and
/// refunds its rent to whoever paid it (v3): the owner, or the recorded rent payer passed as remaining
/// account 0. A sponsor's rent therefore never ends up with the wallet it sponsored.
pub fn handle_close_account<'info>(ctx: Context<'_, '_, 'info, 'info, CloseWorldAccount<'info>>) -> Result<()> {
    let refund = ctx.accounts.acct.refund_to();
    let dest = if refund == ctx.accounts.owner.key() {
        ctx.accounts.owner.to_account_info()
    } else {
        let d = ctx.remaining_accounts.first().ok_or(IfOnlyError::RentPayerMismatch)?;
        require_keys_eq!(d.key(), refund, IfOnlyError::RentPayerMismatch);
        require!(d.is_writable, IfOnlyError::RentPayerMismatch);
        d.clone()
    };
    close_checked(&mut ctx.accounts.event, &ctx.accounts.acct, dest, refund)
}

#[derive(Accounts)]
pub struct ReclaimRent<'info> {
    /// The account's recorded rent payer.
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut, seeds = [SEED_EVENT, event.id.to_le_bytes().as_ref()], bump = event.bump)]
    pub event: Box<Account<'info, Event>>,
    #[account(mut, seeds = [SEED_ACCT, event.id.to_le_bytes().as_ref(), acct.owner.as_ref()], bump = acct.bump)]
    pub acct: Box<Account<'info, WorldAccount>>,
}

/// v3, the rent payer: closes an account it paid for, on the same terms as close_account (it holds nothing in
/// any live world), so a sponsor can take back rent that abandoned wallets leave locked.
pub fn handle_reclaim_rent(ctx: Context<ReclaimRent>) -> Result<()> {
    let payer = ctx.accounts.payer.key();
    let a = &ctx.accounts.acct;
    require!(a.rent_payer != Pubkey::default() && a.rent_payer == payer && payer != a.owner, IfOnlyError::NotRentPayer);
    let dest = ctx.accounts.payer.to_account_info();
    close_checked(&mut ctx.accounts.event, &ctx.accounts.acct, dest, payer)
}

pub fn close_checked<'info>(e: &mut Account<'info, Event>, a: &Account<'info, WorldAccount>, dest: AccountInfo<'info>, refund: Pubkey) -> Result<()> {
    let t = now()?;
    let live: &[usize] = if a.landed {
        &[]
    } else if e.is_reality() {
        &[0]
    } else {
        match e.status {
            STATUS_OPEN => &[0, 1],
            STATUS_RESOLVED => {
                if e.outcome == YES {
                    &[0]
                } else {
                    &[1]
                }
            }
            _ => &[],
        }
    };
    for &w in live {
        require!(a.bal[w] == 0 && !a.has_positions(w), IfOnlyError::AccountNotEmpty);
    }
    if !a.landed && !a.idle && !e.is_reality() && e.status != STATUS_LANDED {
        e.n_open = e.n_open.saturating_sub(1);
    }
    e.n_accounts = e.n_accounts.saturating_sub(1);
    emit!(AccountClosed { event_id: e.id, owner: a.owner, ts: t, refund_to: refund });
    a.close(dest)
}
