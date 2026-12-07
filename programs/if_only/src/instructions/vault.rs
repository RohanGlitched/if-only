use anchor_lang::prelude::*;
use anchor_spl::token_interface::{Mint, TokenAccount, TokenInterface};

use crate::errors::IfOnlyError;
use crate::events::*;
use crate::oracle;
use crate::perp::{self, u2i};
use crate::state::*;
use crate::util::{check_token_delta, now, pull, push};

/// free + allocated (book cost) + the expected pnl of events resolved but not landed yet, floored at 0.
pub fn book_value(v: &Vault) -> u64 {
    let b = v.free_usdc as i128 + v.allocated as i128 + v.pending_pnl as i128;
    b.clamp(0, u64::MAX as i128) as u64
}

#[derive(Accounts)]
pub struct VaultDeposit<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(seeds = [SEED_CONFIG], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [SEED_VAULT], bump = vault.bump)]
    pub vault: Box<Account<'info, Vault>>,
    #[account(
        init_if_needed,
        payer = owner,
        space = 8 + LpPosition::INIT_SPACE,
        seeds = [SEED_LP, owner.key().as_ref()],
        bump
    )]
    pub lp: Box<Account<'info, LpPosition>>,
    #[account(address = config.usdc_mint @ IfOnlyError::WrongMint)]
    pub usdc_mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(mut, token::mint = usdc_mint, token::authority = owner, token::token_program = token_program)]
    pub owner_usdc: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mut, address = config.vault_usdc)]
    pub vault_usdc: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(address = config.token_program @ IfOnlyError::WrongTokenProgram)]
    pub token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
}

pub fn handle_vault_deposit(ctx: Context<VaultDeposit>, usdc: u64) -> Result<()> {
    require!(usdc > 0, IfOnlyError::ZeroAmount);
    let t = now()?;
    let a = &ctx.accounts;
    pull(&a.owner_usdc, &a.vault_usdc, &a.owner, &a.usdc_mint, &a.token_program, usdc)?;
    let v = &mut ctx.accounts.vault;
    let book = book_value(v);
    // Shares outstanding with no book value behind them would make a deposit a gift to existing LPs.
    require!(!(book == 0 && v.total_shares > 0), IfOnlyError::VaultBookEmpty);
    let shares: u128 = if v.total_shares == 0 {
        usdc as u128
    } else {
        (usdc as u128).checked_mul(v.total_shares).ok_or(IfOnlyError::Overflow)? / book as u128
    };
    require!(shares > 0, IfOnlyError::ZeroAmount);
    v.total_shares = v.total_shares.checked_add(shares).ok_or(IfOnlyError::Overflow)?;
    v.free_usdc = v.free_usdc.checked_add(usdc).ok_or(IfOnlyError::Overflow)?;
    v.total_deposited = v.total_deposited.saturating_add(usdc);
    let lp = &mut ctx.accounts.lp;
    if lp.owner == Pubkey::default() {
        lp.version = VERSION;
        lp.bump = ctx.bumps.lp;
        lp.owner = ctx.accounts.owner.key();
    }
    lp.shares = lp.shares.checked_add(shares).ok_or(IfOnlyError::Overflow)?;
    lp.deposited = lp.deposited.saturating_add(usdc);
    lp.last_deposit_ts = t;
    emit!(VaultDeposited {
        owner: lp.owner,
        usdc,
        shares,
        total_shares: v.total_shares,
        book_value: book_value(v),
        ts: t
    });
    Ok(())
}

#[derive(Accounts)]
pub struct VaultWithdraw<'info> {
    pub owner: Signer<'info>,
    #[account(seeds = [SEED_CONFIG], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [SEED_VAULT], bump = vault.bump)]
    pub vault: Box<Account<'info, Vault>>,
    #[account(mut, seeds = [SEED_LP, owner.key().as_ref()], bump = lp.bump, has_one = owner @ IfOnlyError::NotOwner)]
    pub lp: Box<Account<'info, LpPosition>>,
    #[account(address = config.usdc_mint @ IfOnlyError::WrongMint)]
    pub usdc_mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(mut, token::mint = usdc_mint, token::token_program = token_program)]
    pub owner_usdc: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mut, address = config.vault_usdc)]
    pub vault_usdc: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(address = config.token_program @ IfOnlyError::WrongTokenProgram)]
    pub token_program: Interface<'info, TokenInterface>,
}

