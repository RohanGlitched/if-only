use anchor_lang::prelude::*;
use anchor_spl::token_interface::{Mint, TokenAccount, TokenInterface};

use crate::errors::IfOnlyError;
use crate::events::*;
use crate::instructions::lifecycle::{init_world_account, mark_funded};
use crate::oracle;
use crate::perp::{self, to_i64, to_u64, u2i};
use crate::pmamm;
use crate::state::*;
use crate::util::{check_token_delta, now, pull, push};

// ------------------------------------------------------------------ split / merge

#[derive(Accounts)]
pub struct MoveUsdc<'info> {
    pub owner: Signer<'info>,
    #[account(seeds = [SEED_CONFIG], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [SEED_EVENT, event.id.to_le_bytes().as_ref()], bump = event.bump)]
    pub event: Box<Account<'info, Event>>,
    #[account(
        mut,
        seeds = [SEED_ACCT, event.id.to_le_bytes().as_ref(), owner.key().as_ref()],
        bump = acct.bump,
        has_one = owner @ IfOnlyError::NotOwner
    )]
    pub acct: Box<Account<'info, WorldAccount>>,
    #[account(mut, address = event.escrow @ IfOnlyError::WrongEscrow)]
    pub escrow: Box<InterfaceAccount<'info, TokenAccount>>,
    /// The owner's USDC account (source for split, destination for merge).
    #[account(mut, token::mint = usdc_mint, token::token_program = token_program)]
    pub owner_usdc: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(address = config.usdc_mint @ IfOnlyError::WrongMint)]
    pub usdc_mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(address = config.token_program @ IfOnlyError::WrongTokenProgram)]
    pub token_program: Interface<'info, TokenInterface>,
}

/// Worlds a split/merge touches: both while open, the winning world after resolution (and in Reality).
fn live_worlds(e: &Event) -> Result<(bool, usize)> {
    match e.status {
        STATUS_OPEN => Ok((true, 0)),
        STATUS_RESOLVED => Ok((false, e.outcome as usize)),
        _ => err!(IfOnlyError::EventLanded),
    }
}

fn worlds_of(both: bool, w: usize) -> &'static [usize] {
    if both {
        &[0, 1]
    } else if w == 0 {
        &[0]
    } else {
        &[1]
    }
}

/// Initial-margin test after an action that lowers a world's balance (merge, swap out of a world), for each
/// world of `worlds` with positions. This adds risk, so every market with a position there needs a fresh price.
/// Loads prices only if needed.
fn check_margin(
    event: &Event,
    acct: &WorldAccount,
    worlds: &[usize],
    rem: &[AccountInfo],
    program_id: &Pubkey,
    cfg: &Config,
    t: i64,
) -> Result<()> {
    if !worlds.iter().any(|&w| acct.has_positions(w)) {
        return Ok(());
    }
    let prices = oracle::load_prices(event, rem, program_id, t, cfg.max_staleness)?;
    for &w in worlds {
        if acct.has_positions(w) {
            for m in 0..event.n_markets as usize {
                if acct.pos[w][m].size != 0 {
                    prices.require_fresh(m, cfg)?;
                }
            }
            require!(perp::margin_ok(event, acct, w, &prices.px, cfg)?, IfOnlyError::InsufficientMargin);
        }
    }
    Ok(())
}

use crate::perp::clamp_to_condition;

