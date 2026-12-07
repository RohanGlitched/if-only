//! Branch perp math (skew premium) and the per-world ledger moves.
//!
//! Every ledger move here is a transfer between two entries of the same world of the same
//! event, so Σ(trader bal) + vault_bal + protocol_bal + creator_bal + pool reserve stays equal
//! to the escrow balance in each world.

use anchor_lang::prelude::*;

use crate::errors::IfOnlyError;
use crate::state::*;

pub fn to_i64(v: i128) -> Result<i64> {
    i64::try_from(v).map_err(|_| error!(IfOnlyError::Overflow))
}
pub fn to_u64(v: i128) -> Result<u64> {
    u64::try_from(v).map_err(|_| error!(IfOnlyError::Overflow))
}

/// Floor division for i128 (rounds toward −∞).
pub fn div_floor(a: i128, b: i128) -> i128 {
    let q = a / b;
    if (a % b != 0) && ((a < 0) != (b < 0)) {
        q - 1
    } else {
        q
    }
}

/// mark = S·(1 + skew/skew_scale)
pub fn mark(price: u64, skew: i64, skew_scale: u64) -> Result<u64> {
    let ss = skew_scale as i128;
    let v = (price as i128) * (ss + skew as i128) / ss;
    require!(v > 0, IfOnlyError::BadPrice);
    to_u64(v)
}

/// fill = S·(1 + (2·skew + q)/(2·skew_scale)): the average premium across the trade.
pub fn fill_price(price: u64, skew: i64, q: i64, skew_scale: u64) -> Result<u64> {
    let ss2 = 2 * skew_scale as i128;
    let v = (price as i128) * (ss2 + 2 * skew as i128 + q as i128) / ss2;
    require!(v > 0, IfOnlyError::BadPrice);
    to_u64(v)
}

/// skew/skew_scale in 6dp.
pub fn premium_ppm(skew: i64, skew_scale: u64) -> i64 {
    ((skew as i128) * ONE / skew_scale as i128) as i64
}

/// USD notional (6dp) of |size| at price.
pub fn notional(size: i64, price: u64) -> i128 {
    (size as i128).abs() * price as i128 / ONE
}

/// Applies a fill of signed size `q` at `price`. Returns the new position and the realized pnl.
pub fn apply_fill(old: Pos, q: i64, price: u64) -> Result<(Pos, i128)> {
    let new_size = old.size.checked_add(q).ok_or(IfOnlyError::Overflow)?;
    if old.size == 0 || (old.size > 0) == (q > 0) {
        // Open or add: weighted entry.
        let a = (old.size as i128).abs() * old.entry as i128 + (q as i128).abs() * price as i128;
        let entry = to_u64(a / (new_size as i128).abs())?;
        return Ok((Pos { size: new_size, entry }, 0));
    }
    let closed = (q as i128).abs().min((old.size as i128).abs());
    let dir: i128 = if old.size > 0 { 1 } else { -1 };
    let pnl = div_floor(closed * (price as i128 - old.entry as i128) * dir, ONE);
    let new = if new_size == 0 {
        Pos { size: 0, entry: 0 }
    } else if (new_size > 0) == (old.size > 0) {
        Pos { size: new_size, entry: old.entry }
    } else {
        Pos { size: new_size, entry: price }
    };
    Ok((new, pnl))
}

/// True if going from `old` to `new` size never increases exposure.
pub fn is_reducing(old: i64, new: i64) -> bool {
    new == 0 || ((new > 0) == (old > 0) && new.unsigned_abs() <= old.unsigned_abs())
}

/// Moves a position change into the market-world aggregates (skew, OI, Σ size·entry).
pub fn update_market_world(mw: &mut MarketWorld, old: Pos, new: Pos) -> Result<()> {
    mw.skew = mw.skew.checked_add(new.size - old.size).ok_or(IfOnlyError::Overflow)?;
    let (ol, os) = if old.size >= 0 { (old.size as u64, 0) } else { (0, old.size.unsigned_abs()) };
    let (nl, ns) = if new.size >= 0 { (new.size as u64, 0) } else { (0, new.size.unsigned_abs()) };
    mw.oi_long = mw.oi_long.checked_sub(ol).and_then(|v| v.checked_add(nl)).ok_or(IfOnlyError::Overflow)?;
    mw.oi_short = mw.oi_short.checked_sub(os).and_then(|v| v.checked_add(ns)).ok_or(IfOnlyError::Overflow)?;
    mw.entry_sum = mw
        .entry_sum
        .checked_sub(old.size as i128 * old.entry as i128)
        .and_then(|v| v.checked_add(new.size as i128 * new.entry as i128))
        .ok_or(IfOnlyError::Overflow)?;
    Ok(())
}

