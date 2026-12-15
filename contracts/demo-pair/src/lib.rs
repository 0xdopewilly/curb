#![no_std]
//! # Thin pair (DEMO)
//!
//! A constant-product pool for fund shares and USDC, kept thin on purpose.
//! It stands in for the market that priced USTRY when YieldBlox was drained
//! on 22 February 2026: a book with less than $1 an hour of volume, where one
//! trade moved the price from about $1.06 to $106.74.
//!
//! Its spot price is what a DEX-priced lending market reads, and it is where
//! such a market sells collateral. Curb never reads it.
//!
//! The admin can put the reserves back to a target (`reset`), the way an
//! arbitrageur would bring a real market back to fair value, so the demo can
//! be replayed.

#[cfg(test)]
mod test;

use curb_interfaces::math::{mul_div_ceil, mul_div_floor};
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contractmeta, contracttype,
    panic_with_error, token::TokenClient, Address, Env,
};

contractmeta!(
    key = "Description",
    val = "DEMO ONLY: a deliberately thin constant-product pair for a demo fund token and USDC. It shows how one trade moves a thin market's price."
);
contractmeta!(key = "Source", val = "https://github.com/0xdopewilly/curb");

/// Prices are quoted in USDC per share with 14 decimals, like the NAV feed.
pub const PRICE_DECIMALS: u32 = 14;
const PRICE_SCALE: i128 = 100_000_000_000_000;
const BPS: i128 = 10_000;
pub const MAX_FEE_BPS: u32 = 1_000;

const DAY_IN_LEDGERS: u32 = 17_280;
const TTL_EXTEND_TO: u32 = 60 * DAY_IN_LEDGERS;
const TTL_THRESHOLD: u32 = TTL_EXTEND_TO - DAY_IN_LEDGERS;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    NotPositive = 1,
    Slippage = 2,
    /// The trade would take the whole reserve, or more.
    TooLarge = 3,
    BadConfig = 4,
    MathOverflow = 5,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Reserves {
    /// Fund shares (7 decimals).
    pub fund: i128,
    /// USDC (7 decimals).
    pub usdc: i128,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Admin,
    Fund,
    Usdc,
    FeeBps,
    Reserves,
}

#[contractevent(topics = ["pair", "swap"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Swapped {
    #[topic]
    pub trader: Address,
    /// True when the trader bought fund shares with USDC.
    pub buy: bool,
    pub amount_in: i128,
    pub amount_out: i128,
    /// Spot price after the trade, 14 decimals.
    pub spot: i128,
}

#[contractevent(topics = ["pair", "reset"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Reset {
    pub fund: i128,
    pub usdc: i128,
    pub spot: i128,
}

#[contract]
pub struct ThinPair;

#[contractimpl]
impl ThinPair {
    /// `fee_bps` is charged on the amount in and stays in the pool. The pair
    /// starts empty; the admin seeds it with `reset`.
    pub fn __constructor(env: Env, admin: Address, fund: Address, usdc: Address, fee_bps: u32) {
        if fee_bps > MAX_FEE_BPS {
            panic_with_error!(&env, Error::BadConfig);
        }
        let s = env.storage().instance();
        s.set(&DataKey::Admin, &admin);
        s.set(&DataKey::Fund, &fund);
        s.set(&DataKey::Usdc, &usdc);
        s.set(&DataKey::FeeBps, &fee_bps);
        s.set(&DataKey::Reserves, &Reserves { fund: 0, usdc: 0 });
    }

    /// Buys fund shares with `usdc_in` USDC.
    pub fn buy(env: Env, trader: Address, usdc_in: i128, min_shares: i128) -> i128 {
        trader.require_auth();
        let mut r = reserves(&env);
        let out = amount_out(&env, usdc_in, r.usdc, r.fund);
        if out < min_shares {
            panic_with_error!(&env, Error::Slippage);
        }
        let pair = env.current_contract_address();
        TokenClient::new(&env, &usdc(&env)).transfer(&trader, &pair, &usdc_in);
        TokenClient::new(&env, &fund(&env)).transfer(&pair, &trader, &out);
        r.usdc += usdc_in;
        r.fund -= out;
        finish(&env, &r, trader, true, usdc_in, out);
        out
    }

    /// Sells `shares_in` fund shares for USDC.
    pub fn sell(env: Env, trader: Address, shares_in: i128, min_usdc: i128) -> i128 {
        trader.require_auth();
        let mut r = reserves(&env);
        let out = amount_out(&env, shares_in, r.fund, r.usdc);
        if out < min_usdc {
            panic_with_error!(&env, Error::Slippage);
        }
        let pair = env.current_contract_address();
        TokenClient::new(&env, &fund(&env)).transfer(&trader, &pair, &shares_in);
        TokenClient::new(&env, &usdc(&env)).transfer(&pair, &trader, &out);
        r.fund += shares_in;
        r.usdc -= out;
        finish(&env, &r, trader, false, shares_in, out);
        out
    }

    // ------------------------------------------------------------------ views

    /// USDC per share at the current reserves, 14 decimals. Zero when empty.
    pub fn spot(env: Env) -> i128 {
        spot(&env, &reserves(&env))
    }

