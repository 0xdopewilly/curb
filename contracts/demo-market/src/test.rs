extern crate std;

use super::*;
use curb_demo_pair::{ThinPair, ThinPairClient};
use curb_interfaces::Asset;
use curb_issuer_desk::{FaucetConfig, IssuerDesk, IssuerDeskClient, Schedule, WeeklyWindow};
use curb_nav_feed::{NavFeed, NavFeedClient};
use curb_pool::{CurbPool, CurbPoolClient as PoolClient, FeeCurve as PoolFee, Guard as PoolGuard};
use proptest::prelude::*;
use soroban_sdk::{
    testutils::{Address as _, IssuerFlags, Ledger},
    token::{StellarAssetClient, TokenClient},
    Address, Env,
};

const ONE: i128 = 100_000_000_000_000; // 1.0 at 14 decimals
const UNIT: i128 = 10_000_000; // 7 decimals
const HOUR: u64 = 3_600;
const FRI_1800_EST: u64 = 1_797_634_800; // Friday 2026-12-18
const SAT_0215_EST: u64 = 1_797_664_500;
const NAV: i128 = ONE + ONE * 412 / 10_000; // 1.0412

mod costs;

/// The contracts as built by `stellar contract build`, for tests that need
/// the real VM's costs.
struct Wasm {
    feed: std::vec::Vec<u8>,
    desk: std::vec::Vec<u8>,
    pool: std::vec::Vec<u8>,
    pair: std::vec::Vec<u8>,
    market: std::vec::Vec<u8>,
}

impl Wasm {
    fn load() -> Option<Wasm> {
        let dir = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../target/wasm32v1-none/release/"
        );
        let read = |name: &str| std::fs::read(std::format!("{dir}{name}.wasm")).ok();
        Some(Wasm {
            feed: read("curb_nav_feed")?,
            desk: read("curb_issuer_desk")?,
            pool: read("curb_pool")?,
            pair: read("curb_demo_pair")?,
            market: read("curb_demo_market")?,
        })
    }
}

fn params() -> Params {
    Params {
        collateral_factor_bps: 9_000,
        liquidation_bonus_bps: 100,
        rate_bps: 800,
    }
}

struct Fixture {
    env: Env,
    admin: Address,
    feed: NavFeedClient<'static>,
    desk: IssuerDeskClient<'static>,
    pool: PoolClient<'static>,
    pair: ThinPairClient<'static>,
    /// Priced by the thin pair.
    dex: LendingMarketClient<'static>,
    /// Priced by Curb.
    curb: LendingMarketClient<'static>,
    fund: TokenClient<'static>,
    usdc: TokenClient<'static>,
    usdc_sac: StellarAssetClient<'static>,
}

impl Fixture {
    /// NAV 1.0412 printed Friday 18:00 ET; the issuer's desk on US fund
    /// hours; a Curb pool with 100,000 USDC; a pair holding 10 shares and
    /// 10.412 USDC (spot = NAV); and the two markets, each with 10,000 USDC
    /// to lend. The clock is Saturday 02:15 ET, when the fund is closed.
    fn new() -> Fixture {
        Fixture::build(None)
    }

    /// The same, with every contract running as Wasm.
    fn wasm(w: &Wasm) -> Fixture {
        Fixture::build(Some(w))
    }

