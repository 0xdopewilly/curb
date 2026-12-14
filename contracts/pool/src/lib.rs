#![no_std]
//! # Curb pool
//!
//! A tokenized money-market fund redeems once a day, inside a short weekday
//! window, and settles the next business day. For the other ~133 hours of
//! the week a holder who needs cash has two bad options: wait, or sell into
//! a thin DEX book at whatever the last bid says.
//!
//! The pool is the third option. Lenders deposit USDC and receive pool
//! shares (a SEP-41 token). At any hour a fund holder can **exit**: the pool
//! buys their fund shares at the published NAV minus a fee and pays USDC on
//! the spot. A permissionless **crank** hands the shares the pool has bought
//! to the fund's redemption desk when its window opens, and collects the
//! cash when it settles. Lenders earn the fees.
//!
//! Three rules keep lenders whole:
//!
//! 1. **NAV, never the market.** Exits are priced from the fund's SEP-40
//!    NAV feed. The DEX price is never read, so one thin trade cannot move
//!    what the pool pays.
//! 2. **Pre-flight.** Exits stop when the NAV is older than the guard allows
//!    or moved more than it allows since the print before, until the admin
//!    acknowledges the move. Lenders cannot deposit or withdraw against a
//!    NAV the pool would not trade on.
//! 3. **A fee that rises with use.** `fee_bps = base + slope * u^2`, where
//!    `u` is the share of the pool tied up in fund shares and pending
//!    redemptions after the exit.

mod pricing;
#[cfg(test)]
mod test;

pub use pricing::FeeCurve;

use curb_interfaces::{math, Asset, DeskClient, PriceData, PriceFeedClient, Ticket};
use soroban_sdk::{
    auth::{ContractContext, InvokerContractAuthEntry, SubContractInvocation},
    contract, contracterror, contractevent, contractimpl, contractmeta, contracttype,
    panic_with_error,
    token::TokenClient,
    vec, Address, BytesN, ContractExecutable, Env, IntoVal, MuxedAddress, String, Symbol, Vec,
};

contractmeta!(
    key = "Description",
    val = "Curb exit pool: sell tokenized fund shares at NAV for USDC at any hour; shares are queued for the issuer's next redemption window."
);
contractmeta!(key = "Source", val = "https://github.com/0xdopewilly/curb");
use stellar_tokens::fungible::{
    burnable::{emit_burn, FungibleBurnable},
    total_supply::{decrease_total_supply, FungibleTotalSupply, TotalSupply},
    Base, Compose, FungibleToken,
};

const DAY_IN_LEDGERS: u32 = 17_280;
const TTL_EXTEND_TO: u32 = 60 * DAY_IN_LEDGERS;
const TTL_THRESHOLD: u32 = TTL_EXTEND_TO - DAY_IN_LEDGERS;
/// Redemption tickets the pool tracks at once. One is opened per window, so
/// this is weeks of headroom.
pub const MAX_OPEN_TICKETS: u32 = 16;
/// Upper bounds the admin cannot configure past.
pub const MAX_BASE_BPS: u32 = 100;
pub const MAX_SLOPE_BPS: u32 = 1_000;
pub const MAX_NAV_AGE_SECS: u64 = 7 * 86_400;
pub const MAX_NAV_MOVE_BPS: u32 = 2_000;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    NotPositive = 1,
    /// The NAV feed has no print for the fund.
    NoNav = 2,
    /// The latest NAV is older than `max_nav_age_secs`.
    NavStale = 3,
    /// The latest NAV moved more than `max_nav_move_bps` and has not been
    /// acknowledged.
    NavMoved = 4,
    /// The admin has paused exits and deposits.
    Paused = 5,
    /// The amount out is below the caller's minimum.
    Slippage = 6,
    /// The pool does not hold enough free USDC.
    InsufficientLiquidity = 7,
    /// The deposit is too small to mint a pool share.
    ZeroShares = 8,
    BadConfig = 9,
    MathOverflow = 10,
}

/// The pre-flight verdict, in the order it is checked.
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

/// Limits on the NAV the pool will trade on.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Guard {
    pub max_nav_age_secs: u64,
    pub max_nav_move_bps: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    pub admin: Address,
    pub usdc: Address,
    pub fund: Address,
    pub feed: Address,
    pub desk: Address,
}

