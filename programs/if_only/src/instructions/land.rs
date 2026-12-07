use anchor_lang::prelude::*;
use anchor_spl::token_interface::{Mint, TokenAccount, TokenInterface};

use crate::errors::IfOnlyError;
use crate::events::*;
use crate::instructions::lifecycle::{init_world_account, REALITY_ID_BYTES};
use crate::oracle;
use crate::perp::{self, to_u64, u2i};
use crate::state::*;
use crate::util::{check_token_delta, create_pda, now, push};

#[derive(Accounts)]
pub struct Land<'info> {
    /// The owner, or anyone after LAND_OWNER_WINDOW; pays for the owner's Reality account if one is needed.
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
    /// CHECK: the owner's Reality WorldAccount PDA (seeds checked). Created here only when something moves.
    #[account(mut, seeds = [SEED_ACCT, REALITY_ID_BYTES.as_ref(), owner.key().as_ref()], bump)]
    pub reality_acct: UncheckedAccount<'info>,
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

#[derive(Accounts)]
pub struct LandV2<'info> {
    /// The owner, or anyone after LAND_OWNER_WINDOW.
    pub cranker: Signer<'info>,
    /// v3: pays for the owner's Reality account if one is needed (e.g. the fee relayer) and is recorded as its
    /// rent payer, so the rent goes back to it when the account closes.
    #[account(mut)]
    pub payer: Signer<'info>,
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
    /// CHECK: the owner's Reality WorldAccount PDA (seeds checked). Created here only when something moves.
    #[account(mut, seeds = [SEED_ACCT, REALITY_ID_BYTES.as_ref(), owner.key().as_ref()], bump)]
    pub reality_acct: UncheckedAccount<'info>,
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

/// Moves an account's winning-world balance (minus the land fee) and positions into its Reality account.
/// Positions keep their entry prices and net with existing Reality positions.
///
/// Order: the balance is settled first. A negative balance of an account that still has positions moves to
/// Reality with them (Reality's escrow pays the event the debt), so debt is never forgiven while profits are
/// kept; only an account with no positions has its debt absorbed by the event vault.
/// Guards: Reality's premium cap and its vault guard (counting the event vault that is about to land) must
/// hold after the move, unless LAND_FORCE_AFTER has passed since resolution.
/// v3:
/// - The cranker pays for a new Reality account and is recorded as its rent payer (land_v2: a separate payer).
/// - No positions and 0 < balance < LAND_DUST, with no Reality account yet: the dust goes to the event's vault
///   ledger and no account is created.
/// - Creator-funded events: positions are cash-settled at the oracle inside the event (against the creator's
///   ledger) and only cash lands, so Reality's LP vault never inherits their pnl.
/// v4: no positions and a positive balance, with the owner's USDC token account as remaining account 0: the
/// balance (minus the land fee) is paid straight to it and no Reality account is created. A Reality account is
/// created only when positions move (or, without that token account, as before).
/// Remaining accounts: Reality's price accounts when positions move; for creator-funded events with
/// positions, the event's own price accounts instead; with no positions, optionally the owner's USDC account.
pub fn handle_land<'info>(mut ctx: Context<'_, '_, 'info, 'info, Land<'info>>) -> Result<()> {
    let payer = ctx.accounts.cranker.to_account_info();
    let sys = ctx.accounts.system_program.to_account_info();
    let ra = ctx.accounts.reality_acct.to_account_info();
    let a = &mut ctx.accounts;
    land_core(LandIo {
        cranker: a.cranker.key(),
        payer: &payer,
        config: &a.config,
        event: &mut a.event,
        acct: &mut a.acct,
        reality: &mut a.reality,
        reality_acct: &ra,
        reality_bump: ctx.bumps.reality_acct,
        escrow: &mut a.escrow,
        reality_escrow: &mut a.reality_escrow,
        usdc_mint: &a.usdc_mint,
        token_program: &a.token_program,
        system_program: &sys,
        rem: ctx.remaining_accounts,
        program_id: ctx.program_id,
    })
}

