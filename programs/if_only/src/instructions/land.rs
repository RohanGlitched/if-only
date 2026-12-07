use anchor_lang::prelude::*;
use anchor_spl::token_interface::{Mint, TokenAccount, TokenInterface};

use crate::errors::IfOnlyError;
use crate::events::*;
use crate::instructions::lifecycle::{init_world_account, REALITY_ID_BYTES};
use crate::perp::{self, to_u64};
use crate::state::*;
use crate::util::{now, push};

#[derive(Accounts)]
pub struct Land<'info> {
    /// Anyone can crank; pays for the owner's Reality account if it does not exist yet.
    #[account(mut)]
    pub cranker: Signer<'info>,
    #[account(seeds = [SEED_CONFIG], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(
        mut,
        seeds = [SEED_EVENT, event.id.to_le_bytes().as_ref()],
        bump = event.bump,
        constraint = event.id != REALITY_ID @ IfOnlyError::RealityNotAllowed
    )]
    pub event: Box<Account<'info, Event>>,
    #[account(mut, seeds = [SEED_ACCT, event.id.to_le_bytes().as_ref(), owner.key().as_ref()], bump = acct.bump)]
    pub acct: Box<Account<'info, WorldAccount>>,
    /// CHECK: only used as a seed; must be the account owner (checked by the acct seeds).
    pub owner: UncheckedAccount<'info>,
    #[account(mut, seeds = [SEED_EVENT, REALITY_ID_BYTES.as_ref()], bump = reality.bump)]
    pub reality: Box<Account<'info, Event>>,
    #[account(
        init_if_needed,
        payer = cranker,
        space = 8 + WorldAccount::INIT_SPACE,
        seeds = [SEED_ACCT, REALITY_ID_BYTES.as_ref(), owner.key().as_ref()],
        bump
    )]
    pub reality_acct: Box<Account<'info, WorldAccount>>,
    #[account(mut, address = event.escrow @ IfOnlyError::WrongEscrow)]
    pub escrow: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mut, address = reality.escrow @ IfOnlyError::WrongEscrow)]
    pub reality_escrow: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(address = config.usdc_mint @ IfOnlyError::WrongMint)]
    pub usdc_mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(address = config.token_program @ IfOnlyError::WrongTokenProgram)]
    pub token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
}

/// Moves an account's winning-world balance (minus the land fee) and positions into its
/// Reality account. Positions keep their entry prices and net with existing Reality positions.
pub fn handle_land(ctx: Context<Land>) -> Result<()> {
    let t = now()?;
    let cfg = &ctx.accounts.config;
    let e = &mut ctx.accounts.event;
    let acct = &mut ctx.accounts.acct;
    let re = &mut ctx.accounts.reality;
    let ra = &mut ctx.accounts.reality_acct;
    require!(e.status == STATUS_RESOLVED, IfOnlyError::EventNotResolved);
    require!(!acct.landed, IfOnlyError::AlreadyLanded);
    let owner = acct.owner;
    if ra.owner == Pubkey::default() {
        init_world_account(ra, re, owner, ctx.bumps.reality_acct, t);
    }
    let w = e.outcome as usize;

    // Positions.
    let mut sizes = [0i64; 3];
    let mut entries = [0u64; 3];
    let mut moved_n = 0u8;
    let mut realized_on_net: i64 = 0;
    for m in 0..e.n_markets as usize {
        let p = acct.pos[w][m];
        if p.size == 0 {
            continue;
        }
        let asset = e.markets[m].asset_id;
        let r = (0..re.n_markets as usize)
            .find(|&i| re.markets[i].asset_id == asset)
            .ok_or(IfOnlyError::NoRealityMarket)?;
        // Out of the event world.
        perp::update_market_world(&mut e.markets[m].worlds[w], p, Pos::default())?;
        acct.pos[w][m] = Pos::default();
        // Into Reality at the original entry price.
        let old = ra.pos[0][r];
        let (new, pnl) = perp::apply_fill(old, p.size, p.entry)?;
        ra.pos[0][r] = new;
        perp::update_market_world(&mut re.markets[r].worlds[0], old, new)?;
        let (applied, _) = perp::settle_pnl(re, ra, 0, pnl)?;
        realized_on_net = realized_on_net.saturating_add(applied);
        sizes[m] = p.size;
        entries[m] = p.entry;
        moved_n += 1;
    }

    // Balance.
    let mut fee = 0u64;
    let mut moved = 0u64;
    if acct.bal[w] > 0 {
        let bal = acct.bal[w] as u64;
        fee = (bal as u128 * cfg.land_fee_bps as u128 / BPS as u128) as u64;
        moved = bal - fee;
        acct.bal[w] = 0;
        perp::split_fee(e, w, fee, cfg)?;
        ra.bal[0] = ra.bal[0].checked_add(moved as i64).ok_or(IfOnlyError::Overflow)?;
        e.total_split = e.total_split.checked_sub(moved).ok_or(IfOnlyError::Overflow)?;
        re.total_split = re.total_split.checked_add(moved).ok_or(IfOnlyError::Overflow)?;
    } else if acct.bal[w] < 0 {
        // Residual bad debt: the event's world vault absorbs what it can; the rest stays here, void.
        perp::absorb_bad_debt(e, acct, w)?;
    }
    acct.landed = true;
    e.n_open = e.n_open.saturating_sub(1);
    let reality_bal_after = ra.bal[0];
    let event_id = e.id;

    let a = &ctx.accounts;
    push(&a.escrow, &a.reality_escrow, &a.config, &a.usdc_mint, &a.token_program, moved)?;
    emit!(Landed {
        event_id,
        owner,
        world: w as u8,
        bal_moved: moved,
        fee,
        positions_moved: moved_n,
        sizes,
        entries,
        realized_on_net,
        reality_bal_after,
        ts: t
    });
    Ok(())
}

