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
    /// Publish time of the previous Pythnet aggregate for this feed.
    pub prev_publish_ts: i64,
}

fn rd_i64(d: &[u8], o: usize) -> Result<i64> {
    let b: [u8; 8] = d.get(o..o + 8).ok_or(IfOnlyError::PythNotPriceUpdate)?.try_into().unwrap();
    Ok(i64::from_le_bytes(b))
}
fn rd_u64(d: &[u8], o: usize) -> Result<u64> {
    let b: [u8; 8] = d.get(o..o + 8).ok_or(IfOnlyError::PythNotPriceUpdate)?.try_into().unwrap();
    Ok(u64::from_le_bytes(b))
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
/// Layout after the feed id: price i64, conf u64, expo i32, publish_time i64, prev_publish_time i64, ...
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
    let prev_publish_ts = rd_i64(&d, o + 28)?;
    require!(price > 0, IfOnlyError::BadPrice);
    let p = to_6dp(price as u64, expo)?;
    require!(p > 0, IfOnlyError::BadPrice);
    Ok(PythPrice { price: p, conf: to_6dp(conf, expo)?, publish_ts, prev_publish_ts })
}

/// A price read: value, confidence and publish time (USD 6dp).
#[derive(Clone, Copy, Default)]
pub struct Px {
    pub price: u64,
    pub conf: u64,
    pub publish_ts: i64,
}

/// Appends a history sample and records its prev_publish_time in the v4 extension (if the account has one).
pub fn record_sample(oracle: &mut Oracle, ext: &mut [u8], ts: i64, price: u64, prev_ts: i64) -> bool {
    match oracle.push_sample(ts, price, prev_ts) {
        Some(i) => {
            ext_set_prev(ext, i, prev_ts);
            true
        }
        None => false,
    }
}

/// Splits an Oracle account's data into the struct and the v4 extension (empty if the account predates it).
pub fn split_oracle(data: &mut [u8]) -> Result<(&mut Oracle, &mut [u8])> {
    require!(data.len() >= ORACLE_SPACE && data[..8] == *Oracle::DISCRIMINATOR, IfOnlyError::MissingPriceAccounts);
    let (head, ext) = data.split_at_mut(ORACLE_SPACE);
    Ok((bytemuck::from_bytes_mut(&mut head[8..]), ext))
}

/// Refreshes a (writable) oracle from its source and returns its price. Staleness is up to the caller.
/// Pyth source: reads the update, caches it if newer and samples history (v4: with its prev_publish_time).
/// Manual source: the cached post.
pub fn refresh(oracle: &mut Oracle, ext: &mut [u8], pyth: Option<&AccountInfo>) -> Result<Px> {
    if oracle.source == SOURCE_PYTH {
        let acc = pyth.ok_or(IfOnlyError::MissingPriceAccounts)?;
        require_keys_eq!(acc.key(), oracle.pyth_account, IfOnlyError::PythAccountMismatch);
        let p = read_pyth(acc, &oracle.feed_id)?;
        if p.publish_ts >= oracle.publish_ts {
            oracle.price = p.price;
            oracle.conf = p.conf;
            oracle.publish_ts = p.publish_ts;
            record_sample(oracle, ext, p.publish_ts, p.price, p.prev_publish_ts);
        }
    }
    require!(oracle.price > 0, IfOnlyError::BadPrice);
    Ok(Px { price: oracle.price, conf: oracle.conf, publish_ts: oracle.publish_ts })
}

/// Same as `refresh` for an oracle passed read-only: uses the newer of the cache and the Pyth account, writes nothing.
fn peek(oracle: &Oracle, pyth: &AccountInfo) -> Result<Px> {
    let mut px = Px { price: oracle.price, conf: oracle.conf, publish_ts: oracle.publish_ts };
    if oracle.source == SOURCE_PYTH {
        require_keys_eq!(pyth.key(), oracle.pyth_account, IfOnlyError::PythAccountMismatch);
        let p = read_pyth(pyth, &oracle.feed_id)?;
        if p.publish_ts >= oracle.publish_ts {
            px = Px { price: p.price, conf: p.conf, publish_ts: p.publish_ts };
        }
    }
    require!(px.price > 0, IfOnlyError::BadPrice);
    Ok(px)
}

