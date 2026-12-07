use anchor_lang::prelude::*;
use anchor_spl::token_interface::{self, Mint, TokenAccount, TokenInterface, TransferChecked};

use crate::errors::IfOnlyError;
use crate::state::*;

/// Moves USDC from a user-owned token account (user signs).
pub fn pull<'info>(
    from: &InterfaceAccount<'info, TokenAccount>,
    to: &InterfaceAccount<'info, TokenAccount>,
    authority: &Signer<'info>,
    mint: &InterfaceAccount<'info, Mint>,
    token_program: &Interface<'info, TokenInterface>,
    amount: u64,
) -> Result<()> {
    if amount == 0 {
        return Ok(());
    }
    token_interface::transfer_checked(
        CpiContext::new(
            token_program.to_account_info(),
            TransferChecked {
                from: from.to_account_info(),
                mint: mint.to_account_info(),
                to: to.to_account_info(),
                authority: authority.to_account_info(),
            },
        ),
        amount,
        mint.decimals,
    )
}

/// Moves USDC out of a program token account (escrow or vault_usdc), signed by the config PDA.
pub fn push<'info>(
    from: &InterfaceAccount<'info, TokenAccount>,
    to: &InterfaceAccount<'info, TokenAccount>,
    config: &Account<'info, Config>,
    mint: &InterfaceAccount<'info, Mint>,
    token_program: &Interface<'info, TokenInterface>,
    amount: u64,
) -> Result<()> {
    if amount == 0 {
        return Ok(());
    }
    let seeds: &[&[u8]] = &[SEED_CONFIG, &[config.bump]];
    token_interface::transfer_checked(
        CpiContext::new_with_signer(
            token_program.to_account_info(),
            TransferChecked {
                from: from.to_account_info(),
                mint: mint.to_account_info(),
                to: to.to_account_info(),
                authority: config.to_account_info(),
            },
            &[seeds],
        ),
        amount,
        mint.decimals,
    )
}

pub fn write_text<const N: usize>(s: &str) -> Result<[u8; N]> {
    let b = s.as_bytes();
    require!(b.len() <= N, IfOnlyError::TextTooLong);
    let mut out = [0u8; N];
    out[..b.len()].copy_from_slice(b);
    Ok(out)
}

pub fn now() -> Result<i64> {
    Ok(Clock::get()?.unix_timestamp)
}

/// Post-condition on a program token account: reloads it and requires `after == before + delta`.
/// Uses the delta, not the absolute balance, so a donation to the account cannot block anything.
pub fn check_token_delta(acc: &mut InterfaceAccount<'_, TokenAccount>, before: u64, delta: i128) -> Result<()> {
    acc.reload()?;
    require!(acc.amount as i128 - before as i128 == delta, IfOnlyError::Conservation);
    Ok(())
}

/// Requires that `url` is empty or an https:// link.
pub fn check_url(url: &str) -> Result<()> {
    require!(url.is_empty() || url.starts_with("https://"), IfOnlyError::BadSourceUrl);
    Ok(())
}

/// Creates a program-owned PDA account of `space` bytes paid by `payer` (handles a pre-funded address).
pub fn create_pda<'info>(
    payer: &AccountInfo<'info>,
    target: &AccountInfo<'info>,
    system_program: &AccountInfo<'info>,
    program_id: &Pubkey,
    space: usize,
    seeds: &[&[u8]],
) -> Result<()> {
    use anchor_lang::system_program::{allocate, assign, create_account, transfer, Allocate, Assign, CreateAccount, Transfer};
    let rent = Rent::get()?.minimum_balance(space);
    let signer: &[&[&[u8]]] = &[seeds];
    let have = target.lamports();
    if have == 0 {
        create_account(
            CpiContext::new_with_signer(system_program.clone(), CreateAccount { from: payer.clone(), to: target.clone() }, signer),
            rent,
            space as u64,
            program_id,
        )
    } else {
        if have < rent {
            transfer(CpiContext::new(system_program.clone(), Transfer { from: payer.clone(), to: target.clone() }), rent - have)?;
        }
        allocate(CpiContext::new_with_signer(system_program.clone(), Allocate { account_to_allocate: target.clone() }, signer), space as u64)?;
        assign(CpiContext::new_with_signer(system_program.clone(), Assign { account_to_assign: target.clone() }, signer), program_id)
    }
}