pub fn handle_land_v2<'info>(mut ctx: Context<'_, '_, 'info, 'info, LandV2<'info>>) -> Result<()> {
    let payer = ctx.accounts.payer.to_account_info();
    let sys = ctx.accounts.system_program.to_account_info();
    let ra = ctx.accounts.reality_acct.to_account_info();
    let a = &mut ctx.accounts;
    land_core(LandIo {
        cranker: a.cranker.key(),
        payer: &payer,
        config: &a.config,
        event: &mut a.event,
        acct: &mut a.acct,
        reality: &mut a.reality,
        reality_acct: &ra,
        reality_bump: ctx.bumps.reality_acct,
        escrow: &mut a.escrow,
        reality_escrow: &mut a.reality_escrow,
        usdc_mint: &a.usdc_mint,
        token_program: &a.token_program,
        system_program: &sys,
        rem: ctx.remaining_accounts,
        program_id: ctx.program_id,
    })
}

struct LandIo<'a, 'info> {
    cranker: Pubkey,
    payer: &'a AccountInfo<'info>,
    config: &'a Account<'info, Config>,
    event: &'a mut Account<'info, Event>,
    acct: &'a mut Account<'info, WorldAccount>,
    reality: &'a mut Account<'info, Event>,
    reality_acct: &'a AccountInfo<'info>,
    reality_bump: u8,
    escrow: &'a mut InterfaceAccount<'info, TokenAccount>,
    reality_escrow: &'a mut InterfaceAccount<'info, TokenAccount>,
    usdc_mint: &'a InterfaceAccount<'info, Mint>,
    token_program: &'a Interface<'info, TokenInterface>,
    system_program: &'a AccountInfo<'info>,
    rem: &'info [AccountInfo<'info>],
    program_id: &'a Pubkey,
}

