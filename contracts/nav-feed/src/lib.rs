#![no_std]
//! # Curb NAV feed
//!
//! A tokenized fund publishes one number a day that matters: its net asset
//! value per share. This contract records each print and serves the history
//! through the SEP-40 price feed interface, so the Curb pool (and any SEP-40
//! reader, such as a Blend pool) prices fund shares from NAV and never from a
//! thin secondary market.
//!
//! The feed refuses prints that cannot be right: non-positive values, values
//! dated in the future or not newer than the last one, and single steps larger
//! than `max_step_bps`. A fund whose NAV really moves that much is a story for
//! a human, not a feed. Softer judgement (is this print too old, did it move
//! too much to trust without a second look?) belongs to each reader, and the
//! Curb pool makes it in its own pre-flight check.

use curb_interfaces::{Asset, PriceData, PriceFeed};
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contractmeta, contracttype,
    panic_with_error, vec, Address, BytesN, ContractExecutable, Env, Vec,
};

contractmeta!(
    key = "Description",
    val = "Curb NAV feed (SEP-40). One print a day from the fund administrator; refuses stale, future or out-of-band prints."
);
contractmeta!(key = "Source", val = "https://github.com/0xdopewilly/curb");

#[cfg(test)]
mod test;

const DAY_IN_LEDGERS: u32 = 17_280;
const TTL_EXTEND_TO: u32 = 60 * DAY_IN_LEDGERS;
const TTL_THRESHOLD: u32 = TTL_EXTEND_TO - DAY_IN_LEDGERS;
/// The most records `prices` will return in one call.
pub const MAX_RECORDS: u32 = 64;
/// Hard ceiling for `max_step_bps`.
pub const STEP_CEILING_BPS: u32 = 5_000;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// A NAV must be greater than zero.
    NotPositive = 1,
    /// The print is dated after the current ledger.
    FromTheFuture = 2,
    /// The print is not newer than the last one.
    NotNewer = 3,
    /// The print moved further from the last one than `max_step_bps` allows.
    StepTooLarge = 4,
    /// A configuration value is out of range.
    BadConfig = 5,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Admin,
    Publisher,
    Base,
    Asset,
    Decimals,
    Resolution,
    MaxStepBps,
    Count,
    Record(u32),
}

/// Emitted for every accepted print.
#[contractevent(topics = ["nav"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct NavPublished {
    #[topic]
    pub asset: Asset,
    pub price: i128,
    pub timestamp: u64,
    /// The print it replaced, if any.
    pub previous: Option<i128>,
}

#[contract]
pub struct NavFeed;

#[contractimpl]
impl NavFeed {
    /// * `base` - the asset prices are quoted in (USDC for a dollar fund).
    /// * `asset` - the fund share this feed prices.
    /// * `decimals` - scale of every price, e.g. 14 means `1.0412` is
    ///   `104_120_000_000_000`.
    /// * `resolution` - expected seconds between prints (86400 for a daily
    ///   NAV).
    /// * `max_step_bps` - the largest move one print may make.
    #[allow(clippy::too_many_arguments)]
    pub fn __constructor(
        env: Env,
        admin: Address,
        publisher: Address,
        base: Asset,
        asset: Asset,
        decimals: u32,
        resolution: u32,
        max_step_bps: u32,
    ) {
        if decimals > 18 || resolution == 0 || max_step_bps == 0 || max_step_bps > STEP_CEILING_BPS
        {
            panic_with_error!(&env, Error::BadConfig);
        }
        let s = env.storage().instance();
        s.set(&DataKey::Admin, &admin);
        s.set(&DataKey::Publisher, &publisher);
        s.set(&DataKey::Base, &base);
        s.set(&DataKey::Asset, &asset);
        s.set(&DataKey::Decimals, &decimals);
        s.set(&DataKey::Resolution, &resolution);
        s.set(&DataKey::MaxStepBps, &max_step_bps);
        s.set(&DataKey::Count, &0u32);
    }

    /// Records a new NAV print. Only the publisher may call it.
    pub fn publish(env: Env, price: i128, timestamp: u64) {
        Self::publisher(env.clone()).require_auth();
        if price <= 0 {
            panic_with_error!(&env, Error::NotPositive);
        }
        if timestamp > env.ledger().timestamp() {
            panic_with_error!(&env, Error::FromTheFuture);
        }
        let count = count(&env);
        let previous = last_record(&env, count);
        if let Some(prev) = &previous {
            if timestamp <= prev.timestamp {
                panic_with_error!(&env, Error::NotNewer);
            }
            let max_step = i128::from(max_step_bps(&env));
            // |price - prev| / prev > max_step / 10_000, without division.
            if (price - prev.price).abs() * 10_000 > max_step * prev.price {
                panic_with_error!(&env, Error::StepTooLarge);
            }
        }

        let key = DataKey::Record(count);
        env.storage()
            .persistent()
            .set(&key, &PriceData { price, timestamp });
        env.storage()
            .persistent()
            .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
        env.storage().instance().set(&DataKey::Count, &(count + 1));
        extend_instance(&env);

        NavPublished {
            asset: fund_asset(&env),
            price,
            timestamp,
            previous: previous.map(|p| p.price),
        }
        .publish(&env);
    }

