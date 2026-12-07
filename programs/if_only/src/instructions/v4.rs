//! Program v4 (pass after judging round 3): vault-owned pool re-pricing, donations to the LP book, the
//! liquidation backstop's unwind, the keeper's rent sweep, the oracle history extension and the v4 flags.

use anchor_lang::prelude::*;
use anchor_spl::token_interface::{Mint, TokenAccount, TokenInterface};

use crate::errors::IfOnlyError;
use crate::events::*;
use crate::instructions::lifecycle::close_checked;
use crate::instructions::vault::book_value;
use crate::perp;
use crate::pmamm;
use crate::state::*;
use crate::util::{check_token_delta, now, pull};

// ------------------------------------------------------------------ reprice_pool

#[derive(Accounts)]
pub struct RepricePool<'info> {
    pub keeper: Signer<'info>,
    #[account(seeds = [SEED_CONFIG], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [SEED_EVENT, event.id.to_le_bytes().as_ref()], bump = event.bump)]
    pub event: Box<Account<'info, Event>>,
}

/// Keeper: re-centres the pm-AMM at `target_p_bps` (P(YES), bps) at the current liquidity, inside the vault's
/// own books. The reserves move to the curve point of the target price at the same L, and the differences come
/// from or go to `vault_bal` of the same world, so in each world pool reserve + vault ledger is unchanged (and
/// every other ledger and the escrow). The vault's value in either outcome is the same before and after; what
/// changes is that the next trader meets a pool at fair value, so the re-pricing gap (LVR) stays with the LP
/// instead of going to whoever trades the pool back to fair. Bounds: open vault-funded events before the swap
/// cut-off, 1%-99%, and at most `config.reprice_max_bps` of probability per call.
pub fn handle_reprice_pool(ctx: Context<RepricePool>, target_p_bps: u16) -> Result<()> {
    let t = now()?;
    let cfg = &ctx.accounts.config;
    require_keys_eq!(ctx.accounts.keeper.key(), cfg.keeper, IfOnlyError::NotKeeper);
    let e = &mut ctx.accounts.event;
    require!(
        e.status == STATUS_OPEN && !e.is_reality() && !e.creator_funded && t < e.close_ts && t < e.swap_cutoff(cfg.swap_cutoff_min as i64),
        IfOnlyError::RepriceNotAllowed
    );
    require!((100..=9_900).contains(&target_p_bps), IfOnlyError::BadProbability);
    require!(e.pool_x > 0 && e.pool_y > 0, IfOnlyError::PoolEmpty);
    let before = perp::snap(e, &[]);

    // Decay first, exactly as a swap would: released reserves go back to the vault ledgers.
    let l_t = pmamm::liquidity_at(e.pool_l0, e.pool_t0, e.resolve_ts, t);
    let d = pmamm::decay(e.pool_x, e.pool_y, e.pool_l_last, l_t);
    let p_before = pmamm::price(d.x, d.y, d.l);
    let target = target_p_bps as f64 / BPS as f64;
    let max_move = cfg.reprice_max() as f64 / BPS as f64;
    require!((target - p_before).abs() <= max_move + 1e-9, IfOnlyError::RepriceTooFar);
    let (nx, ny) = pmamm::init_reserves(d.l, target);
    require!(nx > 0 && ny > 0, IfOnlyError::PoolEmpty);

    let dx = d.x as i128 - nx as i128; // > 0: YES$ leaves the pool for the YES vault ledger
    let dy = d.y as i128 - ny as i128;
    let vy = e.vault_bal[0] as i128 + d.released_x as i128 + dx;
    let vn = e.vault_bal[1] as i128 + d.released_y as i128 + dy;
    require!(vy >= 0 && vn >= 0, IfOnlyError::VaultInsufficientFree);
    e.vault_bal[0] = perp::to_i64(vy)?;
    e.vault_bal[1] = perp::to_i64(vn)?;
    e.pool_x = nx;
    e.pool_y = ny;
    e.pool_l_last = d.l;
    perp::check_conservation(&before, e, &[], &[0, 1])?;

    emit!(PoolRepriced {
        event_id: e.id,
        p_before: pmamm::to_ppm(p_before),
        p_after: pmamm::to_ppm(pmamm::price(nx, ny, d.l)),
        pool_x: nx,
        pool_y: ny,
        pool_l: d.l,
        vault_delta_yes: perp::to_i64(dx + d.released_x as i128)?,
        vault_delta_no: perp::to_i64(dy + d.released_y as i128)?,
        released_yes: d.released_x,
        released_no: d.released_y,
        ts: t
    });
    Ok(())
}

// ------------------------------------------------------------------ vault_donate

