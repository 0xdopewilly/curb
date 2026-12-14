#![no_std]
//! # Mock issuer redemption desk (DEMO)
//!
//! Curb needs something on the other side of a redemption: the fund's
//! transfer agent, which takes shares back only inside its window, strikes
//! them at NAV and pays cash at settlement. Real funds do this off-chain. On
//! testnet this contract plays that part so the whole cycle runs on-chain:
//!
//! * a redemption **calendar** ([`Schedule`]): weekdays 09:00-16:00 US
//!   Eastern, settled T+1, or a compressed clock for demos;
//! * **redemption tickets**: shares are burned on request and the cash is
//!   claimable by the ticket's owner once it settles;
//! * the **allowlist**: the desk administers the fund token (it is the
//!   Stellar Asset Contract admin of an `AUTH_REQUIRED` asset), so only
//!   approved holders can hold shares, as with a real transfer agent;
//! * a **faucet**, testnet only, that approves a holder on the spot and hands
//!   out demo shares so anyone can try an exit.
//!
//! None of this is a real fund. The token is labelled as a demo on-chain and
//! in the app.

mod schedule;
#[cfg(test)]
mod test;

pub use schedule::{RapidWindow, Schedule, WeeklyWindow};

use curb_interfaces::{math, Asset, Desk, PriceFeedClient, Ticket, Window};
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contractmeta, contracttype,
    panic_with_error,
    token::{StellarAssetClient, TokenClient},
    Address, BytesN, ContractExecutable, Env,
};

contractmeta!(
    key = "Description",
    val = "DEMO ONLY: mock transfer-agent redemption desk for a demo fund token. No real fund stands behind it; its faucet approves any wallet."
);
contractmeta!(key = "Source", val = "https://github.com/0xdopewilly/curb");

const DAY_IN_LEDGERS: u32 = 17_280;
const TTL_EXTEND_TO: u32 = 60 * DAY_IN_LEDGERS;
const TTL_THRESHOLD: u32 = TTL_EXTEND_TO - DAY_IN_LEDGERS;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// Redemptions are only taken inside the window.
    WindowClosed = 1,
    /// The NAV feed has no print for the fund.
    NoNav = 2,
    /// The latest print is older than `max_nav_age_secs`.
    StaleNav = 3,
    TicketNotFound = 4,
    AlreadyClaimed = 5,
    NotSettled = 6,
    /// The desk does not hold enough cash to pay this ticket yet.
    ReserveShort = 7,
    NotPositive = 8,
    BadConfig = 9,
    FaucetCooldown = 10,
    FaucetOff = 11,
    MathOverflow = 12,
}

/// Testnet faucet settings. `amount == 0` switches the faucet off.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct FaucetConfig {
    pub amount: i128,
    pub cooldown_secs: u64,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Admin,
    Fund,
    Usdc,
    Feed,
    Schedule,
    MaxNavAge,
    Faucet,
    NextId,
    Ticket(u64),
    LastDrip(Address),
}

#[contractevent(topics = ["desk", "requested"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RedemptionRequested {
    #[topic]
    pub owner: Address,
    pub id: u64,
    pub shares: i128,
    pub nav: i128,
    pub payout: i128,
    pub settles_at: u64,
}

#[contractevent(topics = ["desk", "settled"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RedemptionSettled {
    #[topic]
    pub owner: Address,
    pub id: u64,
    pub payout: i128,
}

#[contractevent(topics = ["desk", "approved"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct HolderApproved {
    #[topic]
    pub holder: Address,
}

#[contractevent(topics = ["desk", "drip"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct FaucetDrip {
    #[topic]
    pub holder: Address,
    pub amount: i128,
}

#[contract]
pub struct IssuerDesk;