    fn build(w: Option<&Wasm>) -> Fixture {
        let env = Env::default();
        env.mock_all_auths();
        env.cost_estimate().budget().reset_unlimited();
        env.ledger().set_timestamp(FRI_1800_EST);

        let admin = Address::generate(&env);
        let fund_sac = env.register_stellar_asset_contract_v2(Address::generate(&env));
        fund_sac.issuer().set_flag(IssuerFlags::RequiredFlag);
        fund_sac.issuer().set_flag(IssuerFlags::RevocableFlag);
        let usdc_sac = env.register_stellar_asset_contract_v2(Address::generate(&env));
        let (fund_id, usdc_id) = (fund_sac.address(), usdc_sac.address());

        let feed_id = {
            let args = (
                &admin,
                &admin,
                Asset::Stellar(usdc_id.clone()),
                Asset::Stellar(fund_id.clone()),
                14u32,
                86_400u32,
                1_000u32,
            );
            match w {
                Some(w) => env.register(w.feed.as_slice(), args),
                None => env.register(NavFeed, args),
            }
        };
        let feed = NavFeedClient::new(&env, &feed_id);
        feed.publish(&NAV, &FRI_1800_EST);

        let desk_id = {
            let args = (
                &admin,
                &fund_id,
                &usdc_id,
                &feed_id,
                Schedule::Weekly(WeeklyWindow {
                    utc_offset_secs: -5 * 3_600,
                    open_secs: 9 * 3_600,
                    close_secs: 16 * 3_600,
                }),
                4 * 86_400u64,
                FaucetConfig {
                    amount: 100_000 * UNIT,
                    cooldown_secs: 0,
                },
            );
            match w {
                Some(w) => env.register(w.desk.as_slice(), args),
                None => env.register(IssuerDesk, args),
            }
        };
        StellarAssetClient::new(&env, &fund_id).set_admin(&desk_id);
        let desk = IssuerDeskClient::new(&env, &desk_id);
        let usdc_sac = StellarAssetClient::new(&env, &usdc_id);
        usdc_sac.mint(&desk_id, &(10_000_000 * UNIT));

        let pool_id = {
            let args = (
                &admin,
                &usdc_id,
                &fund_id,
                &feed_id,
                &desk_id,
                PoolFee {
                    base_bps: 4,
                    slope_bps: 30,
                },
                PoolGuard {
                    max_nav_age_secs: 26 * HOUR,
                    max_nav_move_bps: 50,
                },
            );
            match w {
                Some(w) => env.register(w.pool.as_slice(), args),
                None => env.register(CurbPool, args),
            }
        };
        desk.approve(&pool_id);
        let pool = PoolClient::new(&env, &pool_id);
        let lender = Address::generate(&env);
        usdc_sac.mint(&lender, &(100_000 * UNIT));
        pool.deposit(&lender, &(100_000 * UNIT), &0);

        let pair_args = (&admin, &fund_id, &usdc_id, 30u32);
        let pair_id = match w {
            Some(w) => env.register(w.pair.as_slice(), pair_args),
            None => env.register(ThinPair, pair_args),
        };
        desk.approve(&pair_id);
        desk.faucet(&admin);
        usdc_sac.mint(&admin, &(1_000 * UNIT));
        let pair = ThinPairClient::new(&env, &pair_id);
        pair.reset(&(10 * UNIT), &(10_412 * UNIT / 1_000));

        let market = |pricing: Pricing| {
            let args = (&admin, &usdc_id, &fund_id, pricing, params());
            let id = match w {
                Some(w) => env.register(w.market.as_slice(), args),
                None => env.register(LendingMarket, args),
            };
            desk.approve(&id);
            let m = LendingMarketClient::new(&env, &id);
            let supplier = Address::generate(&env);
            usdc_sac.mint(&supplier, &(10_000 * UNIT));
            m.supply(&supplier, &(10_000 * UNIT));
            m
        };
        let dex = market(Pricing::Dex(pair_id.clone()));
        let curb = market(Pricing::Curb(pool_id.clone()));

        env.ledger().set_timestamp(SAT_0215_EST);
        Fixture {
            admin,
            feed,
            desk,
            pool,
            pair,
            dex,
            curb,
            fund: TokenClient::new(&env, &fund_id),
            usdc: TokenClient::new(&env, &usdc_id),
            usdc_sac,
            env,
        }
    }

    /// An approved holder with 100,000 fund shares.
    fn holder(&self) -> Address {
        let h = Address::generate(&self.env);
        self.desk.faucet(&h);
        h
    }

    fn later(&self, secs: u64) {
        let now = self.env.ledger().timestamp();
        self.env.ledger().set_timestamp(now + secs);
    }

    /// A holder who posts `shares` in `m` and borrows its whole limit.
    fn borrower_at_limit(&self, m: &LendingMarketClient, shares: i128) -> (Address, i128) {
        let b = self.holder();
        m.deposit(&b, &shares);
        let limit = m.loan(&b).limit;
        m.borrow(&b, &limit);
        (b, limit)
    }
}

fn price_of(shares: i128, price: i128) -> i128 {
    shares * price / ONE
}

// ------------------------------------------------------------ the replay

#[test]
fn both_markets_start_at_the_same_price() {
    let f = Fixture::new();
    assert_eq!(f.dex.price().price, NAV);
    assert_eq!(f.curb.price().price, NAV);
    assert!(f.dex.price().usable && f.curb.price().usable);
    assert_eq!(f.dex.price().decimals, 14);
    assert_eq!(f.curb.price().decimals, 14);
}