/// Everything the go / no-go panel shows.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Preflight {
    pub verdict: Verdict,
    /// Latest NAV (0 if there is none).
    pub nav: i128,
    pub nav_timestamp: u64,
    pub nav_age_secs: u64,
    /// The print before it (0 if there is none).
    pub previous_nav: i128,
    pub move_bps: u32,
    /// Whether the admin acknowledged the latest print.
    pub acknowledged: bool,
    pub guard: Guard,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Quote {
    pub verdict: Verdict,
    pub shares: i128,
    pub nav: i128,
    pub gross: i128,
    pub fee_ppm: u32,
    pub fee: i128,
    pub out: i128,
    pub utilization_after_bps: u32,
    /// Whether the pool holds enough free USDC to pay `out` now.
    pub liquid: bool,
}

/// The pool's balance sheet. Values are in USDC (7 decimals).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PoolState {
    pub free_usdc: i128,
    /// Fund shares bought and not yet handed to the desk.
    pub held_shares: i128,
    pub held_value: i128,
    /// Cash the desk owes on open redemption tickets.
    pub in_flight: i128,
    pub total_assets: i128,
    /// Pool shares outstanding.
    pub supply: i128,
    pub utilization_bps: u32,
    /// Fee for a vanishingly small exit right now.
    pub fee_ppm_now: u32,
    pub open_tickets: u32,
    pub paused: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CrankReport {
    /// Tickets settled and collected in this call.
    pub settled: u32,
    pub collected: i128,
    /// Ticket opened in this call (0 if none).
    pub submitted_ticket: u64,
    pub submitted_shares: i128,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Config,
    Fee,
    Guard,
    NavScale,
    InFlight,
    Tickets,
    Acked,
    Paused,
}

#[contractevent(topics = ["curb", "exit"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Exited {
    #[topic]
    pub holder: Address,
    pub shares: i128,
    pub nav: i128,
    pub fee_ppm: u32,
    pub out: i128,
}

#[contractevent(topics = ["curb", "deposit"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Deposited {
    #[topic]
    pub lender: Address,
    pub assets: i128,
    pub shares: i128,
}

#[contractevent(topics = ["curb", "withdraw"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Withdrawn {
    #[topic]
    pub lender: Address,
    pub assets: i128,
    pub shares: i128,
}

#[contractevent(topics = ["curb", "submitted"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Submitted {
    #[topic]
    pub ticket: u64,
    pub shares: i128,
    pub payout: i128,
    pub settles_at: u64,
}

#[contractevent(topics = ["curb", "collected"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Collected {
    #[topic]
    pub ticket: u64,
    pub payout: i128,
}

#[contractevent(topics = ["curb", "nav_acked"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct NavAcknowledged {
    pub nav: i128,
    pub timestamp: u64,
}

#[contractevent(topics = ["curb", "paused"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PausedSet {
    pub paused: bool,
}

#[contract]
pub struct CurbPool;

#[contractimpl]
impl CurbPool {
    /// * `usdc` - the cash token lenders deposit and exits are paid in.
    /// * `fund` - the fund share token the pool buys.
    /// * `feed` - the fund's SEP-40 NAV feed, quoted in `usdc`.
    /// * `desk` - the fund's redemption desk.
    #[allow(clippy::too_many_arguments)]
    pub fn __constructor(
        env: Env,
        admin: Address,
        usdc: Address,
        fund: Address,
        feed: Address,
        desk: Address,
        fee: FeeCurve,
        guard: Guard,
    ) {
        check_fee(&env, &fee);
        check_guard(&env, &guard);
        let scale = math::scale(PriceFeedClient::new(&env, &feed).decimals())
            .unwrap_or_else(|| panic_with_error!(&env, Error::BadConfig));

        let s = env.storage().instance();
        s.set(
            &DataKey::Config,
            &Config {
                admin,
                usdc,
                fund,
                feed,
                desk,
            },
        );
        s.set(&DataKey::Fee, &fee);
        s.set(&DataKey::Guard, &guard);
        s.set(&DataKey::NavScale, &scale);
        s.set(&DataKey::InFlight, &0i128);
        s.set(&DataKey::Tickets, &Vec::<u64>::new(&env));
        s.set(&DataKey::Paused, &false);
        Base::set_metadata(
            &env,
            7,
            String::from_str(&env, "Curb exit pool share"),
            String::from_str(&env, "CURB"),
        );
    }

