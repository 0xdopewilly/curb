#![no_std]
//! # Lending market (DEMO)
//!
//! Tokenized funds are becoming collateral, and a lending market has to do
//! two things with that collateral: value it, and sell it when a loan goes
//! bad. On 22 February 2026 YieldBlox, a lending pool on Stellar, valued
//! USTRY (a tokenized Treasury fund) from a market with less than $1 an hour
//! of volume. One trade moved the price from about $1.06 to $106.74, and
//! $10.97M was borrowed against it.
//!
//! This is a minimal lending market written to show the difference the price
//! source makes. It is deployed twice, from the same code with the same
//! parameters. Only [`Pricing`] differs:
//!
//! * [`Pricing::Dex`] values collateral at a trading pair's spot price and
//!   sells it into that pair to repay a bad loan.
//! * [`Pricing::Curb`] values collateral at the fund's NAV, through the Curb
//!   pool's pre-flight (so a stale or jumpy NAV stops borrowing), and sells
//!   it to the Curb pool at NAV minus the exit fee, at any hour.
//!
//! It is not a production lending protocol: one collateral, one borrowed
//! asset, a fixed interest rate, full liquidations, and no lender shares (the
//! USDC it lends is supplied by whoever wants to).

mod curb;
#[cfg(test)]
mod test;

use curb::{CurbPoolClient, PairClient, Verdict};
use curb_interfaces::{
    math::{mul_div_ceil, mul_div_floor, scale},
    PriceFeedClient,
};
use soroban_sdk::{
    auth::{ContractContext, InvokerContractAuthEntry, SubContractInvocation},
    contract, contracterror, contractevent, contractimpl, contractmeta, contracttype,
    panic_with_error,
    token::TokenClient,
    vec, Address, Env, IntoVal, Symbol, Vec,
};

contractmeta!(
    key = "Description",
    val = "DEMO ONLY: a minimal lending market against a demo fund token, priced either by a thin DEX pair or by Curb's NAV, to show why the price source matters."
);
contractmeta!(key = "Source", val = "https://github.com/0xdopewilly/curb");

const BPS: i128 = 10_000;
const PPM: i128 = 1_000_000;
const YEAR_SECS: i128 = 31_536_000;
pub const MAX_COLLATERAL_FACTOR_BPS: u32 = 9_500;
pub const MAX_BONUS_BPS: u32 = 1_000;
pub const MAX_RATE_BPS: u32 = 10_000;

const DAY_IN_LEDGERS: u32 = 17_280;
const TTL_EXTEND_TO: u32 = 60 * DAY_IN_LEDGERS;
const TTL_THRESHOLD: u32 = TTL_EXTEND_TO - DAY_IN_LEDGERS;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    NotPositive = 1,
    /// The loan would be larger than the collateral allows.
    OverLimit = 2,
    /// The loan is within its limit.
    NotLiquidatable = 3,
    /// The price source cannot be used right now (for Curb: the pool's
    /// pre-flight is not Go).
    PriceHalted = 4,
    /// The market does not hold that much USDC.
    ReserveShort = 5,
    BadConfig = 6,
    MathOverflow = 7,
    /// The sale of collateral failed (for Curb: the pool could not pay).
    SaleFailed = 8,
    NotEnoughCollateral = 9,
}