fn land_core<'info>(io: LandIo<'_, 'info>) -> Result<()> {
    let t = now()?;
    let cfg = io.config;
    let e = io.event;
    let acct = io.acct;
    let re = io.reality;
    require!(e.status == STATUS_RESOLVED, IfOnlyError::EventNotResolved);
    require!(!acct.landed, IfOnlyError::AlreadyLanded);
    let owner = acct.owner;
    if io.cranker != owner {
        require!(t >= e.resolved_ts.saturating_add(LAND_OWNER_WINDOW), IfOnlyError::LandOwnerWindow);
    }
    let w = e.outcome as usize;
    let counted = !acct.idle;
    let event_id = e.id;

    let mut sizes = [0i64; 3];
    let mut entries = [0u64; 3];
    let mut moved_n = 0u8;
    let mut realized_on_net: i64 = 0;
    let mut fee = 0u64;
    let mut moved = 0u64;
    let mut debt = 0u64;
    let mut haircut = 0u64;
    let mut dust_swept = 0u64;
    let mut settled_n = 0u8;
    let mut settled_pnl: i64 = 0;
    let reality_bal_after;

    // 0. Creator-funded events: cash-settle the positions at the oracle, inside the event.
    if e.creator_funded && acct.has_positions(w) {
        perp::update_ema(e, t, cfg.ema_tau());
        let prices = oracle::load_prices(e, io.rem, io.program_id, t, cfg.max_staleness)?;
        let before = perp::snap(e, &[acct]);
        for m in 0..e.n_markets as usize {
            let old = acct.pos[w][m];
            if old.size == 0 {
                continue;
            }
            let q = old.size.checked_neg().ok_or(IfOnlyError::Overflow)?;
            let (new, pnl) = perp::apply_fill(old, q, prices.px[m])?;
            acct.pos[w][m] = new;
            perp::update_market_world(&mut e.markets[m].worlds[w], old, new)?;
            let (applied, hc) = perp::settle_pnl(e, acct, w, pnl)?;
            settled_pnl = settled_pnl.saturating_add(applied);
            haircut = haircut.saturating_add(hc);
            settled_n += 1;
        }
        perp::check_conservation(&before, e, &[acct], &[w])?;
    }

    let has_pos = acct.has_positions(w);
    let bal = acct.bal[w];
    let ra_info = io.reality_acct;
    let mut paid = 0u64;

    // v4: the owner's own USDC account, for a cash landing. Only a token-program account counts, so clients
    // that pass Reality's price accounts here (as before v4) keep the old behaviour.
    let owner_usdc: Option<InterfaceAccount<'info, TokenAccount>> = match io.rem.first() {
        Some(ai) if !has_pos && bal > 0 && *ai.owner == cfg.token_program => {
            let ta = InterfaceAccount::<TokenAccount>::try_from(ai).map_err(|_| error!(IfOnlyError::OwnerUsdcMismatch))?;
            require!(ta.mint == cfg.usdc_mint && ta.owner == owner && ai.is_writable, IfOnlyError::OwnerUsdcMismatch);
            Some(ta)
        }
        _ => None,
    };

    if !has_pos && bal <= 0 {
        // Nothing to carry over: residual debt (no profits kept) is absorbed by the world vault.
        let before = perp::snap(e, &[acct]);
        perp::absorb_bad_debt(e, acct, w)?;
        perp::check_conservation(&before, e, &[acct], &[w])?;
        reality_bal_after = 0;
    } else if owner_usdc.is_some() {
        // Cash landing: nothing moves to Reality, so no Reality account (and no rent) is needed.
        let before = perp::snap(e, &[acct]);
        let b = bal as u64;
        fee = (b as u128 * cfg.land_fee_bps as u128 / BPS as u128) as u64;
        paid = b - fee;
        acct.bal[w] = 0;
        perp::split_fee(e, w, fee, cfg)?;
        e.total_split = e.total_split.checked_sub(paid).ok_or(IfOnlyError::Overflow)?;
        perp::check_conservation(&before, e, &[acct], &[w])?;
        reality_bal_after = 0;
    } else if !has_pos && bal < LAND_DUST && ra_info.data_is_empty() {
        // Dust with no Reality account to receive it: it goes to the event's vault ledger, no rent is spent.
        let before = perp::snap(e, &[acct]);
        acct.bal[w] = 0;
        e.vault_bal[w] = e.vault_bal[w].checked_add(bal).ok_or(IfOnlyError::Overflow)?;
        perp::check_conservation(&before, e, &[acct], &[w])?;
        dust_swept = bal as u64;
        reality_bal_after = 0;
    } else {
        // The owner's Reality account, created on demand and paid by the payer (recorded for the refund).
        if ra_info.data_is_empty() {
            let bump = [io.reality_bump];
            let seeds: &[&[u8]] = &[SEED_ACCT, REALITY_ID_BYTES.as_ref(), owner.as_ref(), &bump];
            create_pda(io.payer, ra_info, io.system_program, io.program_id, 8 + WorldAccount::INIT_SPACE, seeds)?;
            let mut fresh = WorldAccount::empty();
            init_world_account(&mut fresh, re, owner, io.reality_bump, t);
            fresh.rent_payer = io.payer.key();
            let mut data = ra_info.try_borrow_mut_data()?;
            let mut cursor: &mut [u8] = &mut data;
            fresh.try_serialize(&mut cursor)?;
        }
        require_keys_eq!(*ra_info.owner, *io.program_id, IfOnlyError::NotOwner);
        let mut ra: WorldAccount = {
            let data = ra_info.try_borrow_data()?;
            WorldAccount::try_deserialize(&mut &data[..])?
        };
        require_keys_eq!(ra.owner, owner, IfOnlyError::NotOwner);
        let ev_before = perp::snap(e, &[acct]);
        let re_before = perp::snap(re, &[&ra]);

        // 1. Balance.
        if bal > 0 {
            let b = bal as u64;
            fee = (b as u128 * cfg.land_fee_bps as u128 / BPS as u128) as u64;
            moved = b - fee;
            acct.bal[w] = 0;
            perp::split_fee(e, w, fee, cfg)?;
            ra.bal[0] = ra.bal[0].checked_add(u2i(moved)?).ok_or(IfOnlyError::Overflow)?;
            e.total_split = e.total_split.checked_sub(moved).ok_or(IfOnlyError::Overflow)?;
            re.total_split = re.total_split.checked_add(moved).ok_or(IfOnlyError::Overflow)?;
        } else if bal < 0 {
            // Debt travels with the positions: Reality's escrow settles it with the event now.
            debt = bal.unsigned_abs();
            acct.bal[w] = 0;
            ra.bal[0] = ra.bal[0].checked_sub(u2i(debt)?).ok_or(IfOnlyError::Overflow)?;
            e.total_split = e.total_split.checked_add(debt).ok_or(IfOnlyError::Overflow)?;
            re.total_split = re.total_split.checked_sub(debt).ok_or(IfOnlyError::Overflow)?;
        }

        // 2. Positions, into Reality at their original entry price. v4: both premium EMAs see the skews held
        // until now first, and the move marks the slot (no liquidation follows it in the same slot).
        let slot = Clock::get()?.slot as u32;
        if has_pos {
            perp::update_ema(e, t, cfg.ema_tau());
            perp::update_ema(re, t, cfg.ema_tau());
        }
        let mut touched = [false; MAX_MARKETS];
        let mut skew_before = [0i64; MAX_MARKETS];
        for m in 0..e.n_markets as usize {
            let p = acct.pos[w][m];
            if p.size == 0 {
                continue;
            }
            let asset = e.markets[m].asset_id;
            let r = (0..re.n_markets as usize)
                .find(|&i| re.markets[i].asset_id == asset)
                .ok_or(IfOnlyError::NoRealityMarket)?;
            if !touched[r] {
                touched[r] = true;
                skew_before[r] = re.markets[r].worlds[0].skew;
            }
            perp::update_market_world(&mut e.markets[m].worlds[w], p, Pos::default())?;
            e.last_risk_slot[m] = slot;
            re.last_risk_slot[r] = slot;
            acct.pos[w][m] = Pos::default();
            let old = ra.pos[0][r];
            let (new, pnl) = perp::apply_fill(old, p.size, p.entry)?;
            ra.pos[0][r] = new;
            perp::update_market_world(&mut re.markets[r].worlds[0], old, new)?;
            let (applied, hc) = perp::settle_pnl(re, &mut ra, 0, pnl)?;
            realized_on_net = realized_on_net.saturating_add(applied);
            haircut = haircut.saturating_add(hc);
            sizes[m] = p.size;
            entries[m] = p.entry;
            moved_n += 1;
        }

        // 3. Reality's guards.
        if moved_n > 0 && t < e.resolved_ts.saturating_add(LAND_FORCE_AFTER) {
            for r in 0..re.n_markets as usize {
                if !touched[r] {
                    continue;
                }
                let s1 = re.markets[r].worlds[0].skew;
                let q = s1 - skew_before[r];
                require!(
                    !perp::over_cap(skew_before[r], q, re.markets[r].skew_scale, cfg.max_premium_bps),
                    IfOnlyError::PremiumCap
                );
            }
            let prices = oracle::load_prices(re, io.rem, io.program_id, t, cfg.max_staleness)?;
            let owed = perp::traders_upnl(re, 0, &prices.px)?.max(0);
            // The event vault backs Reality only if it lands there (not for creator-funded events).
            let ev_backing = if e.creator_funded { 0 } else { e.vault_bal[w].max(0) as i128 };
            let backing = re.vault_bal[0] as i128 + ev_backing;
            require!(backing >= owed, IfOnlyError::VaultGuard);
        }

        perp::check_conservation(&ev_before, e, &[acct], &[w])?;
        perp::check_conservation(&re_before, re, &[&ra], &[0])?;
        reality_bal_after = ra.bal[0];
        let mut data = ra_info.try_borrow_mut_data()?;
        let mut cursor: &mut [u8] = &mut data;
        ra.try_serialize(&mut cursor)?;
    }

    acct.landed = true;
    if counted {
        e.n_open = e.n_open.saturating_sub(1);
    }

    let escrow_before = io.escrow.amount;
    let reality_before = io.reality_escrow.amount;
    push(io.escrow, io.reality_escrow, cfg, io.usdc_mint, io.token_program, moved)?;
    push(io.reality_escrow, io.escrow, cfg, io.usdc_mint, io.token_program, debt)?;
    if let Some(dest) = owner_usdc.as_ref() {
        push(io.escrow, dest, cfg, io.usdc_mint, io.token_program, paid)?;
    }
    let net = moved as i128 - debt as i128;
    check_token_delta(io.escrow, escrow_before, -net - paid as i128)?;
    check_token_delta(io.reality_escrow, reality_before, net)?;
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
        ts: t,
        haircut,
        dust_swept,
        settled_n,
        settled_pnl,
        paid_to_owner: paid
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
    let reality_before = ctx.accounts.reality_escrow.amount;
    let re_before = perp::snap(re, &[]);
    let creator_kept = (e.creator_bal[w].max(0) as u64).min(amount);
    let moved = amount - creator_kept;
    let protocol_credit = (e.protocol_bal[w].max(0) as u64).min(moved);
    let vault_credit = moved - protocol_credit;

    let v = &mut ctx.accounts.vault;
    // The expected pnl booked at resolution is replaced by the realised one.
    v.pending_pnl = v.pending_pnl.saturating_sub(e.res_vault_pnl);
    e.res_vault_pnl = 0;

    let (moved, vault_credit, protocol_credit, creator_kept, vault_pnl) = if e.creator_funded {
        // Creator-funded event: the vault role belonged to the creator, so its ledger stays here, claimable by
        // the creator with claim_fees. Only the protocol fees land in Reality.
        let protocol_credit = (e.protocol_bal[w].max(0) as u64).min(amount);
        let creator_kept = amount - protocol_credit;
        (protocol_credit, 0u64, protocol_credit, creator_kept, 0i128)
    } else {
        let vault_pnl = vault_credit as i128 - e.vault_alloc as i128;
        v.allocated = to_u64((v.allocated as i128 + vault_pnl).max(0))?;
        v.pnl_realized = v.pnl_realized.saturating_add(perp::to_i64(vault_pnl)?);
        if w == 0 {
            v.fees_earned_yes = v.fees_earned_yes.saturating_add(e.fees_total[0]);
        } else {
            v.fees_earned_no = v.fees_earned_no.saturating_add(e.fees_total[1]);
        }
        (moved, vault_credit, protocol_credit, creator_kept, vault_pnl)
    };

    re.vault_bal[0] = re.vault_bal[0].checked_add(u2i(vault_credit)?).ok_or(IfOnlyError::Overflow)?;
    re.protocol_bal[0] = re.protocol_bal[0].checked_add(u2i(protocol_credit)?).ok_or(IfOnlyError::Overflow)?;
    re.total_split = re.total_split.checked_add(moved).ok_or(IfOnlyError::Overflow)?;
    re.vault_alloc = re.vault_alloc.checked_add(vault_credit).ok_or(IfOnlyError::Overflow)?;
    perp::check_conservation(&re_before, re, &[], &[0])?;

    e.vault_bal[w] = 0;
    e.protocol_bal[w] = 0;
    e.creator_bal[w] = u2i(creator_kept)?;
    e.vault_alloc = 0;
    e.total_split = creator_kept;
    e.status = STATUS_LANDED;
    let event_id = e.id;

    {
        let a = &ctx.accounts;
        push(&a.escrow, &a.reality_escrow, &a.config, &a.usdc_mint, &a.token_program, moved)?;
    }
    check_token_delta(&mut ctx.accounts.escrow, amount, -(moved as i128))?;
    check_token_delta(&mut ctx.accounts.reality_escrow, reality_before, moved as i128)?;
    emit!(VaultLanded {
        event_id,
        world: w as u8,
        usdc_moved: moved,
        vault_credit,
        protocol_credit,
        creator_kept,
        vault_pnl: perp::to_i64(vault_pnl)?,
        ts: t
    });
    Ok(())
}