    /// Number of prints recorded so far.
    pub fn count(env: Env) -> u32 {
        count(&env)
    }

    pub fn admin(env: Env) -> Address {
        env.storage().instance().get(&DataKey::Admin).unwrap()
    }

    pub fn publisher(env: Env) -> Address {
        env.storage().instance().get(&DataKey::Publisher).unwrap()
    }

    pub fn max_step_bps(env: Env) -> u32 {
        max_step_bps(&env)
    }

    pub fn set_publisher(env: Env, publisher: Address) {
        Self::admin(env.clone()).require_auth();
        env.storage()
            .instance()
            .set(&DataKey::Publisher, &publisher);
        extend_instance(&env);
    }

    pub fn set_max_step_bps(env: Env, max_step_bps: u32) {
        Self::admin(env.clone()).require_auth();
        if max_step_bps == 0 || max_step_bps > STEP_CEILING_BPS {
            panic_with_error!(&env, Error::BadConfig);
        }
        env.storage()
            .instance()
            .set(&DataKey::MaxStepBps, &max_step_bps);
        extend_instance(&env);
    }

    pub fn set_admin(env: Env, admin: Address) {
        Self::admin(env.clone()).require_auth();
        env.storage().instance().set(&DataKey::Admin, &admin);
        extend_instance(&env);
    }

    pub fn upgrade(env: Env, wasm_hash: BytesN<32>) {
        Self::admin(env.clone()).require_auth();
        env.deployer()
            .update_current_contract(ContractExecutable::Wasm(wasm_hash));
    }
}

#[contractimpl]
impl PriceFeed for NavFeed {
    fn base(env: Env) -> Asset {
        env.storage().instance().get(&DataKey::Base).unwrap()
    }

    fn assets(env: Env) -> Vec<Asset> {
        vec![&env, fund_asset(&env)]
    }

    fn decimals(env: Env) -> u32 {
        env.storage().instance().get(&DataKey::Decimals).unwrap()
    }

    fn resolution(env: Env) -> u32 {
        env.storage().instance().get(&DataKey::Resolution).unwrap()
    }

    /// The print in force at `timestamp`: the latest one dated at or before
    /// it. A NAV holds until the next print replaces it.
    fn price(env: Env, asset: Asset, timestamp: u64) -> Option<PriceData> {
        if asset != fund_asset(&env) {
            return None;
        }
        // Prints are strictly increasing in time, so binary search for the
        // last index whose timestamp is <= `timestamp`.
        let (mut lo, mut hi) = (0u32, count(&env));
        while lo < hi {
            let mid = lo + (hi - lo) / 2;
            if record(&env, mid).timestamp <= timestamp {
                lo = mid + 1;
            } else {
                hi = mid;
            }
        }
        if lo == 0 {
            None
        } else {
            Some(record(&env, lo - 1))
        }
    }

    /// Up to `records` prints, newest first.
    fn prices(env: Env, asset: Asset, records: u32) -> Option<Vec<PriceData>> {
        let count = count(&env);
        if asset != fund_asset(&env) || count == 0 || records == 0 {
            return None;
        }
        let n = records.min(count).min(MAX_RECORDS);
        let mut out = Vec::new(&env);
        for i in 0..n {
            out.push_back(record(&env, count - 1 - i));
        }
        Some(out)
    }

    fn lastprice(env: Env, asset: Asset) -> Option<PriceData> {
        if asset != fund_asset(&env) {
            return None;
        }
        last_record(&env, count(&env))
    }
}

fn count(env: &Env) -> u32 {
    env.storage().instance().get(&DataKey::Count).unwrap_or(0)
}

fn max_step_bps(env: &Env) -> u32 {
    env.storage().instance().get(&DataKey::MaxStepBps).unwrap()
}

fn fund_asset(env: &Env) -> Asset {
    env.storage().instance().get(&DataKey::Asset).unwrap()
}

fn record(env: &Env, index: u32) -> PriceData {
    env.storage()
        .persistent()
        .get(&DataKey::Record(index))
        .unwrap()
}

fn last_record(env: &Env, count: u32) -> Option<PriceData> {
    count.checked_sub(1).map(|i| record(env, i))
}

fn extend_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
}