pub fn handle_split(ctx: Context<MoveUsdc>, usdc: u64) -> Result<()> {
    let t = now()?;
    require!(usdc > 0, IfOnlyError::ZeroAmount);
    require!(!ctx.accounts.acct.landed, IfOnlyError::AlreadyLanded);
    let (both, w) = live_worlds(&ctx.accounts.event)?;
    let amt = u2i(usdc)?;
    let escrow_before = ctx.accounts.escrow.amount;
    let before = perp::snap(&ctx.accounts.event, &[&ctx.accounts.acct]);
    {
        let a = &ctx.accounts;
        pull(&a.owner_usdc, &a.escrow, &a.owner, &a.usdc_mint, &a.token_program, usdc)?;
    }
    let acct = &mut ctx.accounts.acct;
    let e = &mut ctx.accounts.event;
    for &x in worlds_of(both, w) {
        acct.bal[x] = acct.bal[x].checked_add(amt).ok_or(IfOnlyError::Overflow)?;
    }
    e.total_split = e.total_split.checked_add(usdc).ok_or(IfOnlyError::Overflow)?;
    mark_funded(acct, e);
    perp::check_conservation(&before, e, &[acct], worlds_of(both, w))?;
    check_token_delta(&mut ctx.accounts.escrow, escrow_before, usdc as i128)?;
    let (acct, e) = (&ctx.accounts.acct, &ctx.accounts.event);
    emit!(Split {
        event_id: e.id,
        owner: acct.owner,
        usdc,
        both_worlds: both,
        bal_yes: acct.bal[0],
        bal_no: acct.bal[1],
        total_split: e.total_split,
        ts: t
    });
    Ok(())
}

/// Remaining accounts: price accounts for the event's markets (needed only if the account has positions).
pub fn handle_merge<'info>(ctx: Context<'_, '_, 'info, 'info, MoveUsdc<'info>>, usdc: u64) -> Result<()> {
    let t = now()?;
    require!(usdc > 0, IfOnlyError::ZeroAmount);
    require!(!ctx.accounts.acct.landed, IfOnlyError::AlreadyLanded);
    let (both, w) = live_worlds(&ctx.accounts.event)?;
    let amt = u2i(usdc)?;
    let worlds = worlds_of(both, w);
    let escrow_before = ctx.accounts.escrow.amount;
    let before = perp::snap(&ctx.accounts.event, &[&ctx.accounts.acct]);
    {
        let acct = &mut ctx.accounts.acct;
        for &x in worlds {
            require!(acct.bal[x] >= amt, IfOnlyError::InsufficientBalance);
            acct.bal[x] = acct.bal[x].checked_sub(amt).ok_or(IfOnlyError::Overflow)?;
        }
        perp::update_ema(&mut ctx.accounts.event, t, ctx.accounts.config.ema_tau());
        check_margin(&ctx.accounts.event, acct, worlds, ctx.remaining_accounts, ctx.program_id, &ctx.accounts.config, t)?;
        let e = &mut ctx.accounts.event;
        e.total_split = e.total_split.checked_sub(usdc).ok_or(IfOnlyError::Overflow)?;
        perp::check_conservation(&before, e, &[acct], worlds)?;
    }
    {
        let a = &ctx.accounts;
        push(&a.escrow, &a.owner_usdc, &a.config, &a.usdc_mint, &a.token_program, usdc)?;
    }
    check_token_delta(&mut ctx.accounts.escrow, escrow_before, -(usdc as i128))?;
    let a = &ctx.accounts;
    emit!(Merged {
        event_id: a.event.id,
        owner: a.acct.owner,
        usdc,
        both_worlds: both,
        bal_yes: a.acct.bal[0],
        bal_no: a.acct.bal[1],
        total_split: a.event.total_split,
        ts: t
    });
    Ok(())
}

// ------------------------------------------------------------------ swap

#[derive(Accounts)]
pub struct UserAction<'info> {
    pub owner: Signer<'info>,
    #[account(seeds = [SEED_CONFIG], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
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

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy)]
pub struct SwapQuote {
    pub amount_out: u64,
    pub fee: u64,
    /// P(YES) after the swap, 6dp.
    pub p_yes_after: u64,
    pub pool_x_after: u64,
    pub pool_y_after: u64,
    pub pool_l: f64,
}

struct SwapCalc {
    decay: pmamm::Decay,
    fee: u64,
    res: pmamm::SwapResult,
}

