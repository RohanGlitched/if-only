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
/// u64 → i64 without wrapping (amounts ≥ 2^63 are rejected, never reinterpreted as negative).
pub fn u2i(v: u64) -> Result<i64> {
    i64::try_from(v).map_err(|_| error!(IfOnlyError::Overflow))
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

/// v4: a liquidation transfers the position to the world vault's backstop instead of closing it against
/// the skew: the victim's size leaves OI and Σ size·entry, the skew (the pricing curve) stays where it was.
/// The backstop is implicit: skew − (oi_long − oi_short).
pub fn update_market_world_keep_skew(mw: &mut MarketWorld, old: Pos, new: Pos) -> Result<()> {
    let skew = mw.skew;
    update_market_world(mw, old, new)?;
    mw.skew = skew;
    Ok(())
}

/// Net trader position (Σ size over accounts) of a market-world.
pub fn net_size(mw: &MarketWorld) -> i128 {
    mw.oi_long as i128 - mw.oi_short as i128
}

/// v4: the vault backstop's implicit position in a market-world (from liquidations): skew − Σ size.
pub fn backstop_size(mw: &MarketWorld) -> i128 {
    mw.skew as i128 - net_size(mw)
}

// ------------------------------------------------------------------ premium EMA (v4)

/// skew/skew_scale in EMA_SCALE fixed point, clamped to i32.
pub fn ema_target(skew: i64, skew_scale: u64) -> i32 {
    if skew_scale == 0 {
        return 0;
    }
    let v = skew as i128 * EMA_SCALE / skew_scale as i128;
    v.clamp(i32::MIN as i128, i32::MAX as i128) as i32
}

/// Advances every market-world's premium EMA to `t`, with the skew held since the last update. Call before
/// anything changes a skew. Several updates in one slot are no-ops (dt = 0), so a push cannot move the EMA
/// within a transaction, and holding one for a few slots moves it by about dt/tau of the push.
pub fn update_ema(e: &mut Event, t: i64, tau: i64) {
    let tt = t.clamp(1, u32::MAX as i64) as u32;
    let n = (e.n_markets as usize).min(MAX_MARKETS);
    if e.ema_ts == 0 {
        for w in 0..2 {
            for m in 0..n {
                e.ema_prem[w][m] = ema_target(e.markets[m].worlds[w].skew, e.markets[m].skew_scale);
            }
        }
        e.ema_ts = tt;
        return;
    }
    if tt <= e.ema_ts {
        return;
    }
    let dt = (tt - e.ema_ts) as i128;
    let tau = tau.max(1) as i128;
    for w in 0..2 {
        for m in 0..n {
            let cur = ema_target(e.markets[m].worlds[w].skew, e.markets[m].skew_scale) as i128;
            let old = e.ema_prem[w][m] as i128;
            let v = old + (cur - old) * dt / (dt + tau);
            e.ema_prem[w][m] = v.clamp(i32::MIN as i128, i32::MAX as i128) as i32;
        }
    }
    e.ema_ts = tt;
}

/// The time-weighted skew of a market-world (asset 6dp), from its premium EMA.
pub fn ema_skew(e: &Event, w: usize, m: usize) -> i64 {
    let ss = e.markets[m].skew_scale as i128;
    if e.ema_ts == 0 {
        return e.markets[m].worlds[w].skew;
    }
    let v = e.ema_prem[w][m] as i128 * ss / EMA_SCALE;
    v.clamp(i64::MIN as i128, i64::MAX as i128) as i64
}

/// Oracle events whose branch market trades the condition asset (only events created before v2 can have
/// one): while open, a fill in a world must sit on that world's side of the threshold, so a YES-world long
/// bought below the threshold is not a free option. v4: margin, liquidation and the vault guard value those
/// positions with the same clamp.
pub fn clamp_to_condition(e: &Event, w: usize, m: usize, px: u64) -> u64 {
    if e.kind != KIND_ORACLE || e.status != STATUS_OPEN || e.markets[m].asset_id != e.cond_asset {
        return px;
    }
    let above = (w == YES as usize) == (e.cond_cmp == CMP_GTE);
    if above {
        px.max(e.cond_threshold)
    } else {
        px.min(e.cond_threshold.saturating_sub(1).max(1))
    }
}

/// Splits a fee into the world's vault / protocol / creator ledgers. Returns the vault share.
pub fn split_fee(event: &mut Event, w: usize, fee: u64, cfg: &Config) -> Result<u64> {
    let p = fee as u128 * cfg.fee_protocol_pct as u128 / 100;
    let c = fee as u128 * cfg.fee_creator_pct as u128 / 100;
    let v = fee as u128 - p - c;
    event.protocol_bal[w] = event.protocol_bal[w].checked_add(u2i(p as u64)?).ok_or(IfOnlyError::Overflow)?;
    event.creator_bal[w] = event.creator_bal[w].checked_add(u2i(c as u64)?).ok_or(IfOnlyError::Overflow)?;
    event.vault_bal[w] = event.vault_bal[w].checked_add(u2i(v as u64)?).ok_or(IfOnlyError::Overflow)?;
    event.fees_total[w] = event.fees_total[w].checked_add(fee).ok_or(IfOnlyError::Overflow)?;
    Ok(v as u64)
}

/// Charges `fee` from the trader's world balance into the ledgers.
pub fn charge_fee(event: &mut Event, acct: &mut WorldAccount, w: usize, fee: u64, cfg: &Config) -> Result<()> {
    if fee == 0 {
        return Ok(());
    }
    acct.bal[w] = acct.bal[w].checked_sub(u2i(fee)?).ok_or(IfOnlyError::Overflow)?;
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
    let t = u2i(take)?;
    acct.bal[w] = acct.bal[w].checked_add(t).ok_or(IfOnlyError::Overflow)?;
    event.vault_bal[w] = event.vault_bal[w].checked_sub(t).ok_or(IfOnlyError::Overflow)?;
    Ok(take)
}

pub struct Risk {
    pub equity: i128,
    pub im: i128,
    pub mm: i128,
    /// Price impact of closing every position from zero skew: Σ notional·|size|/(2·skew_scale).
    pub impact: i128,
}

pub fn margin_bps(event: &Event, cfg: &Config) -> (u16, u16) {
    if event.is_reality() {
        (cfg.im_bps_reality, cfg.mm_bps_reality)
    } else {
        (cfg.im_bps, cfg.mm_bps)
    }
}

/// How positions are valued. Every price passes through the condition clamp (v4), like every fill.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Val {
    /// At the fill price for closing the full size now (what the position can actually realise).
    Exit,
    /// At the oracle price. Skew does not enter, so nobody can move it by trading.
    Oracle,
    /// v4: at the fill price for closing the full size on the curve at the time-weighted skew (the premium
    /// EMA). It includes the premium the position can realise, and a push has to be held for minutes to move it.
    Ema,
}