/// Where the market gets its price and where it sells collateral.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Pricing {
    /// A trading pair: spot price, and liquidations sell into the pair.
    Dex(Address),
    /// A Curb pool: NAV behind the pool's guard, and liquidations exit to
    /// the pool.
    Curb(Address),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Params {
    /// A loan may be at most this share of the collateral's value. Past it,
    /// anyone may liquidate.
    pub collateral_factor_bps: u32,
    /// Paid to whoever liquidates, as a share of the debt, out of the sale.
    pub liquidation_bonus_bps: u32,
    /// Simple yearly interest on debt, compounded whenever a loan is touched.
    pub rate_bps: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    pub admin: Address,
    pub usdc: Address,
    pub fund: Address,
    pub pricing: Pricing,
    pub params: Params,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Position {
    /// Fund shares posted (7 decimals).
    pub collateral: i128,
    /// USDC owed as of `updated_at` (7 decimals).
    pub debt: i128,
    pub updated_at: u64,
}

/// The price the market would use now.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Price {
    /// USDC per fund share, with `decimals` decimals.
    pub price: i128,
    pub decimals: u32,
    /// False when the market will not lend or liquidate on this price.
    pub usable: bool,
    /// For Curb, the pool's pre-flight verdict (0 = Go). Always 0 for a pair.
    pub verdict: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Loan {
    pub collateral: i128,
    /// Debt including interest up to now.
    pub debt: i128,
    /// Collateral at the current price.
    pub value: i128,
    /// Largest debt the collateral allows: `value * collateral_factor`.
    pub limit: i128,
    /// `limit / debt` in basis points; below 10,000 the loan can be
    /// liquidated. `u32::MAX` with no debt.
    pub health_bps: u32,
    pub liquidatable: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MarketState {
    /// USDC the market holds and can lend.
    pub reserve: i128,
    /// Debt outstanding, as of each loan's last update.
    pub owed: i128,
    /// Debt that liquidations could not recover.
    pub bad_debt: i128,
    pub price: Price,
}

/// What one liquidation did.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Liquidation {
    pub shares_sold: i128,
    /// USDC the sale raised.
    pub proceeds: i128,
    pub repaid: i128,
    /// Paid to the liquidator.
    pub bonus: i128,
    /// Paid back to the borrower.
    pub refund: i128,
    /// Debt the sale could not cover.
    pub bad_debt: i128,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Config,
    Scale,
    Owed,
    BadDebt,
    Position(Address),
}

#[contractevent(topics = ["market", "deposit"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Deposited {
    #[topic]
    pub borrower: Address,
    pub shares: i128,
}

#[contractevent(topics = ["market", "withdraw"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Withdrawn {
    #[topic]
    pub borrower: Address,
    pub shares: i128,
}

#[contractevent(topics = ["market", "borrow"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Borrowed {
    #[topic]
    pub borrower: Address,
    pub amount: i128,
    /// Price the loan was checked against.
    pub price: i128,
}

#[contractevent(topics = ["market", "repay"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Repaid {
    #[topic]
    pub borrower: Address,
    pub payer: Address,
    pub amount: i128,
}

#[contractevent(topics = ["market", "liquidate"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Liquidated {
    #[topic]
    pub borrower: Address,
    pub liquidator: Address,
    pub shares_sold: i128,
    pub proceeds: i128,
    pub repaid: i128,
    pub bonus: i128,
    pub refund: i128,
    pub bad_debt: i128,
}

#[contractevent(topics = ["market", "supply"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Supplied {
    #[topic]
    pub from: Address,
    pub amount: i128,
}

#[contractevent(topics = ["market", "cover"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Covered {
    #[topic]
    pub from: Address,
    pub amount: i128,
}

#[contractevent(topics = ["market", "reclaim"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Reclaimed {
    pub amount: i128,
}

#[contract]
pub struct LendingMarket;

#[contractimpl]
impl LendingMarket {
    pub fn __constructor(
        env: Env,
        admin: Address,
        usdc: Address,
        fund: Address,
        pricing: Pricing,
        params: Params,
    ) {
        if params.collateral_factor_bps == 0
            || params.collateral_factor_bps > MAX_COLLATERAL_FACTOR_BPS
            || params.liquidation_bonus_bps > MAX_BONUS_BPS
            || params.rate_bps > MAX_RATE_BPS
        {
            panic_with_error!(&env, Error::BadConfig);
        }
        let decimals = match &pricing {
            Pricing::Dex(pair) => PairClient::new(&env, pair).decimals(),
            Pricing::Curb(pool) => {
                let feed = CurbPoolClient::new(&env, pool).config().feed;
                PriceFeedClient::new(&env, &feed).decimals()
            }
        };
        let price_scale =
            scale(decimals).unwrap_or_else(|| panic_with_error!(&env, Error::BadConfig));
        let s = env.storage().instance();
        s.set(
            &DataKey::Config,
            &Config {
                admin,
                usdc,
                fund,
                pricing,
                params,
            },
        );
        s.set(&DataKey::Scale, &(price_scale, decimals));
        s.set(&DataKey::Owed, &0i128);
        s.set(&DataKey::BadDebt, &0i128);
    }