fn calc_swap(e: &Event, dir: u8, amount_in: u64, cfg: &Config, t: i64) -> Result<SwapCalc> {
    // v3: the fee rises toward resolution, when the pool's odds lag the oracle the most.
    let swap_fee_bps = cfg.swap_fee_at(e.pool_t0, e.resolve_ts, t);
    require!(dir <= 1, IfOnlyError::BadDirection);
    require!(amount_in > 0, IfOnlyError::ZeroAmount);
    require!(e.pool_x > 0 && e.pool_y > 0, IfOnlyError::PoolEmpty);
    let l_t = pmamm::liquidity_at(e.pool_l0, e.pool_t0, e.resolve_ts, t);
    let d = pmamm::decay(e.pool_x, e.pool_y, e.pool_l_last, l_t);
    // Bounds the input so the f64 solver only sees sane values (and no amount near 2^63 gets this far).
    require!(
        (amount_in as u128) <= MAX_SWAP_RESERVE_MULT * (d.x as u128 + d.y as u128),
        IfOnlyError::SwapTooLarge
    );
    let fee = (amount_in as u128 * swap_fee_bps as u128 / BPS as u128) as u64;
    let delta = amount_in - fee;
    let res = pmamm::swap(d.x, d.y, d.l, dir, delta).ok_or(IfOnlyError::SwapTooLarge)?;
    Ok(SwapCalc { decay: d, fee, res })
}

#[derive(Accounts)]
pub struct QuoteSwap<'info> {
    #[account(seeds = [SEED_CONFIG], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(seeds = [SEED_EVENT, event.id.to_le_bytes().as_ref()], bump = event.bump)]
    pub event: Box<Account<'info, Event>>,
}

/// Read-only quote of `swap` at the current time (simulate it; the result is the return data).
pub fn handle_quote_swap(ctx: Context<QuoteSwap>, dir: u8, amount_in: u64) -> Result<SwapQuote> {
    let e = &ctx.accounts.event;
    let cfg = &ctx.accounts.config;
    let t = now()?;
    require!(e.status == STATUS_OPEN, IfOnlyError::EventNotOpen);
    require!(t < e.close_ts, IfOnlyError::TradingClosed);
    require!(t < e.swap_cutoff(cfg.swap_cutoff_min as i64), IfOnlyError::SwapsClosed);
    let c = calc_swap(e, dir, amount_in, cfg, t)?;
    Ok(SwapQuote {
        amount_out: c.res.out,
        fee: c.fee,
        p_yes_after: pmamm::to_ppm(pmamm::price(c.res.x, c.res.y, c.decay.l)),
        pool_x_after: c.res.x,
        pool_y_after: c.res.y,
        pool_l: c.decay.l,
    })
}

