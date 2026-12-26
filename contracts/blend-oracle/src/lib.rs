#![no_std]
//! # Curb's Blend oracle
//!
//! A Blend pool reads the price of every reserve from one SEP-40 oracle. The
//! Curb NAV feed prices one asset, the fund share, quoted in USDC. A pool that
//! lends USDC against fund shares needs both, so this contract serves both:
//!
//! * the fund share at the feed's latest NAV, the same print the Curb pool
//!   pays on exit. One trade on a thin market cannot move it;
//! * USDC, the asset the feed quotes in, at exactly one.
//!
//! It keeps no prices of its own and has no admin: it holds the feed's address
//! and passes every fund read straight through, so a new NAV reaches the Blend
//! pool in the same ledger it reaches Curb. If the feed has no print, the fund
//! has no price, and the Blend pool refuses to lend against it.
use curb_interfaces::{Asset, PriceData, PriceFeed, PriceFeedClient};
use soroban_sdk::{contract, contractimpl, contractmeta, contracttype, vec, Address, Env, Vec};

contractmeta!(
    key = "Description",
    val = "Curb's Blend oracle (SEP-40): the fund at NAV from the Curb feed, USDC at exactly one. No admin."
);
contractmeta!(key = "Source", val = "https://github.com/0xdopewilly/curb");

#[cfg(test)]
mod test;

const DAY_IN_LEDGERS: u32 = 17_280;
const TTL_EXTEND_TO: u32 = 60 * DAY_IN_LEDGERS;
const TTL_THRESHOLD: u32 = TTL_EXTEND_TO - DAY_IN_LEDGERS;

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Feed,
}

#[contract]
pub struct BlendOracle;

#[contractimpl]
impl BlendOracle {
    /// * `feed` - the Curb NAV feed for the fund this pool lends against.
    pub fn __constructor(env: Env, feed: Address) {
        env.storage().instance().set(&DataKey::Feed, &feed);
        extend_instance(&env);
    }

    /// The NAV feed every fund price comes from.
    pub fn feed(env: Env) -> Address {
        feed_address(&env)
    }
}

#[contractimpl]
impl PriceFeed for BlendOracle {
    /// The feed's quote asset (USDC).
    fn base(env: Env) -> Asset {
        feed(&env).base()
    }

    /// USDC first, then the fund.
    fn assets(env: Env) -> Vec<Asset> {
        let feed = feed(&env);
        let mut out = vec![&env, feed.base()];
        out.append(&feed.assets());
        out
    }

    fn decimals(env: Env) -> u32 {
        feed(&env).decimals()
    }

    fn resolution(env: Env) -> u32 {
        feed(&env).resolution()
    }

    /// USDC is worth one at any time; the fund is the NAV in force then.
    fn price(env: Env, asset: Asset, timestamp: u64) -> Option<PriceData> {
        let feed = feed(&env);
        if asset == feed.base() {
            return Some(PriceData {
                price: one(&feed),
                timestamp: timestamp.min(env.ledger().timestamp()),
            });
        }
        feed.price(&asset, &timestamp)
    }

    /// For USDC a single record, dated now; for the fund, the feed's history.
    fn prices(env: Env, asset: Asset, records: u32) -> Option<Vec<PriceData>> {
        let feed = feed(&env);
        if asset == feed.base() {
            if records == 0 {
                return None;
            }
            return Some(vec![&env, now_at_one(&env, &feed)]);
        }
        feed.prices(&asset, &records)
    }

    /// What a Blend pool calls on every action that needs a price.
    fn lastprice(env: Env, asset: Asset) -> Option<PriceData> {
        extend_instance(&env);
        let feed = feed(&env);
        if asset == feed.base() {
            return Some(now_at_one(&env, &feed));
        }
        feed.lastprice(&asset)
    }
}

fn feed_address(env: &Env) -> Address {
    env.storage().instance().get(&DataKey::Feed).unwrap()
}

fn feed(env: &Env) -> PriceFeedClient<'_> {
    PriceFeedClient::new(env, &feed_address(env))
}

/// One unit of the quote asset at the feed's scale.
fn one(feed: &PriceFeedClient) -> i128 {
    10i128.pow(feed.decimals())
}

fn now_at_one(env: &Env, feed: &PriceFeedClient) -> PriceData {
    PriceData {
        price: one(feed),
        timestamp: env.ledger().timestamp(),
    }
}

fn extend_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
}
