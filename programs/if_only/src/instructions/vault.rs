use anchor_lang::prelude::*;
use anchor_spl::token_interface::{Mint, TokenAccount, TokenInterface};

use crate::errors::IfOnlyError;
use crate::events::*;
use crate::oracle;
use crate::perp;
use crate::state::*;
use crate::util::{now, pull, push};

fn book_value(v: &Vault) -> u64 {
    v.free_usdc.saturating_add(v.allocated)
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
    let a = &ctx.accounts;
    pull(&a.owner_usdc, &a.vault_usdc, &a.owner, &a.usdc_mint, &a.token_program, usdc)?;
    let v = &mut ctx.accounts.vault;
    let book = book_value(v);
    let shares: u128 = if v.total_shares == 0 || book == 0 {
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
    emit!(VaultDeposited {
        owner: lp.owner,
        usdc,
        shares,
        total_shares: v.total_shares,
        book_value: book_value(v),
        ts: now()?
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
    {
        let v = &mut ctx.accounts.vault;
        require!(v.free_usdc >= amount, IfOnlyError::VaultInsufficientFree);
        v.free_usdc -= amount;
        v.allocated = v.allocated.checked_add(amount).ok_or(IfOnlyError::Overflow)?;
    }
    {
        let e = &mut ctx.accounts.event;
        let worlds: &[usize] = if e.status == STATUS_OPEN { &[0, 1] } else { if e.outcome == 0 { &[0] } else { &[1] } };
        for &w in worlds {
            e.vault_bal[w] = e.vault_bal[w].checked_add(amount as i64).ok_or(IfOnlyError::Overflow)?;
        }
        e.vault_alloc = e.vault_alloc.checked_add(amount).ok_or(IfOnlyError::Overflow)?;
        e.total_split = e.total_split.checked_add(amount).ok_or(IfOnlyError::Overflow)?;
    }
    let a = &ctx.accounts;
    push(&a.vault_usdc, &a.escrow, &a.config, &a.usdc_mint, &a.token_program, amount)?;
    emit!(VaultAllocated {
        event_id: a.event.id,
        amount: amount as i64,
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
    {
        let e = &mut ctx.accounts.event;
        require!(e.status != STATUS_LANDED, IfOnlyError::EventLanded);
        let worlds: &[usize] = if e.status == STATUS_OPEN { &[0, 1] } else { if e.outcome == 0 { &[0] } else { &[1] } };
        let prices = oracle::load_prices(e, ctx.remaining_accounts, ctx.program_id, t, ctx.accounts.config.max_staleness)?;
        for &w in worlds {
            require!(e.vault_bal[w] >= amount as i64, IfOnlyError::InsufficientBalance);
            e.vault_bal[w] -= amount as i64;
            require!(perp::vault_guard_ok(e, w, &prices)?, IfOnlyError::VaultGuard);
        }
        e.total_split = e.total_split.checked_sub(amount).ok_or(IfOnlyError::InsufficientBalance)?;
        let dec = amount.min(e.vault_alloc);
        e.vault_alloc -= dec;
        let v = &mut ctx.accounts.vault;
        v.allocated = v.allocated.saturating_sub(dec);
        v.free_usdc = v.free_usdc.checked_add(amount).ok_or(IfOnlyError::Overflow)?;
        v.pnl_realized = v.pnl_realized.saturating_add((amount - dec) as i64);
    }
    let a = &ctx.accounts;
    push(&a.escrow, &a.vault_usdc, &a.config, &a.usdc_mint, &a.token_program, amount)?;
    emit!(VaultAllocated {
        event_id: a.event.id,
        amount: -(amount as i64),
        vault_bal_yes: a.event.vault_bal[0],
        vault_bal_no: a.event.vault_bal[1],
        free_usdc: a.vault.free_usdc,
        allocated: a.vault.allocated,
        ts: t
    });
    Ok(())
}