pub fn handle_vault_withdraw(ctx: Context<VaultWithdraw>, shares: u128) -> Result<()> {
    require!(shares > 0, IfOnlyError::ZeroAmount);
    require!(ctx.accounts.lp.shares >= shares, IfOnlyError::InsufficientShares);
    require!(now()? >= ctx.accounts.lp.last_deposit_ts.saturating_add(LP_LOCK), IfOnlyError::LpLocked);
    let v = &mut ctx.accounts.vault;
    let book = book_value(v);
    let usdc = u64::try_from(shares.checked_mul(book as u128).ok_or(IfOnlyError::Overflow)? / v.total_shares)
        .map_err(|_| error!(IfOnlyError::Overflow))?;
    require!(usdc > 0, IfOnlyError::ZeroAmount);
    require!(usdc <= v.free_usdc, IfOnlyError::VaultInsufficientFree);
    v.total_shares -= shares;
    v.free_usdc -= usdc;
    v.total_withdrawn = v.total_withdrawn.saturating_add(usdc);
    let lp = &mut ctx.accounts.lp;
    lp.shares -= shares;
    lp.withdrawn = lp.withdrawn.saturating_add(usdc);
    let (total_shares, bv) = (v.total_shares, book_value(v));
    let a = &ctx.accounts;
    push(&a.vault_usdc, &a.owner_usdc, &a.config, &a.usdc_mint, &a.token_program, usdc)?;
    emit!(VaultWithdrawn { owner: a.owner.key(), usdc, shares, total_shares, book_value: bv, ts: now()? });
    Ok(())
}

#[derive(Accounts)]
pub struct VaultAllocate<'info> {
    pub admin: Signer<'info>,
    #[account(seeds = [SEED_CONFIG], bump = config.bump, has_one = admin @ IfOnlyError::NotAdmin)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [SEED_VAULT], bump = vault.bump)]
    pub vault: Box<Account<'info, Vault>>,
    #[account(mut, seeds = [SEED_EVENT, event.id.to_le_bytes().as_ref()], bump = event.bump)]
    pub event: Box<Account<'info, Event>>,
    #[account(mut, address = event.escrow @ IfOnlyError::WrongEscrow)]
    pub escrow: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mut, address = config.vault_usdc)]
    pub vault_usdc: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(address = config.usdc_mint @ IfOnlyError::WrongMint)]
    pub usdc_mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(address = config.token_program @ IfOnlyError::WrongTokenProgram)]
    pub token_program: Interface<'info, TokenInterface>,
}