#[derive(Accounts)]
pub struct LandVault<'info> {
    #[account(seeds = [SEED_CONFIG], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [SEED_VAULT], bump = vault.bump)]
    pub vault: Box<Account<'info, Vault>>,
    #[account(
        mut,
        seeds = [SEED_EVENT, event.id.to_le_bytes().as_ref()],
        bump = event.bump,
        constraint = event.id != REALITY_ID @ IfOnlyError::RealityNotAllowed
    )]
    pub event: Box<Account<'info, Event>>,
    #[account(mut, seeds = [SEED_EVENT, REALITY_ID_BYTES.as_ref()], bump = reality.bump)]
    pub reality: Box<Account<'info, Event>>,
    #[account(mut, address = event.escrow @ IfOnlyError::WrongEscrow)]
    pub escrow: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mut, address = reality.escrow @ IfOnlyError::WrongEscrow)]
    pub reality_escrow: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(address = config.usdc_mint @ IfOnlyError::WrongMint)]
    pub usdc_mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(address = config.token_program @ IfOnlyError::WrongTokenProgram)]
    pub token_program: Interface<'info, TokenInterface>,
}

/// Anyone, once every account has landed: moves the event's vault and protocol ledgers of the
/// winning world (and their USDC) into Reality. Creator fees stay in the event escrow, claimable.
pub fn handle_land_vault(ctx: Context<LandVault>) -> Result<()> {
    let t = now()?;
    let e = &mut ctx.accounts.event;
    let re = &mut ctx.accounts.reality;
    require!(e.status == STATUS_RESOLVED, IfOnlyError::EventNotResolved);
    require!(e.n_open == 0, IfOnlyError::AccountsNotLanded);
    let w = e.outcome as usize;
    let amount = ctx.accounts.escrow.amount;
    let creator_kept = (e.creator_bal[w].max(0) as u64).min(amount);
    let moved = amount - creator_kept;
    let protocol_credit = (e.protocol_bal[w].max(0) as u64).min(moved);
    let vault_credit = moved - protocol_credit;

    re.vault_bal[0] = re.vault_bal[0].checked_add(vault_credit as i64).ok_or(IfOnlyError::Overflow)?;
    re.protocol_bal[0] = re.protocol_bal[0].checked_add(protocol_credit as i64).ok_or(IfOnlyError::Overflow)?;
    re.total_split = re.total_split.checked_add(moved).ok_or(IfOnlyError::Overflow)?;
    re.vault_alloc = re.vault_alloc.checked_add(vault_credit).ok_or(IfOnlyError::Overflow)?;

    let vault_pnl = vault_credit as i128 - e.vault_alloc as i128;
    let v = &mut ctx.accounts.vault;
    v.allocated = to_u64((v.allocated as i128 + vault_pnl).max(0))?;
    v.pnl_realized = v.pnl_realized.saturating_add(vault_pnl as i64);
    if w == 0 {
        v.fees_earned_yes = v.fees_earned_yes.saturating_add(e.fees_total[0]);
    } else {
        v.fees_earned_no = v.fees_earned_no.saturating_add(e.fees_total[1]);
    }

    e.vault_bal[w] = 0;
    e.protocol_bal[w] = 0;
    e.creator_bal[w] = creator_kept as i64;
    e.vault_alloc = 0;
    e.total_split = creator_kept;
    e.status = STATUS_LANDED;
    let event_id = e.id;

    let a = &ctx.accounts;
    push(&a.escrow, &a.reality_escrow, &a.config, &a.usdc_mint, &a.token_program, moved)?;
    emit!(VaultLanded {
        event_id,
        world: w as u8,
        usdc_moved: moved,
        vault_credit,
        protocol_credit,
        creator_kept,
        vault_pnl: vault_pnl as i64,
        ts: t
    });
    Ok(())
}