/// dir 0: pay NO$, receive YES$ (bet YES). dir 1: pay YES$, receive NO$ (bet NO).
/// Remaining accounts: price accounts (needed only if the account has positions in the paying world).
pub fn handle_swap<'info>(ctx: Context<'_, '_, 'info, 'info, UserAction<'info>>, dir: u8, amount_in: u64, min_out: u64) -> Result<()> {
    let t = now()?;
    let cfg = &ctx.accounts.config;
    require!(!cfg.paused, IfOnlyError::Paused);
    let e = &mut ctx.accounts.event;
    let acct = &mut ctx.accounts.acct;
    require!(e.status == STATUS_OPEN, IfOnlyError::EventNotOpen);
    require!(t < e.close_ts, IfOnlyError::TradingClosed);
    require!(t < e.swap_cutoff(cfg.swap_cutoff_min as i64), IfOnlyError::SwapsClosed);
    let amt = u2i(amount_in)?;
    let (in_w, out_w) = if dir == 0 { (NO as usize, YES as usize) } else { (YES as usize, NO as usize) };
    require!(acct.bal[in_w] >= amt, IfOnlyError::InsufficientBalance);
    let c = calc_swap(e, dir, amount_in, cfg, t)?;
    require!(c.res.out >= min_out, IfOnlyError::MinOutNotMet);
    let before = perp::snap(e, &[acct]);

    // Time decay: released reserves go back to the vault ledger of each world.
    e.vault_bal[0] = e.vault_bal[0].checked_add(u2i(c.decay.released_x)?).ok_or(IfOnlyError::Overflow)?;
    e.vault_bal[1] = e.vault_bal[1].checked_add(u2i(c.decay.released_y)?).ok_or(IfOnlyError::Overflow)?;
    e.pool_l_last = c.decay.l;

    // Input: delta to the pool, fee to the ledgers. Output: from the pool to the trader.
    let net_in = amt.checked_sub(u2i(c.fee)?).ok_or(IfOnlyError::Overflow)?;
    acct.bal[in_w] = acct.bal[in_w].checked_sub(net_in).ok_or(IfOnlyError::Overflow)?;
    perp::charge_fee(e, acct, in_w, c.fee, cfg)?;
    e.pool_x = c.res.x;
    e.pool_y = c.res.y;
    acct.bal[out_w] = acct.bal[out_w].checked_add(u2i(c.res.out)?).ok_or(IfOnlyError::Overflow)?;
    require!(acct.bal[in_w] >= 0, IfOnlyError::InsufficientBalance);
    perp::check_conservation(&before, e, &[acct], &[0, 1])?;
    e.pool_volume = e.pool_volume.saturating_add(amount_in);
    if in_w == 0 {
        e.pool_fees_yes = e.pool_fees_yes.saturating_add(c.fee);
    } else {
        e.pool_fees_no = e.pool_fees_no.saturating_add(c.fee);
    }

    perp::update_ema(e, t, cfg.ema_tau());
    check_margin(e, acct, &[in_w], ctx.remaining_accounts, ctx.program_id, cfg, t)?;

    emit!(Swapped {
        event_id: e.id,
        owner: acct.owner,
        dir,
        amount_in,
        fee: c.fee,
        amount_out: c.res.out,
        pool_x: e.pool_x,
        pool_y: e.pool_y,
        pool_l: e.pool_l_last,
        p_yes: pmamm::to_ppm(pmamm::price(e.pool_x, e.pool_y, e.pool_l_last)),
        released_yes: c.decay.released_x,
        released_no: c.decay.released_y,
        bal_yes: acct.bal[0],
        bal_no: acct.bal[1],
        ts: t
    });
    Ok(())
}

// ------------------------------------------------------------------ trade

/// The fill bound of a trade.
#[derive(Clone, Copy)]
pub enum Limit {
    /// v1 `trade`: the fill may deviate at most this many bps from the mark before the trade.
    SlippageBps(u16),
    /// v3 `trade_v2`: the worst acceptable fill price (highest for a buy, lowest for a sell).
    WorstPrice(u64),
}

/// Remaining accounts: [oracle, pyth] for every market of the event, in market order.
pub fn handle_trade<'info>(
    ctx: Context<'_, '_, 'info, 'info, UserAction<'info>>,
    world: u8,
    market_idx: u8,
    size_delta: i64,
    max_slippage_bps: u16,
) -> Result<()> {
    // v4: the legacy limit is measured from the pre-trade mark and can be sandwiched; it can be switched off.
    require!(!ctx.accounts.config.legacy_trade_off, IfOnlyError::LegacyTradeDisabled);
    trade_core(ctx, world, market_idx, size_delta, Limit::SlippageBps(max_slippage_bps))
}

/// v3: like `trade`, bounded by a worst acceptable fill price computed when the user signs. A front-run that
/// moves the skew before the trade cannot make it fill worse than that price.
pub fn handle_trade_v2<'info>(
    ctx: Context<'_, '_, 'info, 'info, UserAction<'info>>,
    world: u8,
    market_idx: u8,
    size_delta: i64,
    worst_price: u64,
) -> Result<()> {
    trade_core(ctx, world, market_idx, size_delta, Limit::WorstPrice(worst_price))
}