/// 22 February 2026, replayed: one trade in a thin market moves the price a
/// hundredfold. The market that reads the pair lends against it; the market
/// that reads Curb does not move.
#[test]
fn the_yieldblox_trade_moves_one_market_and_not_the_other() {
    let f = Fixture::new();
    let attacker = f.holder();
    f.usdc_sac.mint(&attacker, &(100 * UNIT));

    let bought = f.pair.buy(&attacker, &(95 * UNIT), &0);
    assert!(f.pair.spot() > 100 * NAV);
    assert!(bought < 10 * UNIT);

    // Against the pair's price, those few shares support thousands.
    f.dex.deposit(&attacker, &bought);
    let loan = f.dex.loan(&attacker);
    assert!(loan.limit > 800 * UNIT, "dex limit {}", loan.limit);
    f.dex.borrow(&attacker, &loan.limit);
    assert_eq!(f.dex.loan(&attacker).debt, loan.limit);

    // At NAV the same shares support under 9 USDC, and the attack fails.
    f.curb.deposit(&attacker, &bought);
    let honest = f.curb.loan(&attacker).limit;
    assert_eq!(honest, price_of(bought, NAV) * 9_000 / 10_000);
    assert!(honest < 9 * UNIT);
    assert_eq!(
        f.curb.try_borrow(&attacker, &loan.limit),
        Err(Ok(Error::OverLimit.into()))
    );
    assert_eq!(
        f.curb.try_borrow(&attacker, &(honest + 1)),
        Err(Ok(Error::OverLimit.into()))
    );
    f.curb.borrow(&attacker, &honest);

    // When the pair's price comes back, the DEX market is left holding the
    // loss: selling the collateral into the same thin pair recovers almost
    // nothing.
    f.pair.reset(&(10 * UNIT), &(10_412 * UNIT / 1_000));
    let liq = f.dex.liquidate(&f.admin, &attacker);
    assert_eq!(liq.shares_sold, bought);
    assert!(liq.bad_debt > loan.limit * 99 / 100, "{liq:?}");
    assert_eq!(f.dex.state().bad_debt, liq.bad_debt);
}

// -------------------------------------------------------------- liquidation

/// A loan crosses its limit on a Saturday night, with the fund closed until
/// Monday. The Curb-priced market sells just enough shares to Curb at NAV,
/// repays the loan in full, pays the liquidator and returns the change.
#[test]
fn liquidation_through_curb_repays_in_full_on_a_saturday_night() {
    let f = Fixture::new();
    assert!(!f.desk.is_open(&SAT_0215_EST));
    let (b, borrowed) = f.borrower_at_limit(&f.curb, 1_000 * UNIT);
    assert_eq!(borrowed, price_of(1_000 * UNIT, NAV) * 9 / 10);
    assert!(!f.curb.loan(&b).liquidatable);
    assert_eq!(
        f.curb.try_liquidate(&f.admin, &b),
        Err(Ok(Error::NotLiquidatable.into()))
    );

    // An hour of interest takes it over the line.
    f.later(HOUR);
    let loan = f.curb.loan(&b);
    assert!(loan.debt > borrowed && loan.liquidatable && loan.health_bps < 10_000);

    let liquidator = Address::generate(&f.env);
    let (reserve, held, cash) = (
        f.curb.state().reserve,
        f.fund.balance(&f.pool.address),
        f.usdc.balance(&b),
    );
    let liq = f.curb.liquidate(&liquidator, &b);

    let bonus = (loan.debt + 99) / 100;
    assert_eq!(liq.repaid, loan.debt);
    assert_eq!(liq.bonus, bonus);
    assert_eq!(liq.bad_debt, 0);
    assert_eq!(liq.proceeds, liq.repaid + liq.bonus + liq.refund);
    assert_eq!(f.usdc.balance(&liquidator), bonus);
    assert_eq!(f.usdc.balance(&b), cash + liq.refund);
    // The market is whole again, plus the interest.
    assert_eq!(f.curb.state().reserve, reserve + loan.debt);
    assert_eq!(
        f.curb.state().reserve,
        10_000 * UNIT + (loan.debt - borrowed)
    );
    assert_eq!(f.curb.state().owed, 0);
    assert_eq!(f.curb.state().bad_debt, 0);
    // The borrower keeps the shares that were not needed.
    let after = f.curb.loan(&b);
    assert_eq!(after.debt, 0);
    assert_eq!(after.collateral, 1_000 * UNIT - liq.shares_sold);
    assert!(liq.shares_sold < 1_000 * UNIT * 92 / 100);
    // Curb now holds those shares and redeems them when the fund opens.
    assert_eq!(f.fund.balance(&f.pool.address), held + liq.shares_sold);
    // At NAV less at most 0.34%, the sale never needed more than this.
    assert!(price_of(liq.shares_sold, NAV) * 9_966 / 10_000 <= liq.proceeds + 1);
}