/// Admin: moves free vault USDC into an event (both worlds if open, the winning world otherwise).
pub fn handle_vault_allocate(ctx: Context<VaultAllocate>, amount: u64) -> Result<()> {
    require!(amount > 0, IfOnlyError::ZeroAmount);
    require!(ctx.accounts.event.status != STATUS_LANDED, IfOnlyError::EventLanded);
    require!(!ctx.accounts.event.creator_funded, IfOnlyError::CreatorFundedEvent);
    let amt = u2i(amount)?;
    let escrow_before = ctx.accounts.escrow.amount;
    let before = perp::snap(&ctx.accounts.event, &[]);
    {
        let floor = ctx.accounts.config.free_floor(book_value(&ctx.accounts.vault));
        let v = &mut ctx.accounts.vault;
        require!(v.free_usdc >= amount, IfOnlyError::VaultInsufficientFree);
        require!(v.free_usdc - amount >= floor, IfOnlyError::VaultFreeFloor);
        v.free_usdc -= amount;
        v.allocated = v.allocated.checked_add(amount).ok_or(IfOnlyError::Overflow)?;
    }
    {
        let e = &mut ctx.accounts.event;
        let worlds: &[usize] = if e.status == STATUS_OPEN { &[0, 1] } else { if e.outcome == 0 { &[0] } else { &[1] } };
        for &w in worlds {
            e.vault_bal[w] = e.vault_bal[w].checked_add(amt).ok_or(IfOnlyError::Overflow)?;
        }
        e.vault_alloc = e.vault_alloc.checked_add(amount).ok_or(IfOnlyError::Overflow)?;
        e.total_split = e.total_split.checked_add(amount).ok_or(IfOnlyError::Overflow)?;
        perp::check_conservation(&before, e, &[], worlds)?;
    }
    {
        let a = &ctx.accounts;
        push(&a.vault_usdc, &a.escrow, &a.config, &a.usdc_mint, &a.token_program, amount)?;
    }
    check_token_delta(&mut ctx.accounts.escrow, escrow_before, amount as i128)?;
    let a = &ctx.accounts;
    emit!(VaultAllocated {
        event_id: a.event.id,
        amount: amt,
        vault_bal_yes: a.event.vault_bal[0],
        vault_bal_no: a.event.vault_bal[1],
        free_usdc: a.vault.free_usdc,
        allocated: a.vault.allocated,
        ts: now()?
    });
    Ok(())
}

/// Admin: moves USDC from an event's vault ledger back to free vault USDC.
/// Open event: takes `amount` from both worlds. Resolved event or Reality: from the winning world.
/// Remaining accounts: price accounts for the event's markets (the vault guard must still hold).
pub fn handle_vault_reclaim<'info>(ctx: Context<'_, '_, 'info, 'info, VaultAllocate<'info>>, amount: u64) -> Result<()> {
    require!(amount > 0, IfOnlyError::ZeroAmount);
    let t = now()?;
    let amt = u2i(amount)?;
    let escrow_before = ctx.accounts.escrow.amount;
    {
        let e = &mut ctx.accounts.event;
        require!(e.status != STATUS_LANDED, IfOnlyError::EventLanded);
        require!(!e.creator_funded, IfOnlyError::CreatorFundedEvent);
        let before = perp::snap(e, &[]);
        let worlds: &[usize] = if e.status == STATUS_OPEN { &[0, 1] } else { if e.outcome == 0 { &[0] } else { &[1] } };
        let prices = oracle::load_prices(e, ctx.remaining_accounts, ctx.program_id, t, ctx.accounts.config.max_staleness)?;
        for &w in worlds {
            require!(e.vault_bal[w] >= amt, IfOnlyError::InsufficientBalance);
            e.vault_bal[w] -= amt;
            require!(perp::vault_guard_ok(e, w, &prices.px)?, IfOnlyError::VaultGuard);
        }
        e.total_split = e.total_split.checked_sub(amount).ok_or(IfOnlyError::InsufficientBalance)?;
        perp::check_conservation(&before, e, &[], worlds)?;
        let dec = amount.min(e.vault_alloc);
        e.vault_alloc -= dec;
        let v = &mut ctx.accounts.vault;
        v.allocated = v.allocated.saturating_sub(dec);
        v.free_usdc = v.free_usdc.checked_add(amount).ok_or(IfOnlyError::Overflow)?;
        v.pnl_realized = v.pnl_realized.saturating_add(u2i(amount - dec)?);
    }
    {
        let a = &ctx.accounts;
        push(&a.escrow, &a.vault_usdc, &a.config, &a.usdc_mint, &a.token_program, amount)?;
    }
    check_token_delta(&mut ctx.accounts.escrow, escrow_before, -(amount as i128))?;
    let a = &ctx.accounts;
    emit!(VaultAllocated {
        event_id: a.event.id,
        amount: -amt,
        vault_bal_yes: a.event.vault_bal[0],
        vault_bal_no: a.event.vault_bal[1],
        free_usdc: a.vault.free_usdc,
        allocated: a.vault.allocated,
        ts: t
    });
    Ok(())
}