#[contractimpl]
impl IssuerDesk {
    /// * `fund` - the fund token (a Stellar Asset Contract whose admin must be
    ///   set to this desk after deployment).
    /// * `usdc` - the cash the fund pays redemptions in.
    /// * `feed` - the fund's SEP-40 NAV feed.
    /// * `max_nav_age_secs` - the desk will not strike on an older print.
    #[allow(clippy::too_many_arguments)]
    pub fn __constructor(
        env: Env,
        admin: Address,
        fund: Address,
        usdc: Address,
        feed: Address,
        schedule: Schedule,
        max_nav_age_secs: u64,
        faucet: FaucetConfig,
    ) {
        if !schedule.is_valid() || max_nav_age_secs == 0 || faucet.amount < 0 {
            panic_with_error!(&env, Error::BadConfig);
        }
        let s = env.storage().instance();
        s.set(&DataKey::Admin, &admin);
        s.set(&DataKey::Fund, &fund);
        s.set(&DataKey::Usdc, &usdc);
        s.set(&DataKey::Feed, &feed);
        s.set(&DataKey::Schedule, &schedule);
        s.set(&DataKey::MaxNavAge, &max_nav_age_secs);
        s.set(&DataKey::Faucet, &faucet);
        s.set(&DataKey::NextId, &1u64);
    }

    // ---------------------------------------------------------------- holders

    /// Approves `holder` to hold fund shares (the transfer agent's KYC step).
    pub fn approve(env: Env, holder: Address) {
        admin(&env).require_auth();
        approve_holder(&env, &holder);
    }

    /// Testnet only: approves the caller and sends them demo shares, at most
    /// once per cooldown. A classic account needs a trustline to the fund
    /// token first.
    pub fn faucet(env: Env, holder: Address) -> i128 {
        holder.require_auth();
        let cfg = Self::faucet_config(env.clone());
        if cfg.amount == 0 {
            panic_with_error!(&env, Error::FaucetOff);
        }
        let now = env.ledger().timestamp();
        let key = DataKey::LastDrip(holder.clone());
        if let Some(last) = env.storage().temporary().get::<_, u64>(&key) {
            if now < last.saturating_add(cfg.cooldown_secs) {
                panic_with_error!(&env, Error::FaucetCooldown);
            }
        }
        approve_holder(&env, &holder);
        StellarAssetClient::new(&env, &fund(&env)).mint(&holder, &cfg.amount);
        env.storage().temporary().set(&key, &now);
        let ledgers = (cfg.cooldown_secs / 5).clamp(1, u64::from(TTL_EXTEND_TO)) as u32;
        env.storage().temporary().extend_ttl(&key, ledgers, ledgers);
        extend_instance(&env);
        FaucetDrip {
            holder,
            amount: cfg.amount,
        }
        .publish(&env);
        cfg.amount
    }

    // ------------------------------------------------------------------ views

    pub fn schedule(env: Env) -> Schedule {
        schedule(&env)
    }

    /// When a request made at `at` would settle.
    pub fn settles_at(env: Env, at: u64) -> u64 {
        schedule(&env).settles_at(at)
    }

    /// Cash on hand to pay settlements.
    pub fn reserve(env: Env) -> i128 {
        TokenClient::new(&env, &usdc(&env)).balance(&env.current_contract_address())
    }

    pub fn faucet_config(env: Env) -> FaucetConfig {
        env.storage().instance().get(&DataKey::Faucet).unwrap()
    }

    pub fn fund(env: Env) -> Address {
        fund(&env)
    }

    pub fn next_id(env: Env) -> u64 {
        env.storage().instance().get(&DataKey::NextId).unwrap()
    }

    // ------------------------------------------------------------------ admin

    pub fn set_schedule(env: Env, schedule: Schedule) {
        admin(&env).require_auth();
        if !schedule.is_valid() {
            panic_with_error!(&env, Error::BadConfig);
        }
        env.storage().instance().set(&DataKey::Schedule, &schedule);
        extend_instance(&env);
    }

    pub fn set_faucet(env: Env, faucet: FaucetConfig) {
        admin(&env).require_auth();
        if faucet.amount < 0 {
            panic_with_error!(&env, Error::BadConfig);
        }
        env.storage().instance().set(&DataKey::Faucet, &faucet);
        extend_instance(&env);
    }

    pub fn set_admin(env: Env, new_admin: Address) {
        admin(&env).require_auth();
        env.storage().instance().set(&DataKey::Admin, &new_admin);
        extend_instance(&env);
    }

    pub fn upgrade(env: Env, wasm_hash: BytesN<32>) {
        admin(&env).require_auth();
        env.deployer()
            .update_current_contract(ContractExecutable::Wasm(wasm_hash));
    }
}