/// The same loan in the market priced by the pair: the pair cannot absorb
/// the sale, every share goes, and most of the debt is lost.
#[test]
fn the_same_liquidation_on_the_thin_pair_leaves_bad_debt() {
    let f = Fixture::new();
    let (b, borrowed) = f.borrower_at_limit(&f.dex, 1_000 * UNIT);
    assert_eq!(borrowed, price_of(1_000 * UNIT, NAV) * 9 / 10);
    f.later(HOUR);
    let liq = f.dex.liquidate(&f.admin, &b);
    assert_eq!(liq.shares_sold, 1_000 * UNIT);
    assert!(liq.proceeds < 10_412 * UNIT / 1_000);
    assert!(liq.bad_debt > borrowed * 98 / 100);
    assert_eq!(liq.bonus, 0);
    assert_eq!(liq.refund, 0);
    assert_eq!(f.dex.loan(&b).collateral, 0);
    assert_eq!(f.dex.state().bad_debt, liq.bad_debt);
}

#[test]
fn a_loan_within_its_limit_cannot_be_liquidated() {
    let f = Fixture::new();
    for m in [&f.dex, &f.curb] {
        let b = f.holder();
        assert_eq!(
            m.try_liquidate(&f.admin, &b),
            Err(Ok(Error::NotLiquidatable.into()))
        );
        m.deposit(&b, &(100 * UNIT));
        assert_eq!(
            m.try_liquidate(&f.admin, &b),
            Err(Ok(Error::NotLiquidatable.into()))
        );
        m.borrow(&b, &(50 * UNIT));
        f.later(HOUR);
        assert_eq!(
            m.try_liquidate(&f.admin, &b),
            Err(Ok(Error::NotLiquidatable.into()))
        );
    }
}

/// With more debt than the collateral is worth at NAV, Curb buys every
/// share and the remainder is booked as bad debt, never hidden.
#[test]
fn a_loan_worth_less_than_its_debt_sells_everything_and_books_the_rest() {
    let f = Fixture::new();
    let (b, borrowed) = f.borrower_at_limit(&f.curb, 1_000 * UNIT);
    // NAV falls 15% in steps the feed allows, each checked by the admin.
    let mut nav = NAV;
    let mut t = SAT_0215_EST;
    for _ in 0..4 {
        nav = nav * 96 / 100;
        t += HOUR;
        f.env.ledger().set_timestamp(t);
        f.feed.publish(&nav, &t);
        f.pool.acknowledge_nav(&t);
    }
    let value = price_of(1_000 * UNIT, nav);
    assert!(value < borrowed);
    let debt = f.curb.loan(&b).debt;
    let liq = f.curb.liquidate(&f.admin, &b);
    assert_eq!(liq.shares_sold, 1_000 * UNIT);
    assert!(liq.proceeds <= value);
    assert_eq!(liq.repaid, liq.proceeds);
    assert_eq!(liq.bad_debt, debt - liq.proceeds);
    assert_eq!(liq.bonus + liq.refund, 0);
    assert_eq!(f.curb.state().bad_debt, liq.bad_debt);
    assert_eq!(f.curb.loan(&b).collateral, 0);

    // Anyone can make the market whole again.
    let backer = Address::generate(&f.env);
    f.usdc_sac.mint(&backer, &(10_000 * UNIT));
    let reserve = f.curb.state().reserve;
    assert_eq!(f.curb.cover(&backer, &(10_000 * UNIT)), liq.bad_debt);
    assert_eq!(f.curb.state().bad_debt, 0);
    assert_eq!(f.curb.state().reserve, reserve + liq.bad_debt);
    assert_eq!(f.curb.cover(&backer, &UNIT), 0);
}

/// If Curb cannot pay, the liquidation waits for it; nothing moves.
#[test]
fn when_curb_cannot_pay_the_liquidation_fails_whole() {
    let f = Fixture::new();
    let (b, _) = f.borrower_at_limit(&f.curb, 1_000 * UNIT);
    f.later(HOUR);
    // Exits take the pool's USDC down to almost nothing.
    let seller = f.holder();
    let q = f.pool.quote(&(90_000 * UNIT));
    f.pool.exit(&seller, &(90_000 * UNIT), &q.out);
    assert!(f.pool.state().free_usdc < 10_000 * UNIT);
    let big = f.holder();
    f.curb.deposit(&big, &(50_000 * UNIT));
    let limit = f.curb.loan(&big).limit;
    f.usdc_sac.mint(&f.curb.address, &limit);
    f.curb.borrow(&big, &limit);
    f.later(HOUR);
    let before = f.curb.loan(&big);
    assert_eq!(
        f.curb.try_liquidate(&f.admin, &big),
        Err(Ok(Error::SaleFailed.into()))
    );
    assert_eq!(f.curb.loan(&big), before);
    // The small loan still fits what Curb holds.
    f.curb.liquidate(&f.admin, &b);
}

// --------------------------------------------------------------- the guard