/// Splits a fee into the world's vault / protocol / creator ledgers. Returns the vault share.
pub fn split_fee(event: &mut Event, w: usize, fee: u64, cfg: &Config) -> Result<u64> {
    let p = fee as u128 * cfg.fee_protocol_pct as u128 / 100;
    let c = fee as u128 * cfg.fee_creator_pct as u128 / 100;
    let v = fee as u128 - p - c;
    event.protocol_bal[w] = event.protocol_bal[w].checked_add(p as i64).ok_or(IfOnlyError::Overflow)?;
    event.creator_bal[w] = event.creator_bal[w].checked_add(c as i64).ok_or(IfOnlyError::Overflow)?;
    event.vault_bal[w] = event.vault_bal[w].checked_add(v as i64).ok_or(IfOnlyError::Overflow)?;
    event.fees_total[w] = event.fees_total[w].checked_add(fee).ok_or(IfOnlyError::Overflow)?;
    Ok(v as u64)
}

/// Charges `fee` from the trader's world balance into the ledgers.
pub fn charge_fee(event: &mut Event, acct: &mut WorldAccount, w: usize, fee: u64, cfg: &Config) -> Result<()> {
    if fee == 0 {
        return Ok(());
    }
    acct.bal[w] = acct.bal[w].checked_sub(fee as i64).ok_or(IfOnlyError::Overflow)?;
    acct.fees_paid = acct.fees_paid.saturating_add(fee);
    split_fee(event, w, fee, cfg)?;
    Ok(())
}

/// Settles realized pnl between the trader and the world vault. Profits are capped by the
/// vault's balance in that world (the shortfall is the haircut), so the vault never goes negative.
/// Returns (pnl applied, haircut).
pub fn settle_pnl(event: &mut Event, acct: &mut WorldAccount, w: usize, pnl: i128) -> Result<(i64, u64)> {
    let (applied, haircut) = if pnl >= 0 {
        let avail = event.vault_bal[w].max(0) as i128;
        let paid = pnl.min(avail);
        (paid, pnl - paid)
    } else {
        (pnl, 0)
    };
    let a = to_i64(applied)?;
    acct.bal[w] = acct.bal[w].checked_add(a).ok_or(IfOnlyError::Overflow)?;
    event.vault_bal[w] = event.vault_bal[w].checked_sub(a).ok_or(IfOnlyError::Overflow)?;
    acct.realized_pnl[w] = acct.realized_pnl[w].saturating_add(a);
    Ok((a, to_u64(haircut)?))
}

/// If the account has no positions left in world `w` and a negative balance, the world vault
/// absorbs the debt (up to what it holds). Returns the amount absorbed.
pub fn absorb_bad_debt(event: &mut Event, acct: &mut WorldAccount, w: usize) -> Result<u64> {
    if acct.bal[w] >= 0 || acct.has_positions(w) {
        return Ok(0);
    }
    let debt = acct.bal[w].unsigned_abs();
    let take = debt.min(event.vault_bal[w].max(0) as u64);
    acct.bal[w] += take as i64;
    event.vault_bal[w] -= take as i64;
    Ok(take)
}

pub struct Risk {
    pub equity: i128,
    pub im: i128,
    pub mm: i128,
}

pub fn margin_bps(event: &Event, cfg: &Config) -> (u16, u16) {
    if event.is_reality() {
        (cfg.im_bps_reality, cfg.mm_bps_reality)
    } else {
        (cfg.im_bps, cfg.mm_bps)
    }
}

/// Equity and margin requirements of `acct` in world `w` at current marks.
pub fn world_risk(event: &Event, acct: &WorldAccount, w: usize, prices: &[u64; MAX_MARKETS], cfg: &Config) -> Result<Risk> {
    let (im_bps, mm_bps) = margin_bps(event, cfg);
    let mut equity = acct.bal[w] as i128;
    let mut im = 0i128;
    let mut mm = 0i128;
    for m in 0..event.n_markets as usize {
        let p = acct.pos[w][m];
        if p.size == 0 {
            continue;
        }
        let mk = &event.markets[m];
        let mkp = mark(prices[m], mk.worlds[w].skew, mk.skew_scale)?;
        equity += div_floor(p.size as i128 * (mkp as i128 - p.entry as i128), ONE);
        let n = notional(p.size, mkp);
        im += n * im_bps as i128 / BPS;
        mm += n * mm_bps as i128 / BPS;
    }
    Ok(Risk { equity, im, mm })
}

/// Aggregate unrealized pnl of all traders in world `w` (positive = owed by the vault).
pub fn traders_upnl(event: &Event, w: usize, prices: &[u64; MAX_MARKETS]) -> Result<i128> {
    let mut total = 0i128;
    for m in 0..event.n_markets as usize {
        let mk = &event.markets[m];
        let mw = &mk.worlds[w];
        if mw.skew == 0 && mw.entry_sum == 0 {
            continue;
        }
        let mkp = mark(prices[m], mw.skew, mk.skew_scale)?;
        total += div_floor(mw.skew as i128 * mkp as i128 - mw.entry_sum, ONE);
    }
    Ok(total)
}

/// vault_bal[w] ≥ max(0, Σ trader uPnL in w).
pub fn vault_guard_ok(event: &Event, w: usize, prices: &[u64; MAX_MARKETS]) -> Result<bool> {
    let owed = traders_upnl(event, w, prices)?.max(0);
    Ok(event.vault_bal[w] as i128 >= owed)
}
