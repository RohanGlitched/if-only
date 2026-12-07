//! Price reads: Pyth PriceUpdateV2 accounts parsed by hand, plus the manual (posted) fallback.

use anchor_lang::prelude::*;
use anchor_lang::Discriminator;

use crate::errors::IfOnlyError;
use crate::state::*;

/// Pyth Solana receiver program (owner of the sponsored PriceUpdateV2 accounts).
pub const PYTH_RECEIVER: Pubkey = pubkey!("rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ");
/// sha256("account:PriceUpdateV2")[..8]
pub const PRICE_UPDATE_V2_DISC: [u8; 8] = [34, 241, 35, 99, 157, 126, 244, 205];

pub struct PythPrice {
    pub price: u64,
    pub conf: u64,
    pub publish_ts: i64,
}

fn rd_i64(d: &[u8], o: usize) -> Result<i64> {
    let b: [u8; 8] = d.get(o..o + 8).ok_or(IfOnlyError::PythNotPriceUpdate)?.try_into().unwrap();
    Ok(i64::from_le_bytes(b))
}
fn rd_u64(d: &[u8], o: usize) -> Result<u64> {
    Ok(rd_i64(d, o)? as u64)
}
fn rd_i32(d: &[u8], o: usize) -> Result<i32> {
    let b: [u8; 4] = d.get(o..o + 4).ok_or(IfOnlyError::PythNotPriceUpdate)?.try_into().unwrap();
    Ok(i32::from_le_bytes(b))
}

/// Scales a Pyth fixed-point value with exponent `expo` to 6 decimals.
fn to_6dp(v: u64, expo: i32) -> Result<u64> {
    let shift = expo + 6;
    if shift >= 0 {
        let m = 10u128.checked_pow(shift as u32).ok_or(IfOnlyError::Overflow)?;
        let r = (v as u128).checked_mul(m).ok_or(IfOnlyError::Overflow)?;
        u64::try_from(r).map_err(|_| error!(IfOnlyError::Overflow))
    } else {
        let d = 10u128.checked_pow((-shift) as u32).ok_or(IfOnlyError::Overflow)?;
        Ok(((v as u128) / d) as u64)
    }
}

/// Reads a PriceUpdateV2 account. Checks the owner, discriminator, full verification and feed id.
pub fn read_pyth(acc: &AccountInfo, feed_id: &[u8; 32]) -> Result<PythPrice> {
    require_keys_eq!(*acc.owner, PYTH_RECEIVER, IfOnlyError::PythNotPriceUpdate);
    let d = acc.try_borrow_data()?;
    require!(d.len() >= 8 + 32 + 1 && d[..8] == PRICE_UPDATE_V2_DISC, IfOnlyError::PythNotPriceUpdate);
    let mut o = 8 + 32;
    match d[o] {
        0 => return err!(IfOnlyError::PythNotVerified),
        1 => o += 1,
        _ => return err!(IfOnlyError::PythNotPriceUpdate),
    }
    let fid = d.get(o..o + 32).ok_or(IfOnlyError::PythNotPriceUpdate)?;
    require!(fid == feed_id, IfOnlyError::PythFeedMismatch);
    o += 32;
    let price = rd_i64(&d, o)?;
    let conf = rd_u64(&d, o + 8)?;
    let expo = rd_i32(&d, o + 16)?;
    let publish_ts = rd_i64(&d, o + 20)?;
    require!(price > 0, IfOnlyError::BadPrice);
    let p = to_6dp(price as u64, expo)?;
    require!(p > 0, IfOnlyError::BadPrice);
    Ok(PythPrice { price: p, conf: to_6dp(conf, expo)?, publish_ts })
}

/// Refreshes an oracle from its source and returns the price to use now.
/// Pyth source: reads the update fresh, caches it and samples history. Manual source: uses the cached post.
pub fn refresh(oracle: &mut Oracle, pyth: Option<&AccountInfo>, now: i64, max_staleness: i64) -> Result<u64> {
    if oracle.source == SOURCE_PYTH {
        let acc = pyth.ok_or(IfOnlyError::MissingPriceAccounts)?;
        require_keys_eq!(acc.key(), oracle.pyth_account, IfOnlyError::PythAccountMismatch);
        let p = read_pyth(acc, &oracle.feed_id)?;
        if p.publish_ts >= oracle.publish_ts {
            oracle.price = p.price;
            oracle.conf = p.conf;
            oracle.publish_ts = p.publish_ts;
            oracle.push_sample(p.publish_ts, p.price);
        }
    }
    require!(oracle.price > 0, IfOnlyError::BadPrice);
    require!(now.saturating_sub(oracle.publish_ts) <= max_staleness, IfOnlyError::StalePrice);
    Ok(oracle.price)
}

/// Loads fresh prices for every market of `event` from `rem`, laid out as
/// [oracle(asset of market 0), pyth(market 0), oracle(market 1), pyth(market 1), ...].
/// Oracles passed writable get their cache and history updated.
pub fn load_prices(
    event: &Event,
    rem: &[AccountInfo],
    program_id: &Pubkey,
    now: i64,
    max_staleness: i64,
) -> Result<[u64; MAX_MARKETS]> {
    let n = event.n_markets as usize;
    require!(rem.len() >= 2 * n, IfOnlyError::MissingPriceAccounts);
    let mut out = [0u64; MAX_MARKETS];
    for m in 0..n {
        let oi = &rem[2 * m];
        let pi = &rem[2 * m + 1];
        // Only init_oracle creates Oracle accounts (one PDA per asset): owner + discriminator + asset id identify it.
        require_keys_eq!(*oi.owner, *program_id, IfOnlyError::MissingPriceAccounts);
        require!(oi.is_writable, IfOnlyError::MissingPriceAccounts);
        let mut data = oi.try_borrow_mut_data()?;
        require!(
            data.len() >= ORACLE_SPACE && data[..8] == *Oracle::DISCRIMINATOR,
            IfOnlyError::MissingPriceAccounts
        );
        let oracle: &mut Oracle = bytemuck::from_bytes_mut(&mut data[8..ORACLE_SPACE]);
        require!(oracle.asset_id == event.markets[m].asset_id, IfOnlyError::OracleMismatch);
        out[m] = refresh(oracle, Some(pi), now, max_staleness)?;
    }
    Ok(out)
}