    // ------------------------------------------------------------- holders

    /// Sells `shares` of the fund to the pool at NAV minus the exit fee and
    /// pays the USDC to `holder` at once. Fails if the pre-flight is not
    /// `Go`, if the pool cannot pay, or if the payout is below `min_out`.
    pub fn exit(env: Env, holder: Address, shares: i128, min_out: i128) -> i128 {
        holder.require_auth();
        if shares <= 0 {
            panic_with_error!(&env, Error::NotPositive);
        }
        let book = Book::load(&env);
        book.require(&env, true, true);
        let nav = book.nav_price();
        let m = book.price_exit(&env, shares);
        if m.out <= 0 {
            panic_with_error!(&env, Error::NotPositive);
        }
        if m.out < min_out {
            panic_with_error!(&env, Error::Slippage);
        }
        if m.out > book.free {
            panic_with_error!(&env, Error::InsufficientLiquidity);
        }

        let pool = env.current_contract_address();
        TokenClient::new(&env, &book.cfg.fund).transfer(&holder, &pool, &shares);
        TokenClient::new(&env, &book.cfg.usdc).transfer(&pool, &holder, &m.out);
        extend_instance(&env);

        Exited {
            holder,
            shares,
            nav,
            fee_ppm: m.fee_ppm as u32,
            out: m.out,
        }
        .publish(&env);
        m.out
    }

    // ------------------------------------------------------------- lenders

    /// Deposits `assets` USDC and mints pool shares to `lender`.
    pub fn deposit(env: Env, lender: Address, assets: i128, min_shares: i128) -> i128 {
        lender.require_auth();
        if assets <= 0 {
            panic_with_error!(&env, Error::NotPositive);
        }
        let book = Book::load(&env);
        book.require(&env, true, book.held > 0);
        let shares = pricing::shares_for_deposit(assets, book.supply, book.total_assets())
            .unwrap_or_else(|| panic_with_error!(&env, Error::MathOverflow));
        if shares == 0 {
            panic_with_error!(&env, Error::ZeroShares);
        }
        if shares < min_shares {
            panic_with_error!(&env, Error::Slippage);
        }

        TokenClient::new(&env, &book.cfg.usdc).transfer(
            &lender,
            env.current_contract_address(),
            &assets,
        );
        <Self as FungibleToken>::ContractType::mint(&env, &lender, shares);
        extend_instance(&env);

        Deposited {
            lender,
            assets,
            shares,
        }
        .publish(&env);
        shares
    }

    /// Burns `shares` pool shares and pays their value in USDC. Only free
    /// USDC can leave: cash tied up in fund shares comes back as the desk
    /// settles. Allowed while paused, so lenders are never locked in.
    pub fn withdraw(env: Env, lender: Address, shares: i128, min_assets: i128) -> i128 {
        lender.require_auth();
        if shares <= 0 {
            panic_with_error!(&env, Error::NotPositive);
        }
        let book = Book::load(&env);
        book.require(&env, false, book.held > 0);
        let assets = pricing::assets_for_shares(shares, book.supply, book.total_assets())
            .unwrap_or_else(|| panic_with_error!(&env, Error::MathOverflow));
        if assets < min_assets {
            panic_with_error!(&env, Error::Slippage);
        }
        if assets > book.free {
            panic_with_error!(&env, Error::InsufficientLiquidity);
        }

        // Burn without a second `require_auth` (the lender authorized this
        // call), keeping the supply counter in step.
        Base::update(&env, Some(&lender), None, shares);
        decrease_total_supply(&env, shares);
        emit_burn(&env, &lender, shares);
        TokenClient::new(&env, &book.cfg.usdc).transfer(
            &env.current_contract_address(),
            &lender,
            &assets,
        );
        extend_instance(&env);

        Withdrawn {
            lender,
            assets,
            shares,
        }
        .publish(&env);
        assets
    }

    // --------------------------------------------------------------- crank

