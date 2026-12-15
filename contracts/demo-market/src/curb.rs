//! Clients for the two price sources. The types mirror the Curb pool's and
//! the pair's own; the tests run this market against both real contracts, so
//! any drift between them fails there.

use soroban_sdk::{contractclient, contracttype, Address, Env};

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Verdict {
    Go = 0,
    Paused = 1,
    NoNav = 2,
    Stale = 3,
    Moved = 4,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Guard {
    pub max_nav_age_secs: u64,
    pub max_nav_move_bps: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Preflight {
    pub verdict: Verdict,
    pub nav: i128,
    pub nav_timestamp: u64,
    pub nav_age_secs: u64,
    pub previous_nav: i128,
    pub move_bps: u32,
    pub acknowledged: bool,
    pub guard: Guard,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct FeeCurve {
    pub base_bps: u32,
    pub slope_bps: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PoolConfig {
    pub admin: Address,
    pub usdc: Address,
    pub fund: Address,
    pub feed: Address,
    pub desk: Address,
}

/// The Curb pool calls the market makes.
#[contractclient(name = "CurbPoolClient")]
#[allow(dead_code)]
pub trait CurbPool {
    fn preflight(env: Env) -> Preflight;
    fn fee_curve(env: Env) -> FeeCurve;
    fn config(env: Env) -> PoolConfig;
    fn exit(env: Env, holder: Address, shares: i128, min_out: i128) -> i128;
}

/// The thin pair calls the market makes.
#[contractclient(name = "PairClient")]
#[allow(dead_code)]
pub trait Pair {
    fn spot(env: Env) -> i128;
    fn decimals(env: Env) -> u32;
    fn shares_to_raise(env: Env, usdc_out: i128) -> Option<i128>;
    fn sell(env: Env, trader: Address, shares_in: i128, min_usdc: i128) -> i128;
}