#[contractimpl]
impl Desk for IssuerDesk {
    fn window(env: Env, at: u64) -> Window {
        schedule(&env).window(at)
    }

    fn is_open(env: Env, at: u64) -> bool {
        schedule(&env).is_open(at)
    }

    /// Takes `shares` back at the latest NAV. The shares are burned now; the
    /// cash is owed to `owner` from `settles_at`.
    fn request_redemption(env: Env, owner: Address, shares: i128) -> Ticket {
        owner.require_auth();
        if shares <= 0 {
            panic_with_error!(&env, Error::NotPositive);
        }
        let now = env.ledger().timestamp();
        let sched = schedule(&env);
        if !sched.is_open(now) {
            panic_with_error!(&env, Error::WindowClosed);
        }

        let fund = fund(&env);
        let feed = PriceFeedClient::new(&env, &feed(&env));
        let Some(nav) = feed.lastprice(&Asset::Stellar(fund.clone())) else {
            panic_with_error!(&env, Error::NoNav);
        };
        let max_age: u64 = env.storage().instance().get(&DataKey::MaxNavAge).unwrap();
        if now.saturating_sub(nav.timestamp) > max_age {
            panic_with_error!(&env, Error::StaleNav);
        }
        let payout = math::scale(feed.decimals())
            .and_then(|scale| math::mul_div_floor(shares, nav.price, scale))
            .unwrap_or_else(|| panic_with_error!(&env, Error::MathOverflow));

        // The shares pass through the desk's own balance on their way to
        // being burned, so the desk approves itself the first time.
        let desk = env.current_contract_address();
        approve_holder(&env, &desk);
        let token = TokenClient::new(&env, &fund);
        token.transfer(&owner, &desk, &shares);
        token.burn(&desk, &shares);

        let id: u64 = env.storage().instance().get(&DataKey::NextId).unwrap();
        env.storage().instance().set(&DataKey::NextId, &(id + 1));
        let ticket = Ticket {
            id,
            owner: owner.clone(),
            shares,
            nav: nav.price,
            payout,
            requested_at: now,
            settles_at: sched.settles_at(now),
            claimed: false,
        };
        save_ticket(&env, &ticket);
        extend_instance(&env);

        RedemptionRequested {
            owner,
            id,
            shares,
            nav: nav.price,
            payout,
            settles_at: ticket.settles_at,
        }
        .publish(&env);
        ticket
    }

    fn claim(env: Env, id: u64) -> i128 {
        let Some(mut ticket) = Self::ticket(env.clone(), id) else {
            panic_with_error!(&env, Error::TicketNotFound);
        };
        ticket.owner.require_auth();
        if ticket.claimed {
            panic_with_error!(&env, Error::AlreadyClaimed);
        }
        if env.ledger().timestamp() < ticket.settles_at {
            panic_with_error!(&env, Error::NotSettled);
        }
        let usdc = TokenClient::new(&env, &usdc(&env));
        let desk = env.current_contract_address();
        if usdc.balance(&desk) < ticket.payout {
            panic_with_error!(&env, Error::ReserveShort);
        }
        usdc.transfer(&desk, &ticket.owner, &ticket.payout);
        ticket.claimed = true;
        save_ticket(&env, &ticket);
        extend_instance(&env);

        RedemptionSettled {
            owner: ticket.owner,
            id,
            payout: ticket.payout,
        }
        .publish(&env);
        ticket.payout
    }

    fn ticket(env: Env, id: u64) -> Option<Ticket> {
        env.storage().persistent().get(&DataKey::Ticket(id))
    }
}

fn approve_holder(env: &Env, holder: &Address) {
    let sac = StellarAssetClient::new(env, &fund(env));
    if !sac.authorized(holder) {
        sac.set_authorized(holder, &true);
        HolderApproved {
            holder: holder.clone(),
        }
        .publish(env);
    }
}

fn save_ticket(env: &Env, ticket: &Ticket) {
    let key = DataKey::Ticket(ticket.id);
    env.storage().persistent().set(&key, ticket);
    env.storage()
        .persistent()
        .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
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

fn feed(env: &Env) -> Address {
    env.storage().instance().get(&DataKey::Feed).unwrap()
}

fn schedule(env: &Env) -> Schedule {
    env.storage().instance().get(&DataKey::Schedule).unwrap()
}

fn extend_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
}