    /// Anyone may call this. Collects every redemption that has settled,
    /// then, if the desk's window is open, hands it all the fund shares the
    /// pool holds.
    pub fn crank(env: Env) -> CrankReport {
        let cfg = config(&env);
        let desk = DeskClient::new(&env, &cfg.desk);
        let now = env.ledger().timestamp();
        let mut report = CrankReport {
            settled: 0,
            collected: 0,
            submitted_ticket: 0,
            submitted_shares: 0,
        };

        // 1. Collect. A ticket the desk cannot pay yet stays open.
        let mut open = Vec::new(&env);
        for id in tickets(&env).iter() {
            let ready = desk
                .ticket(&id)
                .is_some_and(|t| !t.claimed && now >= t.settles_at);
            match ready.then(|| desk.try_claim(&id)) {
                Some(Ok(Ok(payout))) => {
                    report.settled += 1;
                    report.collected += payout;
                    Collected { ticket: id, payout }.publish(&env);
                }
                _ => open.push_back(id),
            }
        }
        let mut in_flight = in_flight(&env) - report.collected;

        // 2. Submit.
        let pool = env.current_contract_address();
        let held = TokenClient::new(&env, &cfg.fund).balance(&pool);
        if held > 0 && open.len() < MAX_OPEN_TICKETS && desk.is_open(&now) {
            // The desk pulls the shares from the pool; pre-authorize exactly
            // that transfer.
            env.authorize_as_current_contract(vec![
                &env,
                InvokerContractAuthEntry::Contract(SubContractInvocation {
                    context: ContractContext {
                        contract: cfg.fund.clone(),
                        fn_name: Symbol::new(&env, "transfer"),
                        args: (pool.clone(), cfg.desk.clone(), held).into_val(&env),
                    },
                    sub_invocations: Vec::new(&env),
                }),
            ]);
            if let Ok(Ok(ticket)) = desk.try_request_redemption(&pool, &held) {
                in_flight += ticket.payout;
                open.push_back(ticket.id);
                report.submitted_ticket = ticket.id;
                report.submitted_shares = ticket.shares;
                Submitted {
                    ticket: ticket.id,
                    shares: ticket.shares,
                    payout: ticket.payout,
                    settles_at: ticket.settles_at,
                }
                .publish(&env);
            }
        }

        let s = env.storage().instance();
        s.set(&DataKey::Tickets, &open);
        s.set(&DataKey::InFlight, &in_flight);
        extend_instance(&env);
        report
    }

    // --------------------------------------------------------------- views

    pub fn preflight(env: Env) -> Preflight {
        let book = Book::load(&env);
        Preflight {
            verdict: book.verdict(),
            nav: book.nav_price(),
            nav_timestamp: book.nav.as_ref().map_or(0, |n| n.timestamp),
            nav_age_secs: book.nav_age,
            previous_nav: book.previous_nav,
            move_bps: book.move_bps,
            acknowledged: book.acknowledged,
            guard: book.guard,
        }
    }

    /// Prices an exit of `shares` without making it.
    pub fn quote(env: Env, shares: i128) -> Quote {
        if shares <= 0 {
            panic_with_error!(&env, Error::NotPositive);
        }
        let book = Book::load(&env);
        if book.nav.is_none() {
            panic_with_error!(&env, Error::NoNav);
        }
        let m = book.price_exit(&env, shares);
        Quote {
            verdict: book.verdict(),
            shares,
            nav: book.nav_price(),
            gross: m.gross,
            fee_ppm: m.fee_ppm as u32,
            fee: m.fee,
            out: m.out,
            utilization_after_bps: m.utilization_after_bps as u32,
            liquid: m.out <= book.free,
        }
    }

    pub fn state(env: Env) -> PoolState {
        let book = Book::load(&env);
        let total = book.total_assets();
        let utilization = pricing::utilization_bps(book.illiquid(), 0, total).unwrap_or(0);
        PoolState {
            free_usdc: book.free,
            held_shares: book.held,
            held_value: book.held_value,
            in_flight: book.in_flight,
            total_assets: total,
            supply: book.supply,
            utilization_bps: utilization as u32,
            fee_ppm_now: pricing::fee_ppm(&book.fee, utilization) as u32,
            open_tickets: tickets(&env).len(),
            paused: book.paused,
        }
    }