fn trade_core<'info>(
    ctx: Context<'_, '_, 'info, 'info, UserAction<'info>>,
    world: u8,
    market_idx: u8,
    size_delta: i64,
    limit: Limit,
) -> Result<()> {
    let t = now()?;
    let slot = Clock::get()?.slot;
    let cfg = &ctx.accounts.config;
    let e = &mut ctx.accounts.event;
    let acct = &mut ctx.accounts.acct;
    require!(world <= NO, IfOnlyError::BadWorld);
    require!((market_idx as usize) < e.n_markets as usize, IfOnlyError::BadMarket);
    require!(size_delta != 0, IfOnlyError::ZeroAmount);
    require!(!acct.landed, IfOnlyError::AlreadyLanded);
    let w = world as usize;
    let m = market_idx as usize;

    let old = acct.pos[w][m];
    let new_size = old.size.checked_add(size_delta).ok_or(IfOnlyError::Overflow)?;
    let reducing = perp::is_reducing(old.size, new_size);

    if e.is_reality() {
        require!(w == 0, IfOnlyError::RealityWorldOnly);
    } else {
        match e.status {
            STATUS_OPEN => require!(t < e.close_ts || reducing, IfOnlyError::TradingClosed),
            STATUS_RESOLVED => {
                require!(world == e.outcome, IfOnlyError::LosingWorld);
                require!(reducing, IfOnlyError::ReduceOnly);
            }
            _ => return err!(IfOnlyError::EventLanded),
        }
    }
    require!(!cfg.paused || reducing, IfOnlyError::Paused);
    // v4: the premium EMA first sees the skew held until now, then this trade.
    perp::update_ema(e, t, cfg.ema_tau());

    let prices = oracle::load_prices(e, ctx.remaining_accounts, ctx.program_id, t, cfg.max_staleness)?;
    if !reducing {
        // v3: the margin test values every position in the world, so every one of those prices must be fresh.
        prices.require_fresh(m, cfg)?;
        for i in 0..e.n_markets as usize {
            if i != m && acct.pos[w][i].size != 0 {
                prices.require_fresh(i, cfg)?;
            }
        }
    }
    let s = prices.px[m];
    let ss = e.markets[m].skew_scale;
    let skew = e.markets[m].worlds[w].skew;
    skew.checked_add(size_delta).ok_or(IfOnlyError::Overflow)?;
    // v3: a risk-reducing trade is never blocked by the premium cap, so a minority position can always exit.
    require!(reducing || !perp::over_cap(skew, size_delta, ss, cfg.max_premium_bps), IfOnlyError::PremiumCap);
    let before = perp::snap(e, &[acct]);

    let fill = clamp_to_condition(e, w, m, perp::fill_price(s, skew, size_delta, ss)?);
    match limit {
        Limit::SlippageBps(bps) => {
            let mark_before = perp::mark(s, skew, ss)?;
            let dev = (fill as i128 - mark_before as i128).abs();
            require!(dev * BPS <= bps as i128 * mark_before as i128, IfOnlyError::SlippageExceeded);
        }
        Limit::WorstPrice(p) => {
            let ok = if size_delta > 0 { fill <= p } else { fill >= p };
            require!(ok, IfOnlyError::WorstPriceExceeded);
        }
    }
    // v4: every trade (reductions too) marks the slot, so a liquidation in this market waits for a later slot
    // and can never follow a skew push in the same slot or transaction. (Liquidations no longer move the skew,
    // so a trade after one in the same slot gains nothing; v3's TradeAfterLiquidation check is gone.)
    e.last_risk_slot[m] = slot as u32;

    let (new, pnl) = perp::apply_fill(old, size_delta, fill)?;
    acct.pos[w][m] = new;
    let notional = perp::notional(size_delta, fill);
    {
        let mw = &mut e.markets[m].worlds[w];
        perp::update_market_world(mw, old, new)?;
        mw.volume_usd = mw.volume_usd.saturating_add(to_u64(notional)?);
    }
    if !reducing {
        require!(notional >= MIN_NOTIONAL, IfOnlyError::NotionalTooSmall);
    }
    let (applied, haircut) = perp::settle_pnl(e, acct, w, pnl)?;
    let mut fee = to_u64(notional * cfg.taker_fee_bps as i128 / BPS)?;
    if reducing {
        // A risk-reducing trade never drives the balance negative through its own fee.
        fee = fee.min(acct.bal[w].max(0) as u64);
    }
    perp::charge_fee(e, acct, w, fee, cfg)?;
    e.trades = e.trades.saturating_add(1);

    if !reducing {
        require!(perp::margin_ok(e, acct, w, &prices.px, cfg)?, IfOnlyError::InsufficientMargin);
        require!(perp::vault_guard_ok(e, w, &prices.px)?, IfOnlyError::VaultGuard);
    }
    perp::absorb_bad_debt(e, acct, w)?;
    perp::check_conservation(&before, e, &[acct], &[w])?;

    let mw = e.markets[m].worlds[w];
    emit!(Traded {
        event_id: e.id,
        world,
        market_idx,
        asset_id: e.markets[m].asset_id,
        owner: acct.owner,
        size_delta,
        oracle_price: s,
        fill_price: fill,
        notional: to_u64(notional)?,
        fee,
        realized_pnl: applied,
        haircut,
        new_size: new.size,
        new_entry: new.entry,
        bal_after: acct.bal[w],
        post_skew: mw.skew,
        post_premium: perp::premium_ppm(mw.skew, ss),
        post_mark: perp::mark(s, mw.skew, ss)?,
        oi_long: mw.oi_long,
        oi_short: mw.oi_short,
        ts: t
    });
    Ok(())
}