/// The Curb-priced market lends only on a NAV the Curb pool would trade on.
/// Repaying and adding collateral are always allowed.
#[test]
fn a_stale_nav_stops_borrowing_and_liquidation_but_not_repaying() {
    let f = Fixture::new();
    let (b, _) = f.borrower_at_limit(&f.curb, 1_000 * UNIT);
    let free = f.holder();
    f.curb.deposit(&free, &(10 * UNIT));

    f.env.ledger().set_timestamp(FRI_1800_EST + 26 * HOUR + 1);
    let price = f.curb.price();
    assert!(!price.usable);
    assert_eq!(price.verdict, 3); // Stale
    assert!(!f.curb.loan(&b).liquidatable);
    assert_eq!(
        f.curb.try_borrow(&b, &1),
        Err(Ok(Error::PriceHalted.into()))
    );
    assert_eq!(
        f.curb.try_liquidate(&f.admin, &b),
        Err(Ok(Error::PriceHalted.into()))
    );
    assert_eq!(
        f.curb.try_withdraw(&b, &1),
        Err(Ok(Error::PriceHalted.into()))
    );
    // With no debt, collateral can always leave.
    f.curb.withdraw(&free, &(10 * UNIT));
    f.curb.deposit(&b, &UNIT);
    let payer = Address::generate(&f.env);
    f.usdc_sac.mint(&payer, &UNIT);
    assert_eq!(f.curb.repay(&payer, &b, &UNIT), UNIT);

    // A fresh print within the guard reopens it.
    let t = FRI_1800_EST + 27 * HOUR;
    f.env.ledger().set_timestamp(t);
    f.feed.publish(&(NAV + NAV / 1_000), &t);
    assert!(f.curb.price().usable);
    f.curb.borrow(&b, &1);
}

#[test]
fn a_nav_jump_stops_lending_until_it_is_acknowledged() {
    let f = Fixture::new();
    let b = f.holder();
    f.curb.deposit(&b, &(1_000 * UNIT));
    let t = SAT_0215_EST + HOUR;
    f.env.ledger().set_timestamp(t);
    f.feed.publish(&(NAV * 105 / 100), &t);
    assert_eq!(f.curb.price().verdict, 4); // Moved
    assert_eq!(
        f.curb.try_borrow(&b, &UNIT),
        Err(Ok(Error::PriceHalted.into()))
    );
    // The pair-priced market has no such check: whatever the pair says goes.
    assert!(f.dex.price().usable);
    f.pool.acknowledge_nav(&t);
    f.curb.borrow(&b, &UNIT);
}

// ----------------------------------------------------------------- borrowing

#[test]
fn borrowing_is_capped_at_the_limit_and_the_reserve() {
    let f = Fixture::new();
    let b = f.holder();
    f.curb.deposit(&b, &(1_000 * UNIT));
    let limit = f.curb.loan(&b).limit;
    assert_eq!(
        f.curb.try_borrow(&b, &(limit + 1)),
        Err(Ok(Error::OverLimit.into()))
    );
    assert_eq!(
        f.curb.try_borrow(&b, &0),
        Err(Ok(Error::NotPositive.into()))
    );
    f.curb.borrow(&b, &limit);
    assert_eq!(f.usdc.balance(&b), limit);

    let whale = f.holder();
    f.curb.deposit(&whale, &(90_000 * UNIT));
    let reserve = f.curb.state().reserve;
    assert_eq!(
        f.curb.try_borrow(&whale, &(reserve + 1)),
        Err(Ok(Error::ReserveShort.into()))
    );
    f.curb.borrow(&whale, &reserve);
    assert_eq!(f.curb.state().reserve, 0);
}

#[test]
fn withdrawing_keeps_the_loan_within_its_limit() {
    let f = Fixture::new();
    let b = f.holder();
    f.curb.deposit(&b, &(1_000 * UNIT));
    f.curb.borrow(&b, &(450 * UNIT));
    // 450 needs 450 / 0.9 / 1.0412 = 480.2 shares; 519 may leave, 520 may not.
    assert_eq!(
        f.curb.try_withdraw(&b, &(520 * UNIT)),
        Err(Ok(Error::OverLimit.into()))
    );
    f.curb.withdraw(&b, &(519 * UNIT));
    assert_eq!(
        f.curb.try_withdraw(&b, &(1_000 * UNIT)),
        Err(Ok(Error::NotEnoughCollateral.into()))
    );
    assert_eq!(
        f.curb.try_withdraw(&b, &0),
        Err(Ok(Error::NotPositive.into()))
    );
}