    /// The pool's open redemption tickets, as the desk records them.
    pub fn tickets(env: Env) -> Vec<Ticket> {
        let desk = DeskClient::new(&env, &config(&env).desk);
        let mut out = Vec::new(&env);
        for id in tickets(&env).iter() {
            if let Some(t) = desk.ticket(&id) {
                out.push_back(t);
            }
        }
        out
    }

    pub fn config(env: Env) -> Config {
        config(&env)
    }

    pub fn fee_curve(env: Env) -> FeeCurve {
        env.storage().instance().get(&DataKey::Fee).unwrap()
    }

    pub fn guard(env: Env) -> Guard {
        env.storage().instance().get(&DataKey::Guard).unwrap()
    }

    // --------------------------------------------------------------- admin

    /// Lets exits resume after a NAV move larger than the guard allows, once
    /// a human has checked it. Applies to the print dated `timestamp` only.
    pub fn acknowledge_nav(env: Env, timestamp: u64) {
        let cfg = config(&env);
        cfg.admin.require_auth();
        let nav = PriceFeedClient::new(&env, &cfg.feed)
            .lastprice(&Asset::Stellar(cfg.fund))
            .filter(|n| n.timestamp == timestamp)
            .unwrap_or_else(|| panic_with_error!(&env, Error::BadConfig));
        env.storage().instance().set(&DataKey::Acked, &timestamp);
        extend_instance(&env);
        NavAcknowledged {
            nav: nav.price,
            timestamp,
        }
        .publish(&env);
    }

    pub fn set_paused(env: Env, paused: bool) {
        config(&env).admin.require_auth();
        env.storage().instance().set(&DataKey::Paused, &paused);
        extend_instance(&env);
        PausedSet { paused }.publish(&env);
    }

    pub fn set_fee_curve(env: Env, fee: FeeCurve) {
        config(&env).admin.require_auth();
        check_fee(&env, &fee);
        env.storage().instance().set(&DataKey::Fee, &fee);
        extend_instance(&env);
    }

    pub fn set_guard(env: Env, guard: Guard) {
        config(&env).admin.require_auth();
        check_guard(&env, &guard);
        env.storage().instance().set(&DataKey::Guard, &guard);
        extend_instance(&env);
    }

    pub fn set_admin(env: Env, admin: Address) {
        let mut cfg = config(&env);
        cfg.admin.require_auth();
        cfg.admin = admin;
        env.storage().instance().set(&DataKey::Config, &cfg);
        extend_instance(&env);
    }

    pub fn upgrade(env: Env, wasm_hash: BytesN<32>) {
        config(&env).admin.require_auth();
        env.deployer()
            .update_current_contract(ContractExecutable::Wasm(wasm_hash));
    }
}

// The pool share is a SEP-41 token (OpenZeppelin's implementation) with a
// tracked supply.
#[contractimpl(contracttrait)]
impl FungibleToken for CurbPool {
    type ContractType = Compose<(TotalSupply,)>;
}

#[contractimpl(contracttrait)]
impl FungibleTotalSupply for CurbPool {}

#[contractimpl(contracttrait)]
impl FungibleBurnable for CurbPool {}

/// One consistent read of everything a pool decision depends on.
struct Book {
    cfg: Config,
    fee: FeeCurve,
    guard: Guard,
    scale: i128,
    paused: bool,
    nav: Option<PriceData>,
    previous_nav: i128,
    nav_age: u64,
    move_bps: u32,
    acknowledged: bool,
    free: i128,
    held: i128,
    held_value: i128,
    in_flight: i128,
    supply: i128,
}