    pub fn decimals(_env: Env) -> u32 {
        PRICE_DECIMALS
    }

    pub fn reserves(env: Env) -> Reserves {
        reserves(&env)
    }

    /// Shares a `buy` of `usdc_in` would return.
    pub fn quote_buy(env: Env, usdc_in: i128) -> i128 {
        let r = reserves(&env);
        amount_out(&env, usdc_in, r.usdc, r.fund)
    }

    /// USDC a `sell` of `shares_in` would return.
    pub fn quote_sell(env: Env, shares_in: i128) -> i128 {
        let r = reserves(&env);
        amount_out(&env, shares_in, r.fund, r.usdc)
    }

    /// The fewest shares a `sell` needs to raise at least `usdc_out`, or
    /// `None` if the pair does not hold that much USDC.
    pub fn shares_to_raise(env: Env, usdc_out: i128) -> Option<i128> {
        let r = reserves(&env);
        if usdc_out <= 0 || usdc_out >= r.usdc || r.fund <= 0 {
            return None;
        }
        let fee = i128::from(fee_bps(&env));
        // out >= target  <=>  net_in * (usdc - target) >= target * fund
        let net_in = mul_div_ceil(r.fund, usdc_out, r.usdc - usdc_out)?;
        mul_div_ceil(net_in, BPS, BPS - fee)
    }

    pub fn fee_bps(env: Env) -> u32 {
        fee_bps(&env)
    }

    pub fn admin(env: Env) -> Address {
        admin(&env)
    }

    // ------------------------------------------------------------------ admin

    /// Puts the reserves back to `fund` shares and `usdc` USDC, settling the
    /// difference with the admin in both directions.
    pub fn reset(env: Env, fund_target: i128, usdc_target: i128) {
        let admin = admin(&env);
        admin.require_auth();
        if fund_target <= 0 || usdc_target <= 0 {
            panic_with_error!(&env, Error::NotPositive);
        }
        let r = reserves(&env);
        let pair = env.current_contract_address();
        settle(&env, &fund(&env), &admin, &pair, fund_target - r.fund);
        settle(&env, &usdc(&env), &admin, &pair, usdc_target - r.usdc);
        let r = Reserves {
            fund: fund_target,
            usdc: usdc_target,
        };
        env.storage().instance().set(&DataKey::Reserves, &r);
        extend_instance(&env);
        Reset {
            fund: r.fund,
            usdc: r.usdc,
            spot: spot(&env, &r),
        }
        .publish(&env);
    }
}

/// Constant product with the fee taken from the amount in. Rounded down, so
/// the pool keeps any dust.
fn amount_out(env: &Env, amount_in: i128, reserve_in: i128, reserve_out: i128) -> i128 {
    if amount_in <= 0 {
        panic_with_error!(env, Error::NotPositive);
    }
    let fee = i128::from(fee_bps(env));
    let out = mul_div_floor(amount_in, BPS - fee, BPS)
        .and_then(|net| Some((net, reserve_in.checked_add(net)?)))
        .and_then(|(net, denom)| mul_div_floor(reserve_out, net, denom))
        .unwrap_or_else(|| panic_with_error!(env, Error::MathOverflow));
    if out <= 0 {
        panic_with_error!(env, Error::NotPositive);
    }
    if out >= reserve_out {
        panic_with_error!(env, Error::TooLarge);
    }
    out
}

/// Moves `amount` of `token` into the pair from `admin` when positive, out to
/// `admin` when negative.
fn settle(env: &Env, token: &Address, admin: &Address, pair: &Address, amount: i128) {
    let token = TokenClient::new(env, token);
    if amount > 0 {
        token.transfer(admin, pair, &amount);
    } else if amount < 0 {
        token.transfer(pair, admin, &-amount);
    }
}

fn finish(env: &Env, r: &Reserves, trader: Address, buy: bool, amount_in: i128, amount_out: i128) {
    env.storage().instance().set(&DataKey::Reserves, r);
    extend_instance(env);
    Swapped {
        trader,
        buy,
        amount_in,
        amount_out,
        spot: spot(env, r),
    }
    .publish(env);
}

fn spot(env: &Env, r: &Reserves) -> i128 {
    if r.fund <= 0 {
        return 0;
    }
    mul_div_floor(r.usdc, PRICE_SCALE, r.fund)
        .unwrap_or_else(|| panic_with_error!(env, Error::MathOverflow))
}

fn reserves(env: &Env) -> Reserves {
    env.storage().instance().get(&DataKey::Reserves).unwrap()
}

fn fee_bps(env: &Env) -> u32 {
    env.storage().instance().get(&DataKey::FeeBps).unwrap()
}

fn admin(env: &Env) -> Address {
    env.storage().instance().get(&DataKey::Admin).unwrap()
}

fn fund(env: &Env) -> Address {
    env.storage().instance().get(&DataKey::Fund).unwrap()
}

fn usdc(env: &Env) -> Address {
    env.storage().instance().get(&DataKey::Usdc).unwrap()
}

fn extend_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
}