/// Equity and margin requirements of `acct` in world `w`. Requirements use the notional at the valuation price.
pub fn world_risk(event: &Event, acct: &WorldAccount, w: usize, prices: &[u64; MAX_MARKETS], cfg: &Config, val: Val) -> Result<Risk> {
    let (im_bps, mm_bps) = margin_bps(event, cfg);
    let mut equity = acct.bal[w] as i128;
    let mut im = 0i128;
    let mut mm = 0i128;
    let mut impact = 0i128;
    for m in 0..event.n_markets as usize {
        let p = acct.pos[w][m];
        if p.size == 0 {
            continue;
        }
        let mk = &event.markets[m];
        let q = p.size.checked_neg().ok_or(IfOnlyError::Overflow)?;
        let raw = match val {
            Val::Exit => fill_price(prices[m], mk.worlds[w].skew, q, mk.skew_scale)?,
            Val::Oracle => prices[m],
            Val::Ema => fill_price(prices[m], ema_skew(event, w, m), q, mk.skew_scale)?,
        };
        let px = clamp_to_condition(event, w, m, raw);
        equity += div_floor(p.size as i128 * (px as i128 - p.entry as i128), ONE);
        let n = notional(p.size, px);
        im += n * im_bps as i128 / BPS;
        mm += n * mm_bps as i128 / BPS;
        impact += n * (p.size as i128).abs() / (2 * mk.skew_scale as i128);
    }
    Ok(Risk { equity, im, mm, impact })
}

/// Initial-margin test for risk-increasing actions (trades, merges, swaps out of a world):
/// equity at the exit price ≥ IM, equity at the oracle price minus the closing impact ≥ IM, and (v4) equity
/// at the time-weighted (EMA) curve ≥ IM, so nothing opened now is liquidatable as soon as it opens.
pub fn margin_ok(event: &Event, acct: &WorldAccount, w: usize, prices: &[u64; MAX_MARKETS], cfg: &Config) -> Result<bool> {
    if !acct.has_positions(w) {
        return Ok(true);
    }
    let ex = world_risk(event, acct, w, prices, cfg, Val::Exit)?;
    let or = world_risk(event, acct, w, prices, cfg, Val::Oracle)?;
    let em = world_risk(event, acct, w, prices, cfg, Val::Ema)?;
    Ok(ex.equity >= or.im && or.equity - or.impact >= or.im && em.equity >= or.im)
}