// ------------------------------------------------------------------ liquidate

#[derive(Accounts)]
pub struct Liquidate<'info> {
    #[account(mut)]
    pub liquidator: Signer<'info>,
    #[account(seeds = [SEED_CONFIG], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [SEED_EVENT, event.id.to_le_bytes().as_ref()], bump = event.bump)]
    pub event: Box<Account<'info, Event>>,
    #[account(mut, seeds = [SEED_ACCT, event.id.to_le_bytes().as_ref(), acct.owner.as_ref()], bump = acct.bump)]
    pub acct: Box<Account<'info, WorldAccount>>,
    /// The liquidator's own account in this event; receives the caller reward in the same world.
    #[account(
        init_if_needed,
        payer = liquidator,
        space = 8 + WorldAccount::INIT_SPACE,
        seeds = [SEED_ACCT, event.id.to_le_bytes().as_ref(), liquidator.key().as_ref()],
        bump
    )]
    pub liquidator_acct: Box<Account<'info, WorldAccount>>,
    pub system_program: Program<'info, System>,
}

/// Anyone: closes every position of `acct` in `world` if its equity there is below maintenance.
/// v4:
/// - Trigger: equity on the skew curve at the time-weighted skew (premium EMA, `config.liq_ema_secs`) < MM.
///   It counts the premium a position can realise, and a push has to be held in the open for minutes to move it.
/// - Fill: each position closes at the worse, for the account, of the live curve exit and the EMA curve exit,
///   so the fill is never better than either: nobody can push the curve to improve a liquidation, and a
///   lagging EMA never pays more than the curve.
/// - The position moves to the world vault's backstop: OI and Σ size·entry drop, the skew stays where it is.
///   No free skew move: a push before the liquidation and its unwind after are a closed loop on the curve.
/// - It waits for a slot after any trade in the markets it closes.
/// Remaining accounts: price accounts for the event's markets.
pub fn handle_liquidate<'info>(ctx: Context<'_, '_, 'info, 'info, Liquidate<'info>>, world: u8) -> Result<()> {
    let t = now()?;
    require!(world <= NO, IfOnlyError::BadWorld);
    let liq_key = ctx.accounts.liquidator.key();
    require_keys_neq!(liq_key, ctx.accounts.acct.owner, IfOnlyError::SelfLiquidation);
    let w = world as usize;
    let cfg = &ctx.accounts.config;
    let e = &mut ctx.accounts.event;
    let acct = &mut ctx.accounts.acct;
    require!(!acct.landed, IfOnlyError::AlreadyLanded);
    if e.is_reality() {
        require!(w == 0, IfOnlyError::RealityWorldOnly);
    } else {
        match e.status {
            STATUS_OPEN => {}
            STATUS_RESOLVED => require!(world == e.outcome, IfOnlyError::LosingWorld),
            _ => return err!(IfOnlyError::EventLanded),
        }
    }
    let la = &mut ctx.accounts.liquidator_acct;
    if la.owner == Pubkey::default() {
        init_world_account(la, e, liq_key, ctx.bumps.liquidator_acct, t);
    }

    perp::update_ema(e, t, cfg.ema_tau());
    let prices = oracle::load_prices(e, ctx.remaining_accounts, ctx.program_id, t, cfg.max_staleness)?;
    require!(acct.has_positions(w), IfOnlyError::NotLiquidatable);
    let (liq, r) = perp::liquidatable(e, acct, w, &prices.px, cfg)?;
    require!(liq, IfOnlyError::NotLiquidatable);
    let slot = Clock::get()?.slot;
    for m in 0..e.n_markets as usize {
        if acct.pos[w][m].size != 0 {
            require!(e.last_risk_slot[m] != slot as u32 || slot == 0, IfOnlyError::LiquidationSameSlot);
        }
    }
    let before = perp::snap(e, &[acct, la]);

    let mut notional_closed: i128 = 0;
    let mut pnl_total: i64 = 0;
    let mut haircut_total: u64 = 0;
    for m in 0..e.n_markets as usize {
        let old = acct.pos[w][m];
        if old.size == 0 {
            continue;
        }
        let q = old.size.checked_neg().ok_or(IfOnlyError::Overflow)?;
        let ss = e.markets[m].skew_scale;
        let live = clamp_to_condition(e, w, m, perp::fill_price(prices.px[m], e.markets[m].worlds[w].skew, q, ss)?);
        let ema = clamp_to_condition(e, w, m, perp::fill_price(prices.px[m], perp::ema_skew(e, w, m), q, ss)?);
        // A long sells (q < 0): the lower price; a short buys back: the higher one.
        let fill = if q < 0 { live.min(ema) } else { live.max(ema) };
        let (new, pnl) = perp::apply_fill(old, q, fill)?;
        acct.pos[w][m] = new;
        let n = perp::notional(q, fill);
        notional_closed += n;
        {
            let mw = &mut e.markets[m].worlds[w];
            perp::update_market_world_keep_skew(mw, old, new)?;
            mw.volume_usd = mw.volume_usd.saturating_add(to_u64(n)?);
        }
        let (applied, hc) = perp::settle_pnl(e, acct, w, pnl)?;
        pnl_total = pnl_total.saturating_add(applied);
        haircut_total = haircut_total.saturating_add(hc);
    }

    require!(notional_closed > 0, IfOnlyError::LiquidationCapped);

    let penalty = to_u64(notional_closed * cfg.liq_penalty_bps as i128 / BPS)?;
    let take = penalty.min(acct.bal[w].max(0) as u64);
    // A landed liquidator account can no longer be credited; its share stays with the world vault.
    let reward = if la.landed { 0 } else { (take as u128 * cfg.liq_caller_pct as u128 / 100) as u64 };
    acct.bal[w] = acct.bal[w].checked_sub(u2i(take)?).ok_or(IfOnlyError::Overflow)?;
    e.vault_bal[w] = e.vault_bal[w].checked_add(u2i(take - reward)?).ok_or(IfOnlyError::Overflow)?;
    la.bal[w] = la.bal[w].checked_add(u2i(reward)?).ok_or(IfOnlyError::Overflow)?;
    if reward > 0 {
        mark_funded(la, e);
    }
    let bad = perp::absorb_bad_debt(e, acct, w)?;
    perp::check_conservation(&before, e, &[acct, la], &[w])?;

    emit!(Liquidated {
        event_id: e.id,
        world,
        owner: acct.owner,
        liquidator: liq_key,
        equity_before: to_i64(r.equity)?,
        mm_before: to_u64(r.mm.max(0))?,
        notional_closed: to_u64(notional_closed)?,
        realized_pnl: pnl_total,
        penalty: take,
        caller_reward: reward,
        bad_debt: bad,
        bal_after: acct.bal[w],
        ts: t,
        haircut: haircut_total
    });
    Ok(())
}