#[derive(Accounts)]
pub struct VaultDonate<'info> {
    pub donor: Signer<'info>,
    #[account(seeds = [SEED_CONFIG], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [SEED_VAULT], bump = vault.bump)]
    pub vault: Box<Account<'info, Vault>>,
    #[account(address = config.usdc_mint @ IfOnlyError::WrongMint)]
    pub usdc_mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(mut, token::mint = usdc_mint, token::authority = donor, token::token_program = token_program)]
    pub donor_usdc: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mut, address = config.vault_usdc)]
    pub vault_usdc: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(address = config.token_program @ IfOnlyError::WrongTokenProgram)]
    pub token_program: Interface<'info, TokenInterface>,
}

/// Anyone: adds USDC to the vault's free balance without minting shares, so every LP's share price rises
/// (e.g. the house returning its bots' profit to the LPs).
pub fn handle_vault_donate(ctx: Context<VaultDonate>, usdc: u64) -> Result<()> {
    require!(usdc > 0, IfOnlyError::ZeroAmount);
    require!(ctx.accounts.vault.total_shares > 0, IfOnlyError::VaultNoShares);
    let t = now()?;
    let before = ctx.accounts.vault_usdc.amount;
    {
        let a = &ctx.accounts;
        pull(&a.donor_usdc, &a.vault_usdc, &a.donor, &a.usdc_mint, &a.token_program, usdc)?;
    }
    check_token_delta(&mut ctx.accounts.vault_usdc, before, usdc as i128)?;
    let v = &mut ctx.accounts.vault;
    v.free_usdc = v.free_usdc.checked_add(usdc).ok_or(IfOnlyError::Overflow)?;
    v.donated = v.donated.checked_add(usdc).ok_or(IfOnlyError::Overflow)?;
    emit!(VaultDonated {
        donor: ctx.accounts.donor.key(),
        usdc,
        donated_total: v.donated,
        total_shares: v.total_shares,
        book_value: book_value(v),
        ts: t
    });
    Ok(())
}

// ------------------------------------------------------------------ unwind_backstop

#[derive(Accounts)]
pub struct UnwindBackstop<'info> {
    pub keeper: Signer<'info>,
    #[account(seeds = [SEED_CONFIG], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [SEED_EVENT, event.id.to_le_bytes().as_ref()], bump = event.bump)]
    pub event: Box<Account<'info, Event>>,
}

/// Keeper: shrinks the vault backstop's implicit position (skew − Σ size, left by liquidations) by
/// `size_delta`, toward zero. The vault trades with itself, so no balance moves; only the pricing skew does,
/// exactly as a normal close of that size would move it. Mostly for Reality, which never lands.
pub fn handle_unwind_backstop(ctx: Context<UnwindBackstop>, world: u8, market_idx: u8, size_delta: i64) -> Result<()> {
    let t = now()?;
    let cfg = &ctx.accounts.config;
    require_keys_eq!(ctx.accounts.keeper.key(), cfg.keeper, IfOnlyError::NotKeeper);
    let e = &mut ctx.accounts.event;
    require!(world <= NO, IfOnlyError::BadWorld);
    require!((market_idx as usize) < e.n_markets as usize, IfOnlyError::BadMarket);
    require!(e.status != STATUS_LANDED, IfOnlyError::EventLanded);
    let (w, m) = (world as usize, market_idx as usize);
    let b = perp::backstop_size(&e.markets[m].worlds[w]);
    let nb = b + size_delta as i128;
    require!(size_delta != 0 && nb.abs() < b.abs() && (nb == 0 || (nb > 0) == (b > 0)), IfOnlyError::BackstopNotReducing);
    perp::update_ema(e, t, cfg.ema_tau());
    let mw = &mut e.markets[m].worlds[w];
    mw.skew = mw.skew.checked_add(size_delta).ok_or(IfOnlyError::Overflow)?;
    let post_skew = mw.skew;
    e.last_risk_slot[m] = Clock::get()?.slot as u32;
    emit!(BackstopUnwound {
        event_id: e.id,
        world,
        market_idx,
        size_delta,
        backstop_after: perp::to_i64(nb)?,
        post_skew,
        ts: t
    });
    Ok(())
}

// ------------------------------------------------------------------ sweep_rent

#[derive(Accounts)]
pub struct SweepRent<'info> {
    /// The account's rent payer, or the keeper on its behalf.
    pub cranker: Signer<'info>,
    #[account(seeds = [SEED_CONFIG], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    /// CHECK: must be the account's recorded rent payer (checked); receives the rent.
    #[account(mut)]
    pub payer: UncheckedAccount<'info>,
    #[account(mut, seeds = [SEED_EVENT, event.id.to_le_bytes().as_ref()], bump = event.bump)]
    pub event: Box<Account<'info, Event>>,
    #[account(mut, seeds = [SEED_ACCT, event.id.to_le_bytes().as_ref(), acct.owner.as_ref()], bump = acct.bump)]
    pub acct: Box<Account<'info, WorldAccount>>,
}

