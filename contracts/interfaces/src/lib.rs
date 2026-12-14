#![no_std]
//! Types, client interfaces and fixed-point helpers shared by the Curb
//! contracts.
//!
//! * [`PriceFeed`] is the SEP-40 oracle interface. The NAV feed implements it,
//!   so anything that reads SEP-40 (Blend's pools, for one) can read a fund's
//!   NAV without an adaptor.
//! * [`Desk`] is the interface of a fund's redemption desk: the transfer agent
//!   that takes shares back inside a window and pays cash at settlement.

pub mod math;

use soroban_sdk::{contractclient, contracttype, Address, Env, Symbol, Vec};

/// SEP-40 asset identifier.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

/// SEP-40 price record. `price` is scaled by the feed's `decimals()`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

/// The SEP-40 price feed interface.
#[contractclient(name = "PriceFeedClient")]
pub trait PriceFeed {
    fn base(env: Env) -> Asset;
    fn assets(env: Env) -> Vec<Asset>;
    fn decimals(env: Env) -> u32;
    fn resolution(env: Env) -> u32;
    fn price(env: Env, asset: Asset, timestamp: u64) -> Option<PriceData>;
    fn prices(env: Env, asset: Asset, records: u32) -> Option<Vec<PriceData>>;
    fn lastprice(env: Env, asset: Asset) -> Option<PriceData>;
}

/// A redemption request held by a fund's desk.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Ticket {
    pub id: u64,
    pub owner: Address,
    /// Fund shares handed in (7 decimals).
    pub shares: i128,
    /// NAV the request was struck at, in the feed's decimals.
    pub nav: i128,
    /// Cash owed at settlement (7 decimals).
    pub payout: i128,
    pub requested_at: u64,
    pub settles_at: u64,
    pub claimed: bool,
}

/// A redemption window, `[opens_at, closes_at)` in ledger seconds.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Window {
    pub opens_at: u64,
    pub closes_at: u64,
}

/// A fund's redemption desk.
#[contractclient(name = "DeskClient")]
pub trait Desk {
    /// The window open at `at`, or the next one to open after it.
    fn window(env: Env, at: u64) -> Window;
    /// Whether a redemption requested at `at` would be accepted.
    fn is_open(env: Env, at: u64) -> bool;
    /// Hands `shares` back to the fund. Needs `owner`'s authorization; the
    /// shares move to the desk at once and the cash follows at settlement.
    fn request_redemption(env: Env, owner: Address, shares: i128) -> Ticket;
    /// Pays a settled ticket to its owner. Needs the owner's authorization.
    fn claim(env: Env, id: u64) -> i128;
    fn ticket(env: Env, id: u64) -> Option<Ticket>;
}