#[test]
fn interest_accrues_by_the_second_and_rounds_up() {
    let f = Fixture::new();
    let b = f.holder();
    f.curb.deposit(&b, &(10_000 * UNIT));
    f.curb.borrow(&b, &(1_000 * UNIT));
    f.later(1);
    // 1,000 USDC at 8% for one second is 0.0000025 USDC: 25.4 stroops, so 26.
    assert_eq!(f.curb.loan(&b).debt, 1_000 * UNIT + 26);
    f.later(365 * 86_400 - 1);
    assert_eq!(f.curb.loan(&b).debt, 1_080 * UNIT);

    let payer = Address::generate(&f.env);
    f.usdc_sac.mint(&payer, &(2_000 * UNIT));
    // Repaying more than is owed takes only the debt.
    assert_eq!(f.curb.repay(&payer, &b, &(2_000 * UNIT)), 1_080 * UNIT);
    assert_eq!(f.usdc.balance(&payer), 920 * UNIT);
    assert_eq!(f.curb.loan(&b).debt, 0);
    assert_eq!(f.curb.state().owed, 0);
    assert_eq!(f.curb.state().reserve, 10_000 * UNIT + 80 * UNIT);
}

// ------------------------------------------------------------------- admin

#[test]
fn each_call_needs_exactly_the_right_signature() {
    let f = Fixture::new();
    let b = f.holder();
    let signers = |f: &Fixture| -> std::vec::Vec<Address> {
        f.env.auths().into_iter().map(|(a, _)| a).collect()
    };
    f.curb.deposit(&b, &(1_000 * UNIT));
    assert_eq!(signers(&f), std::slice::from_ref(&b));
    f.curb.borrow(&b, &(10 * UNIT));
    assert_eq!(signers(&f), std::slice::from_ref(&b));
    let payer = Address::generate(&f.env);
    f.usdc_sac.mint(&payer, &UNIT);
    f.curb.repay(&payer, &b, &UNIT);
    assert_eq!(signers(&f), std::slice::from_ref(&payer));
    f.curb.withdraw(&b, &UNIT);
    assert_eq!(signers(&f), std::slice::from_ref(&b));
    f.curb.reclaim(&UNIT);
    assert_eq!(signers(&f), std::slice::from_ref(&f.admin));
    let (late, _) = f.borrower_at_limit(&f.curb, 100 * UNIT);
    f.later(HOUR);
    let liquidator = Address::generate(&f.env);
    f.curb.liquidate(&liquidator, &late);
    // Only the liquidator signs: the borrower's consent is not needed.
    assert_eq!(signers(&f), [liquidator]);
}

#[test]
fn strangers_cannot_reclaim_or_spend_for_others() {
    let f = Fixture::new();
    let b = f.holder();
    f.curb.deposit(&b, &(1_000 * UNIT));
    f.env.set_auths(&[]);
    assert!(f.curb.try_reclaim(&UNIT).is_err());
    assert!(f.curb.try_borrow(&b, &UNIT).is_err());
    assert!(f.curb.try_withdraw(&b, &UNIT).is_err());
    assert!(f.curb.try_liquidate(&f.admin, &b).is_err());
}

#[test]
#[should_panic(expected = "Error(Contract, #6)")]
fn a_collateral_factor_over_the_cap_is_refused() {
    let f = Fixture::new();
    f.env.register(
        LendingMarket,
        (
            &f.admin,
            &f.usdc.address,
            &f.fund.address,
            Pricing::Curb(f.pool.address.clone()),
            Params {
                collateral_factor_bps: MAX_COLLATERAL_FACTOR_BPS + 1,
                ..params()
            },
        ),
    );
}

#[test]
fn limits_up_to_their_caps_are_accepted() {
    let f = Fixture::new();
    f.env.register(
        LendingMarket,
        (
            &f.admin,
            &f.usdc.address,
            &f.fund.address,
            Pricing::Curb(f.pool.address.clone()),
            Params {
                collateral_factor_bps: MAX_COLLATERAL_FACTOR_BPS,
                liquidation_bonus_bps: MAX_BONUS_BPS,
                rate_bps: MAX_RATE_BPS,
            },
        ),
    );
}

// ----------------------------------------------------- limits and lifetimes

/// How many SAC `transfer` events of zero `token` has emitted. A market that
/// owes nothing should move nothing.
fn zero_transfers(env: &Env, token: &Address) -> usize {
    use soroban_sdk::testutils::Events as _;
    use soroban_sdk::xdr::{ContractEventBody, ScVal};
    let is = |v: &ScVal, name: &[u8]| matches!(v, ScVal::Symbol(s) if s.0.as_slice() == name);
    let zero = |v: &ScVal| matches!(v, ScVal::I128(p) if p.hi == 0 && p.lo == 0);
    env.events()
        .all()
        .filter_by_contract(token)
        .events()
        .iter()
        .filter(|e| {
            let ContractEventBody::V0(b) = &e.body;
            let amount_is_zero = match &b.data {
                ScVal::Map(Some(m)) => m.iter().any(|kv| is(&kv.key, b"amount") && zero(&kv.val)),
                v => zero(v),
            };
            b.topics.first().is_some_and(|t| is(t, b"transfer")) && amount_is_zero
        })
        .count()
}