/// Prices for an event's market slots, with their publish times and confidence.
pub struct Prices {
    pub px: [u64; MAX_MARKETS],
    pub conf: [u64; MAX_MARKETS],
    pub ts: [i64; MAX_MARKETS],
    pub now: i64,
}

impl Prices {
    /// Strict check for risk-increasing actions on market `m`: age ≤ staleness_risk and conf/price ≤ conf_bps.
    pub fn require_fresh(&self, m: usize, cfg: &Config) -> Result<()> {
        require!(self.now.saturating_sub(self.ts[m]) <= cfg.staleness_risk(), IfOnlyError::StalePrice);
        require!(
            (self.conf[m] as u128) * (BPS as u128) <= (cfg.conf_bps() as u128) * (self.px[m] as u128),
            IfOnlyError::PriceTooUncertain
        );
        Ok(())
    }
}

/// Loads prices for every market of `event` from `rem`, laid out as
/// [oracle(asset of market 0), pyth(market 0), oracle(market 1), pyth(market 1), ...].
/// Writable oracles get their cache and history updated; read-only ones are only read (no write lock).
/// Every price must be at most `max_staleness` old; callers apply the strict limit where risk grows.
pub fn load_prices(event: &Event, rem: &[AccountInfo], program_id: &Pubkey, now: i64, max_staleness: i64) -> Result<Prices> {
    let n = event.n_markets as usize;
    require!(rem.len() >= 2 * n, IfOnlyError::MissingPriceAccounts);
    let mut out = Prices { px: [0; MAX_MARKETS], conf: [0; MAX_MARKETS], ts: [0; MAX_MARKETS], now };
    for m in 0..n {
        let oi = &rem[2 * m];
        let pi = &rem[2 * m + 1];
        // Only init_oracle creates Oracle accounts (one PDA per asset): owner + discriminator + asset id identify it.
        require_keys_eq!(*oi.owner, *program_id, IfOnlyError::MissingPriceAccounts);
        let px = if oi.is_writable {
            let mut data = oi.try_borrow_mut_data()?;
            let (oracle, ext) = split_oracle(&mut data)?;
            require!(oracle.asset_id == event.markets[m].asset_id, IfOnlyError::OracleMismatch);
            refresh(oracle, ext, Some(pi))?
        } else {
            let data = oi.try_borrow_data()?;
            require!(data.len() >= ORACLE_SPACE && data[..8] == *Oracle::DISCRIMINATOR, IfOnlyError::MissingPriceAccounts);
            let oracle: &Oracle = bytemuck::from_bytes(&data[8..ORACLE_SPACE]);
            require!(oracle.asset_id == event.markets[m].asset_id, IfOnlyError::OracleMismatch);
            peek(oracle, pi)?
        };
        require!(now.saturating_sub(px.publish_ts) <= max_staleness, IfOnlyError::StalePrice);
        out.px[m] = px.price;
        out.conf[m] = px.conf;
        out.ts[m] = px.publish_ts;
    }
    Ok(out)
}

/// Reads the cached price of an Oracle account passed as a remaining account (no Pyth read).
pub fn cached_oracle(oi: &AccountInfo, program_id: &Pubkey, asset_id: u8) -> Result<Px> {
    require_keys_eq!(*oi.owner, *program_id, IfOnlyError::MissingPriceAccounts);
    let data = oi.try_borrow_data()?;
    require!(data.len() >= ORACLE_SPACE && data[..8] == *Oracle::DISCRIMINATOR, IfOnlyError::MissingPriceAccounts);
    let oracle: &Oracle = bytemuck::from_bytes(&data[8..ORACLE_SPACE]);
    require!(oracle.asset_id == asset_id, IfOnlyError::OracleMismatch);
    require!(oracle.price > 0, IfOnlyError::BadPrice);
    Ok(Px { price: oracle.price, conf: oracle.conf, publish_ts: oracle.publish_ts })
}