/// Maintenance test (v4): equity on the skew curve at the time-weighted skew < MM. It counts the premium a
/// position can actually realise (unlike the raw oracle), and a push must be held for minutes to move it.
pub fn liquidatable(event: &Event, acct: &WorldAccount, w: usize, prices: &[u64; MAX_MARKETS], cfg: &Config) -> Result<(bool, Risk)> {
    let r = world_risk(event, acct, w, prices, cfg, Val::Ema)?;
    Ok((acct.has_positions(w) && r.equity < r.mm, r))
}

/// Aggregate unrealized pnl of all traders in world `w` (positive = owed by the vault), valued at the
/// price that closes the whole net trader position from the current skew. v4: the net position is
/// Σ size (oi_long − oi_short); the skew can also hold the vault backstop's implicit position.
pub fn traders_upnl(event: &Event, w: usize, prices: &[u64; MAX_MARKETS]) -> Result<i128> {
    let mut total = 0i128;
    for m in 0..event.n_markets as usize {
        let mk = &event.markets[m];
        let mw = &mk.worlds[w];
        let net = net_size(mw);
        if net == 0 && mw.entry_sum == 0 {
            continue;
        }
        let q = to_i64(-net)?;
        let px = clamp_to_condition(event, w, m, fill_price(prices[m], mw.skew, q, mk.skew_scale)?);
        total += div_floor(net * px as i128 - mw.entry_sum, ONE);
    }
    Ok(total)
}

/// vault_bal[w] ≥ max(0, Σ trader uPnL in w).
pub fn vault_guard_ok(event: &Event, w: usize, prices: &[u64; MAX_MARKETS]) -> Result<bool> {
    let owed = traders_upnl(event, w, prices)?.max(0);
    Ok(event.vault_bal[w] as i128 >= owed)
}

/// Largest part of `q` that keeps |skew| within the premium cap, or all of it if it does not grow |skew| past the cap.
pub fn clamp_to_cap(skew: i64, q: i64, skew_scale: u64, max_premium_bps: u16) -> i64 {
    let cap = (max_premium_bps as i128 * skew_scale as i128 / BPS) as i128;
    let new = skew as i128 + q as i128;
    if new.abs() <= cap || new.abs() <= (skew as i128).abs() {
        return q;
    }
    if q > 0 {
        (cap - skew as i128).clamp(0, q as i128) as i64
    } else {
        (-cap - skew as i128).clamp(q as i128, 0) as i64
    }
}

/// True if a trade from `skew` by `q` would leave |skew| above the cap and larger than before.
pub fn over_cap(skew: i64, q: i64, skew_scale: u64, max_premium_bps: u16) -> bool {
    let new = skew as i128 + q as i128;
    new.abs() * BPS > max_premium_bps as i128 * skew_scale as i128 && new.abs() > (skew as i128).abs()
}

// ------------------------------------------------------------------ conservation

/// The event's own ledgers in world `w`: vault + protocol + creator + pool reserve.
pub fn event_ledger(e: &Event, w: usize) -> i128 {
    let reserve = if w == 0 { e.pool_x } else { e.pool_y };
    e.vault_bal[w] as i128 + e.protocol_bal[w] as i128 + e.creator_bal[w] as i128 + reserve as i128
}

/// Ledger total of world `w` over the event and the given (distinct) accounts.
pub fn ledger(e: &Event, w: usize, accts: &[&WorldAccount]) -> i128 {
    event_ledger(e, w) + accts.iter().map(|a| a.bal[w] as i128).sum::<i128>()
}

pub struct Snap {
    pub l: [i128; 2],
    pub split: u64,
}

pub fn snap(e: &Event, accts: &[&WorldAccount]) -> Snap {
    Snap { l: [ledger(e, 0, accts), ledger(e, 1, accts)], split: e.total_split }
}

/// Post-condition: in each of `worlds`, the ledger change equals the change of total_split (the escrow).
pub fn check_conservation(before: &Snap, e: &Event, accts: &[&WorldAccount], worlds: &[usize]) -> Result<()> {
    let ds = e.total_split as i128 - before.split as i128;
    for &w in worlds {
        require!(ledger(e, w, accts) - before.l[w] == ds, IfOnlyError::Conservation);
    }
    Ok(())
}