    // ------------------------------------------------------------- lending

    /// Adds `amount` USDC to what the market can lend. Anyone may supply;
    /// there are no lender shares in this demo.
    pub fn supply(env: Env, from: Address, amount: i128) {
        from.require_auth();
        positive(&env, amount);
        let cfg = config(&env);
        TokenClient::new(&env, &cfg.usdc).transfer(&from, env.current_contract_address(), &amount);
        extend_instance(&env);
        Supplied { from, amount }.publish(&env);
    }

    // ------------------------------------------------------------ borrowers

    /// Posts `shares` fund shares as collateral.
    pub fn deposit(env: Env, borrower: Address, shares: i128) {
        borrower.require_auth();
        positive(&env, shares);
        let cfg = config(&env);
        let mut p = accrue(&env, &cfg, &borrower);
        TokenClient::new(&env, &cfg.fund).transfer(
            &borrower,
            env.current_contract_address(),
            &shares,
        );
        p.collateral += shares;
        save(&env, &borrower, &p);
        Deposited { borrower, shares }.publish(&env);
    }

    /// Takes `shares` of collateral back. With debt outstanding, the loan
    /// must stay within its limit at a usable price.
    pub fn withdraw(env: Env, borrower: Address, shares: i128) {
        borrower.require_auth();
        positive(&env, shares);
        let cfg = config(&env);
        let mut p = accrue(&env, &cfg, &borrower);
        if shares > p.collateral {
            panic_with_error!(&env, Error::NotEnoughCollateral);
        }
        p.collateral -= shares;
        if p.debt > 0 {
            let price = usable_price(&env, &cfg);
            if p.debt > limit(&env, &cfg, p.collateral, price.price) {
                panic_with_error!(&env, Error::OverLimit);
            }
        }
        TokenClient::new(&env, &cfg.fund).transfer(
            &env.current_contract_address(),
            &borrower,
            &shares,
        );
        save(&env, &borrower, &p);
        Withdrawn { borrower, shares }.publish(&env);
    }

    /// Borrows `amount` USDC against the borrower's collateral.
    pub fn borrow(env: Env, borrower: Address, amount: i128) {
        borrower.require_auth();
        positive(&env, amount);
        let cfg = config(&env);
        let price = usable_price(&env, &cfg);
        let mut p = accrue(&env, &cfg, &borrower);
        let debt = p
            .debt
            .checked_add(amount)
            .unwrap_or_else(|| panic_with_error!(&env, Error::MathOverflow));
        if debt > limit(&env, &cfg, p.collateral, price.price) {
            panic_with_error!(&env, Error::OverLimit);
        }
        let usdc = TokenClient::new(&env, &cfg.usdc);
        let market = env.current_contract_address();
        if amount > usdc.balance(&market) {
            panic_with_error!(&env, Error::ReserveShort);
        }
        usdc.transfer(&market, &borrower, &amount);
        p.debt = debt;
        add_owed(&env, amount);
        save(&env, &borrower, &p);
        Borrowed {
            borrower,
            amount,
            price: price.price,
        }
        .publish(&env);
    }