/// v4: closes an account whose rent someone else paid (the fee relayer, or the keeper as a land cranker) and
/// sends the rent back to that payer. The payer can sign itself (as reclaim_rent), or the keeper cranks it so
/// the relayer's key never has to sit on the keeper. Same emptiness rules as close_account. The keeper may
/// sweep only accounts that are landed, in a resolved event, or idle (open event, never funded; or an empty
/// Reality account) for an hour.
pub fn handle_sweep_rent(ctx: Context<SweepRent>) -> Result<()> {
    let t = now()?;
    let a = &ctx.accounts.acct;
    let payer = ctx.accounts.payer.key();
    require!(a.rent_payer != Pubkey::default() && a.rent_payer == payer && payer != a.owner, IfOnlyError::NotRentPayer);
    let cranker = ctx.accounts.cranker.key();
    if cranker != payer {
        require_keys_eq!(cranker, ctx.accounts.config.keeper, IfOnlyError::NotRentPayer);
        let e = &ctx.accounts.event;
        let idle_long = t >= a.created_ts.saturating_add(SWEEP_IDLE_AFTER);
        let ok = a.landed
            || (!e.is_reality() && e.status != STATUS_OPEN)
            || (!e.is_reality() && a.idle && idle_long)
            || (e.is_reality() && idle_long);
        require!(ok, IfOnlyError::SweepNotAllowed);
    }
    let dest = ctx.accounts.payer.to_account_info();
    close_checked(&mut ctx.accounts.event, &ctx.accounts.acct, dest, payer)
}

// ------------------------------------------------------------------ set_flags

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct FlagsArgs {
    /// Refuse the legacy `trade` instruction (set once every client uses trade_v2).
    pub legacy_trade_off: bool,
    /// Time constant (s) of the liquidation mark's premium EMA (0 = 600 s; 60..=7200 otherwise).
    pub liq_ema_secs: u16,
    /// Largest probability move of one reprice_pool call, bps (0 = 1000).
    pub reprice_max_bps: u16,
}

#[derive(Accounts)]
pub struct SetFlags<'info> {
    pub admin: Signer<'info>,
    #[account(mut, seeds = [SEED_CONFIG], bump = config.bump, has_one = admin @ IfOnlyError::NotAdmin)]
    pub config: Box<Account<'info, Config>>,
}

pub fn handle_set_flags(ctx: Context<SetFlags>, a: FlagsArgs) -> Result<()> {
    require!(a.liq_ema_secs == 0 || (60..=7_200).contains(&a.liq_ema_secs), IfOnlyError::BadParams);
    require!(a.reprice_max_bps <= 5_000, IfOnlyError::BadParams);
    let c = &mut ctx.accounts.config;
    c.legacy_trade_off = a.legacy_trade_off;
    c.liq_ema_secs = a.liq_ema_secs;
    c.reprice_max_bps = a.reprice_max_bps;
    emit!(FlagsUpdated { legacy_trade_off: a.legacy_trade_off, liq_ema_secs: a.liq_ema_secs, reprice_max_bps: a.reprice_max_bps, ts: now()? });
    Ok(())
}

// ------------------------------------------------------------------ grow_oracle

#[derive(Accounts)]
pub struct GrowOracle<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(seeds = [SEED_CONFIG], bump = config.bump, has_one = admin @ IfOnlyError::NotAdmin)]
    pub config: Box<Account<'info, Config>>,
    /// Only init_oracle creates Oracle accounts (one PDA per asset), so owner + discriminator identify it.
    #[account(mut)]
    pub oracle: AccountLoader<'info, Oracle>,
    pub system_program: Program<'info, System>,
}

/// Admin: adds the v4 history extension (prev_publish_time per sample) to an Oracle created before v4. Existing
/// samples are marked unknown, so they never count as canonical; new samples record their predecessor.
pub fn handle_grow_oracle(ctx: Context<GrowOracle>) -> Result<()> {
    let info = ctx.accounts.oracle.to_account_info();
    require!(info.data_len() < ORACLE_SPACE_V4, IfOnlyError::OracleAlreadyGrown);
    let rent = Rent::get()?.minimum_balance(ORACLE_SPACE_V4);
    let have = info.lamports();
    if have < rent {
        anchor_lang::system_program::transfer(
            CpiContext::new(
                ctx.accounts.system_program.to_account_info(),
                anchor_lang::system_program::Transfer { from: ctx.accounts.admin.to_account_info(), to: info.clone() },
            ),
            rent - have,
        )?;
    }
    info.resize(ORACLE_SPACE_V4)?;
    let asset_id = {
        let mut data = info.try_borrow_mut_data()?;
        let (head, ext) = data.split_at_mut(ORACLE_SPACE);
        ext_init(ext);
        let o: &Oracle = bytemuck::from_bytes(&head[8..]);
        o.asset_id
    };
    emit!(OracleGrown { asset_id, size: ORACLE_SPACE_V4 as u64, ts: now()? });
    Ok(())
}