#[test]
fn liquidations_move_only_what_they_owe() {
    let f = Fixture::new();
    // Into the pair: everything is sold and nothing is left for a bonus or a
    // refund, so neither is paid.
    let (b, _) = f.borrower_at_limit(&f.dex, 100 * UNIT);
    f.later(60);
    let liq = f.dex.liquidate(&f.admin, &b);
    assert!(liq.bad_debt > 0 && liq.bonus == 0 && liq.refund == 0);
    assert_eq!(zero_transfers(&f.env, &f.usdc.address), 0);
}

#[test]
fn repaying_or_covering_nothing_moves_nothing() {
    let f = Fixture::new();
    let payer = Address::generate(&f.env);
    f.usdc_sac.mint(&payer, &(100 * UNIT));
    let b = f.holder();
    f.curb.deposit(&b, &(10 * UNIT));
    assert_eq!(f.curb.repay(&payer, &b, &(5 * UNIT)), 0);
    assert_eq!(zero_transfers(&f.env, &f.usdc.address), 0);
    assert_eq!(f.curb.cover(&payer, &(5 * UNIT)), 0);
    assert_eq!(zero_transfers(&f.env, &f.usdc.address), 0);
    assert_eq!(f.usdc.balance(&payer), 100 * UNIT);
}

#[test]
fn a_withdrawal_may_leave_the_loan_exactly_at_its_limit() {
    let f = Fixture::new();
    let b = f.holder();
    f.curb.deposit(&b, &(100 * UNIT));
    // The most 90 shares support, borrowed against 100.
    f.curb
        .borrow(&b, &(price_of(90 * UNIT, NAV) * 9_000 / 10_000));
    f.curb.withdraw(&b, &(10 * UNIT));
    let loan = f.curb.loan(&b);
    assert_eq!(loan.debt, loan.limit);
    assert!(!loan.liquidatable);
    // One more stroop of shares and it would be over.
    assert_eq!(
        f.curb.try_withdraw(&b, &1),
        Err(Ok(Error::OverLimit.into()))
    );
}

#[test]
fn a_worthless_pair_halts_the_market_priced_by_it() {
    let f = Fixture::new();
    let (b, _) = f.borrower_at_limit(&f.dex, 10 * UNIT);
    // So many shares against one stroop of USDC that the spot price reads 0.
    StellarAssetClient::new(&f.env, &f.fund.address).mint(&f.admin, &(2 * ONE));
    f.pair.reset(&(2 * ONE), &1);
    assert_eq!(f.pair.spot(), 0);
    assert!(!f.dex.price().usable);
    f.later(60);
    assert_eq!(
        f.dex.try_liquidate(&f.admin, &b),
        Err(Ok(Error::PriceHalted.into()))
    );
    assert_eq!(f.dex.try_borrow(&b, &1), Err(Ok(Error::PriceHalted.into())));
    // The borrower can still pay back.
    f.usdc_sac.mint(&b, &UNIT);
    let owed = f.dex.loan(&b).debt;
    assert_eq!(f.dex.repay(&b, &b, &owed), owed);
}

#[test]
fn an_empty_position_leaves_no_storage_behind() {
    let f = Fixture::new();
    let b = f.holder();
    let stored = || {
        f.env.as_contract(&f.curb.address, || {
            f.env
                .storage()
                .persistent()
                .has(&DataKey::Position(b.clone()))
        })
    };
    f.curb.deposit(&b, &(10 * UNIT));
    assert!(stored());
    f.curb.withdraw(&b, &(10 * UNIT));
    assert!(!stored());
}

#[test]
fn the_market_keeps_itself_and_its_loans_alive_for_sixty_days() {
    use soroban_sdk::testutils::storage::{Instance as _, Persistent as _};
    const DAY: u32 = 17_280; // ledgers
    let f = Fixture::new();
    let b = f.holder();
    let ttl = || {
        f.env
            .as_contract(&f.curb.address, || f.env.storage().instance().get_ttl())
    };
    let position = || {
        f.env.as_contract(&f.curb.address, || {
            f.env
                .storage()
                .persistent()
                .get_ttl(&DataKey::Position(b.clone()))
        })
    };
    f.curb.deposit(&b, &(10 * UNIT));
    assert_eq!(ttl(), 60 * DAY);
    assert_eq!(position(), 60 * DAY);

    f.env
        .ledger()
        .set_sequence_number(f.env.ledger().sequence() + 2 * DAY);
    assert_eq!(ttl(), 58 * DAY);
    f.curb.deposit(&b, &UNIT);
    assert_eq!(ttl(), 60 * DAY);
    assert_eq!(position(), 60 * DAY);
}