    /// Pays down up to `amount` of `borrower`'s debt from `payer`. Returns
    /// what was repaid. Always allowed, whatever the price.
    pub fn repay(env: Env, payer: Address, borrower: Address, amount: i128) -> i128 {
        payer.require_auth();
        positive(&env, amount);
        let cfg = config(&env);
        let mut p = accrue(&env, &cfg, &borrower);
        let repaid = amount.min(p.debt);
        if repaid > 0 {
            TokenClient::new(&env, &cfg.usdc).transfer(
                &payer,
                env.current_contract_address(),
                &repaid,
            );
            p.debt -= repaid;
            add_owed(&env, -repaid);
        }
        save(&env, &borrower, &p);
        Repaid {
            borrower,
            payer,
            amount: repaid,
        }
        .publish(&env);
        repaid
    }

    // ---------------------------------------------------------- liquidators

    /// Anyone may call this on a loan past its limit. The market sells just
    /// enough collateral to repay the debt and pay `liquidator` its bonus,
    /// gives any change back to the borrower, and leaves them the rest of
    /// their shares. If even all the collateral does not cover the debt, the
    /// shortfall is booked as bad debt.
    pub fn liquidate(env: Env, liquidator: Address, borrower: Address) -> Liquidation {
        liquidator.require_auth();
        let cfg = config(&env);
        let price = usable_price(&env, &cfg);
        let mut p = accrue(&env, &cfg, &borrower);
        if p.debt == 0 || p.debt <= limit(&env, &cfg, p.collateral, price.price) {
            panic_with_error!(&env, Error::NotLiquidatable);
        }
        let debt = p.debt;
        let bonus = mul_div_ceil(debt, i128::from(cfg.params.liquidation_bonus_bps), BPS)
            .unwrap_or_else(|| panic_with_error!(&env, Error::MathOverflow));
        let need = debt + bonus;

        let shares = shares_to_sell(&env, &cfg, need, price.price).min(p.collateral);
        let proceeds = sell(&env, &cfg, shares);

        let repaid = proceeds.min(debt);
        let paid_bonus = (proceeds - repaid).min(bonus);
        let refund = proceeds - repaid - paid_bonus;
        let shortfall = debt - repaid;

        let usdc = TokenClient::new(&env, &cfg.usdc);
        let market = env.current_contract_address();
        if paid_bonus > 0 {
            usdc.transfer(&market, &liquidator, &paid_bonus);
        }
        if refund > 0 {
            usdc.transfer(&market, &borrower, &refund);
        }
        if shortfall > 0 {
            let s = env.storage().instance();
            let bad: i128 = s.get(&DataKey::BadDebt).unwrap_or(0);
            s.set(&DataKey::BadDebt, &(bad + shortfall));
        }
        add_owed(&env, -debt);
        p.collateral -= shares;
        p.debt = 0;
        save(&env, &borrower, &p);

        let out = Liquidation {
            shares_sold: shares,
            proceeds,
            repaid,
            bonus: paid_bonus,
            refund,
            bad_debt: shortfall,
        };
        Liquidated {
            borrower,
            liquidator,
            shares_sold: shares,
            proceeds,
            repaid,
            bonus: paid_bonus,
            refund,
            bad_debt: shortfall,
        }
        .publish(&env);
        out
    }

    /// Pays down up to `amount` of the market's bad debt from `from`, which
    /// returns that USDC to the reserve. Returns what was covered.
    pub fn cover(env: Env, from: Address, amount: i128) -> i128 {
        from.require_auth();
        positive(&env, amount);
        let cfg = config(&env);
        let s = env.storage().instance();
        let bad: i128 = s.get(&DataKey::BadDebt).unwrap_or(0);
        let covered = amount.min(bad);
        if covered > 0 {
            TokenClient::new(&env, &cfg.usdc).transfer(
                &from,
                env.current_contract_address(),
                &covered,
            );
            s.set(&DataKey::BadDebt, &(bad - covered));
            Covered {
                from,
                amount: covered,
            }
            .publish(&env);
        }
        extend_instance(&env);
        covered
    }

    // ---------------------------------------------------------------- views

    pub fn price(env: Env) -> Price {
        price(&env, &config(&env))
    }