impl Book {
    fn load(env: &Env) -> Book {
        let s = env.storage().instance();
        let cfg: Config = s.get(&DataKey::Config).unwrap();
        let guard: Guard = s.get(&DataKey::Guard).unwrap();
        let scale: i128 = s.get(&DataKey::NavScale).unwrap();
        let paused: bool = s.get(&DataKey::Paused).unwrap_or(false);
        let acked: Option<u64> = s.get(&DataKey::Acked);

        let recent = PriceFeedClient::new(env, &cfg.feed)
            .prices(&Asset::Stellar(cfg.fund.clone()), &2)
            .unwrap_or_else(|| Vec::new(env));
        let nav = recent.get(0);
        let previous_nav = recent.get(1).map_or(0, |p| p.price);

        let now = env.ledger().timestamp();
        let nav_age = nav.as_ref().map_or(0, |n| now.saturating_sub(n.timestamp));
        let move_bps = match &nav {
            Some(n) if previous_nav > 0 => pricing::move_bps(previous_nav, n.price)
                .map_or(u32::MAX, |m| m.min(i128::from(u32::MAX)) as u32),
            _ => 0,
        };
        let acknowledged = matches!((&nav, acked), (Some(n), Some(a)) if n.timestamp == a);

        let pool = env.current_contract_address();
        let free = TokenClient::new(env, &cfg.usdc).balance(&pool);
        let held = TokenClient::new(env, &cfg.fund).balance(&pool);
        let held_value = match &nav {
            Some(n) => pricing::value_at_nav(held, n.price, scale)
                .unwrap_or_else(|| panic_with_error!(env, Error::MathOverflow)),
            None => 0,
        };

        Book {
            fee: s.get(&DataKey::Fee).unwrap(),
            in_flight: s.get(&DataKey::InFlight).unwrap_or(0),
            supply: TotalSupply::total_supply(env),
            cfg,
            guard,
            scale,
            paused,
            nav,
            previous_nav,
            nav_age,
            move_bps,
            acknowledged,
            free,
            held,
            held_value,
        }
    }

    fn nav_price(&self) -> i128 {
        self.nav.as_ref().map_or(0, |n| n.price)
    }

    fn illiquid(&self) -> i128 {
        self.held_value + self.in_flight
    }

    fn total_assets(&self) -> i128 {
        self.free + self.illiquid()
    }

    /// Panics unless the pool may act. Exits always need a NAV they can
    /// trust; deposits and withdrawals only while the pool holds fund shares,
    /// because only then does the NAV move the pool share price. Withdrawals
    /// ignore the pause, so lenders are never locked in.
    fn require(&self, env: &Env, check_pause: bool, needs_nav: bool) {
        if check_pause && self.paused {
            panic_with_error!(env, Error::Paused);
        }
        if !needs_nav {
            return;
        }
        let error = match self.nav_verdict() {
            Verdict::Go | Verdict::Paused => return,
            Verdict::NoNav => Error::NoNav,
            Verdict::Stale => Error::NavStale,
            Verdict::Moved => Error::NavMoved,
        };
        panic_with_error!(env, error);
    }

    /// Exits' verdict: the pause first, then the NAV.
    fn verdict(&self) -> Verdict {
        if self.paused {
            Verdict::Paused
        } else {
            self.nav_verdict()
        }
    }

    fn nav_verdict(&self) -> Verdict {
        if self.nav.is_none() {
            Verdict::NoNav
        } else if self.nav_age > self.guard.max_nav_age_secs {
            Verdict::Stale
        } else if self.move_bps > self.guard.max_nav_move_bps && !self.acknowledged {
            Verdict::Moved
        } else {
            Verdict::Go
        }
    }

    fn price_exit(&self, env: &Env, shares: i128) -> pricing::ExitMath {
        pricing::exit_math(
            shares,
            self.nav_price(),
            self.scale,
            self.illiquid(),
            self.total_assets(),
            &self.fee,
        )
        .unwrap_or_else(|| panic_with_error!(env, Error::MathOverflow))
    }
}

fn config(env: &Env) -> Config {
    env.storage().instance().get(&DataKey::Config).unwrap()
}

fn tickets(env: &Env) -> Vec<u64> {
    env.storage()
        .instance()
        .get(&DataKey::Tickets)
        .unwrap_or_else(|| Vec::new(env))
}

fn in_flight(env: &Env) -> i128 {
    env.storage()
        .instance()
        .get(&DataKey::InFlight)
        .unwrap_or(0)
}

fn check_fee(env: &Env, fee: &FeeCurve) {
    if fee.base_bps > MAX_BASE_BPS || fee.slope_bps > MAX_SLOPE_BPS {
        panic_with_error!(env, Error::BadConfig);
    }
}

fn check_guard(env: &Env, guard: &Guard) {
    if guard.max_nav_age_secs == 0
        || guard.max_nav_age_secs > MAX_NAV_AGE_SECS
        || guard.max_nav_move_bps == 0
        || guard.max_nav_move_bps > MAX_NAV_MOVE_BPS
    {
        panic_with_error!(env, Error::BadConfig);
    }
}

fn extend_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
}