fn market_with(f: &Fixture, params: Params) -> Address {
    f.env.register(
        LendingMarket,
        (
            &f.admin,
            &f.usdc.address,
            &f.fund.address,
            Pricing::Curb(f.pool.address.clone()),
            params,
        ),
    )
}

#[test]
#[should_panic(expected = "Error(Contract, #6)")]
fn a_bonus_over_the_cap_is_refused() {
    let f = Fixture::new();
    market_with(
        &f,
        Params {
            liquidation_bonus_bps: MAX_BONUS_BPS + 1,
            ..params()
        },
    );
}

#[test]
#[should_panic(expected = "Error(Contract, #6)")]
fn a_rate_over_the_cap_is_refused() {
    let f = Fixture::new();
    market_with(
        &f,
        Params {
            rate_bps: MAX_RATE_BPS + 1,
            ..params()
        },
    );
}

#[test]
#[should_panic(expected = "Error(Contract, #6)")]
fn a_zero_collateral_factor_is_refused() {
    let f = Fixture::new();
    market_with(
        &f,
        Params {
            collateral_factor_bps: 0,
            ..params()
        },
    );
}

// ---------------------------------------------------------------- property

#[derive(Clone, Debug)]
enum Op {
    Borrow(u8, u16),
    Repay(u8, u16),
    Deposit(u8, u16),
    Withdraw(u8, u16),
    Wait(u16),
    Liquidate(u8),
}

fn op() -> impl Strategy<Value = Op> {
    prop_oneof![
        (0u8..3, 1u16..2_000).prop_map(|(b, a)| Op::Borrow(b, a)),
        (0u8..3, 1u16..2_000).prop_map(|(b, a)| Op::Repay(b, a)),
        (0u8..3, 1u16..2_000).prop_map(|(b, a)| Op::Deposit(b, a)),
        (0u8..3, 1u16..2_000).prop_map(|(b, a)| Op::Withdraw(b, a)),
        (1u16..3_000).prop_map(Op::Wait),
        (0u8..3).prop_map(Op::Liquidate),
    ]
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(40))]

    /// Whatever borrowers do, at NAV the Curb-priced market never takes a
    /// loss: every liquidation repays in full, the shares it holds match its
    /// books, and no loan is left past its limit after a liquidation.
    #[test]
    fn at_nav_the_market_never_takes_a_loss(ops in prop::collection::vec(op(), 1..24)) {
        let f = Fixture::new();
        let who: std::vec::Vec<Address> = (0..3).map(|_| f.holder()).collect();
        let payer = Address::generate(&f.env);
        f.usdc_sac.mint(&payer, &(1_000_000 * UNIT));
        let start = f.curb.state().reserve;
        for o in ops {
            match o {
                Op::Borrow(b, a) => { let _ = f.curb.try_borrow(&who[b as usize], &(i128::from(a) * UNIT)); }
                Op::Repay(b, a) => { let _ = f.curb.try_repay(&payer, &who[b as usize], &(i128::from(a) * UNIT)); }
                Op::Deposit(b, a) => { let _ = f.curb.try_deposit(&who[b as usize], &(i128::from(a) * UNIT)); }
                Op::Withdraw(b, a) => { let _ = f.curb.try_withdraw(&who[b as usize], &(i128::from(a) * UNIT)); }
                Op::Wait(m) => f.later(u64::from(m) * 60),
                Op::Liquidate(b) => {
                    if let Ok(Ok(liq)) = f.curb.try_liquidate(&payer, &who[b as usize]) {
                        prop_assert_eq!(liq.bad_debt, 0);
                        prop_assert_eq!(liq.proceeds, liq.repaid + liq.bonus + liq.refund);
                        prop_assert!(!f.curb.loan(&who[b as usize]).liquidatable);
                    }
                }
            }
            // Keep the NAV fresh so the guard never halts the market.
            let now = f.env.ledger().timestamp();
            if now > f.feed.lastprice(&Asset::Stellar(f.fund.address.clone())).unwrap().timestamp + 20 * HOUR {
                f.feed.publish(&NAV, &now);
            }
            let s = f.curb.state();
            let posted: i128 = who.iter().map(|w| f.curb.loan(w).collateral).sum();
            prop_assert_eq!(f.fund.balance(&f.curb.address), posted);
            prop_assert_eq!(s.bad_debt, 0);
            // Cash plus what is owed never falls below what was supplied.
            prop_assert!(s.reserve + s.owed >= start);
        }
    }
}