    pub fn loan(env: Env, borrower: Address) -> Loan {
        let cfg = config(&env);
        let p = accrued(&env, &cfg, &borrower);
        let price = price(&env, &cfg);
        let value = value(&env, p.collateral, price.price);
        let limit = limit(&env, &cfg, p.collateral, price.price);
        let health_bps = if p.debt == 0 {
            u32::MAX
        } else {
            mul_div_floor(limit, BPS, p.debt)
                .map_or(u32::MAX, |h| h.min(i128::from(u32::MAX)) as u32)
        };
        Loan {
            collateral: p.collateral,
            debt: p.debt,
            value,
            limit,
            health_bps,
            liquidatable: price.usable && p.debt > limit,
        }
    }

    pub fn state(env: Env) -> MarketState {
        let cfg = config(&env);
        let s = env.storage().instance();
        MarketState {
            reserve: TokenClient::new(&env, &cfg.usdc).balance(&env.current_contract_address()),
            owed: s.get(&DataKey::Owed).unwrap_or(0),
            bad_debt: s.get(&DataKey::BadDebt).unwrap_or(0),
            price: price(&env, &cfg),
        }
    }

    pub fn config(env: Env) -> Config {
        config(&env)
    }

    // ---------------------------------------------------------------- admin

    /// Takes `amount` USDC out of the reserve to the admin.
    pub fn reclaim(env: Env, amount: i128) {
        let cfg = config(&env);
        cfg.admin.require_auth();
        positive(&env, amount);
        TokenClient::new(&env, &cfg.usdc).transfer(
            &env.current_contract_address(),
            &cfg.admin,
            &amount,
        );
        extend_instance(&env);
        Reclaimed { amount }.publish(&env);
    }
}

// ------------------------------------------------------------------ pricing

fn price(env: &Env, cfg: &Config) -> Price {
    let (_, decimals): (i128, u32) = env.storage().instance().get(&DataKey::Scale).unwrap();
    match &cfg.pricing {
        Pricing::Dex(pair) => {
            let spot = PairClient::new(env, pair).spot();
            Price {
                price: spot,
                decimals,
                usable: spot > 0,
                verdict: 0,
            }
        }
        Pricing::Curb(pool) => {
            let pf = CurbPoolClient::new(env, pool).preflight();
            Price {
                price: pf.nav,
                decimals,
                usable: pf.verdict == Verdict::Go && pf.nav > 0,
                verdict: pf.verdict as u32,
            }
        }
    }
}

fn usable_price(env: &Env, cfg: &Config) -> Price {
    let p = price(env, cfg);
    if !p.usable {
        panic_with_error!(env, Error::PriceHalted);
    }
    p
}

fn price_scale(env: &Env) -> i128 {
    let (s, _): (i128, u32) = env.storage().instance().get(&DataKey::Scale).unwrap();
    s
}

/// Collateral value at `price`, rounded down.
fn value(env: &Env, shares: i128, price: i128) -> i128 {
    mul_div_floor(shares, price, price_scale(env))
        .unwrap_or_else(|| panic_with_error!(env, Error::MathOverflow))
}

/// Largest debt `shares` support at `price`, rounded down.
fn limit(env: &Env, cfg: &Config, shares: i128, price: i128) -> i128 {
    mul_div_floor(
        value(env, shares, price),
        i128::from(cfg.params.collateral_factor_bps),
        BPS,
    )
    .unwrap_or_else(|| panic_with_error!(env, Error::MathOverflow))
}

/// Shares to sell so the sale raises at least `need` USDC.
fn shares_to_sell(env: &Env, cfg: &Config, need: i128, price: i128) -> i128 {
    match &cfg.pricing {
        // The pair says how many shares raise `need`, or that it cannot.
        Pricing::Dex(pair) => PairClient::new(env, pair)
            .shares_to_raise(&need)
            .unwrap_or(i128::MAX),
        // Price the sale at NAV less the highest fee the pool can charge;
        // whatever the actual fee leaves over goes back to the borrower.
        Pricing::Curb(pool) => {
            let fee = CurbPoolClient::new(env, pool).fee_curve();
            let max_fee_ppm = (i128::from(fee.base_bps) + i128::from(fee.slope_bps)) * 100;
            mul_div_ceil(need, PPM, PPM - max_fee_ppm.min(PPM - 1))
                .and_then(|gross| mul_div_ceil(gross, price_scale(env), price))
                .unwrap_or_else(|| panic_with_error!(env, Error::MathOverflow))
        }
    }
}

/// Sells `shares` of collateral at the market's venue and returns the USDC
/// raised.
fn sell(env: &Env, cfg: &Config, shares: i128) -> i128 {
    if shares <= 0 {
        panic_with_error!(env, Error::SaleFailed);
    }
    let market = env.current_contract_address();
    let venue = match &cfg.pricing {
        Pricing::Dex(pair) => pair.clone(),
        Pricing::Curb(pool) => pool.clone(),
    };
    // The venue pulls the shares from the market; authorize exactly that.
    env.authorize_as_current_contract(vec![
        env,
        InvokerContractAuthEntry::Contract(SubContractInvocation {
            context: ContractContext {
                contract: cfg.fund.clone(),
                fn_name: Symbol::new(env, "transfer"),
                args: (market.clone(), venue.clone(), shares).into_val(env),
            },
            sub_invocations: Vec::new(env),
        }),
    ]);
    let sold = match &cfg.pricing {
        Pricing::Dex(pair) => PairClient::new(env, pair).try_sell(&market, &shares, &0),
        Pricing::Curb(pool) => CurbPoolClient::new(env, pool).try_exit(&market, &shares, &0),
    };
    match sold {
        Ok(Ok(out)) => out,
        _ => panic_with_error!(env, Error::SaleFailed),
    }
}

// ---------------------------------------------------------------- positions

fn accrued(env: &Env, cfg: &Config, borrower: &Address) -> Position {
    let now = env.ledger().timestamp();
    let mut p: Position = env
        .storage()
        .persistent()
        .get(&DataKey::Position(borrower.clone()))
        .unwrap_or(Position {
            collateral: 0,
            debt: 0,
            updated_at: now,
        });
    let elapsed = i128::from(now.saturating_sub(p.updated_at));
    if p.debt > 0 && elapsed > 0 {
        let interest = p
            .debt
            .checked_mul(i128::from(cfg.params.rate_bps))
            .and_then(|x| mul_div_ceil(x, elapsed, BPS * YEAR_SECS))
            .unwrap_or_else(|| panic_with_error!(env, Error::MathOverflow));
        p.debt += interest;
    }
    p.updated_at = now;
    p
}

/// Brings `borrower`'s debt up to date and counts the interest as owed.
fn accrue(env: &Env, cfg: &Config, borrower: &Address) -> Position {
    let key = DataKey::Position(borrower.clone());
    let before: i128 = env
        .storage()
        .persistent()
        .get::<_, Position>(&key)
        .map_or(0, |p| p.debt);
    let p = accrued(env, cfg, borrower);
    add_owed(env, p.debt - before);
    p
}

fn save(env: &Env, borrower: &Address, p: &Position) {
    let key = DataKey::Position(borrower.clone());
    let s = env.storage().persistent();
    if p.collateral == 0 && p.debt == 0 {
        s.remove(&key);
    } else {
        s.set(&key, p);
        s.extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
    }
    extend_instance(env);
}

fn add_owed(env: &Env, delta: i128) {
    if delta != 0 {
        let s = env.storage().instance();
        let owed: i128 = s.get(&DataKey::Owed).unwrap_or(0);
        s.set(&DataKey::Owed, &(owed + delta));
    }
}

fn positive(env: &Env, amount: i128) {
    if amount <= 0 {
        panic_with_error!(env, Error::NotPositive);
    }
}

fn config(env: &Env) -> Config {
    env.storage().instance().get(&DataKey::Config).unwrap()
}

fn extend_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
}
