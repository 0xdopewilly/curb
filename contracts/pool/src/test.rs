extern crate std;

use super::*;
use curb_issuer_desk::{FaucetConfig, IssuerDesk, IssuerDeskClient, Schedule, WeeklyWindow};
use curb_nav_feed::{NavFeed, NavFeedClient};
use soroban_sdk::{
    testutils::{Address as _, IssuerFlags, Ledger},
    token::{StellarAssetClient, TokenClient},
    Address, Env,
};

mod costs;
mod hardening;
mod invariants;
mod vectors;

pub const ONE: i128 = 100_000_000_000_000; // 1.0 at 14 decimals
pub const USDC: i128 = 10_000_000; // 7 decimals
pub const SHARE: i128 = 10_000_000;
pub const HOUR: u64 = 3_600;
pub const EST: i64 = -5 * 3_600;
pub const FRI_1800_EST: u64 = 1_797_634_800; // Friday 2026-12-18
pub const SAT_0215_EST: u64 = 1_797_664_500;
pub const MON_0900_EST: u64 = 1_797_861_600; // Monday 2026-12-21
pub const TUE_0900_EST: u64 = MON_0900_EST + 86_400;

/// `hour` ET on the `k`th business day from Monday 21 Dec (weekends skipped).
pub fn business_day(k: u64, hour: u64) -> u64 {
    MON_0900_EST + (7 * (k / 5) + k % 5) * 86_400 + (hour - 9) * HOUR
}

pub fn nav(bps_over_par: i128) -> i128 {
    ONE + ONE * bps_over_par / 10_000
}

/// The contracts as built by `stellar contract build`, for tests that need
/// the real VM's costs. Native registration (the default) skips them.
pub struct Wasm {
    pub feed: std::vec::Vec<u8>,
    pub desk: std::vec::Vec<u8>,
    pub pool: std::vec::Vec<u8>,
}

impl Wasm {
    /// Reads target/wasm32v1-none/release/*.wasm, or None if not built.
    pub fn load() -> Option<Wasm> {
        let dir = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../target/wasm32v1-none/release/"
        );
        let read = |name: &str| std::fs::read(std::format!("{dir}{name}.wasm")).ok();
        Some(Wasm {
            feed: read("curb_nav_feed")?,
            desk: read("curb_issuer_desk")?,
            pool: read("curb_pool")?,
        })
    }
}

pub struct Fixture {
    pub env: Env,
    pub admin: Address,
    pub pool: CurbPoolClient<'static>,
    pub feed: NavFeedClient<'static>,
    pub desk: IssuerDeskClient<'static>,
    pub fund: TokenClient<'static>,
    pub usdc: TokenClient<'static>,
    pub usdc_sac: StellarAssetClient<'static>,
}

impl Fixture {
    /// A fund at NAV 1.0412 printed Friday 18:00 ET, a desk on US fund
    /// hours, and an empty pool, at Saturday 02:15 ET.
    pub fn new() -> Fixture {
        Fixture::build(None)
    }

    /// The same fixture with every Curb contract running as Wasm.
    pub fn wasm(wasm: &Wasm) -> Fixture {
        Fixture::build(Some(wasm))
    }

    fn build(wasm: Option<&Wasm>) -> Fixture {
        let env = Env::default();
        env.mock_all_auths();
        env.cost_estimate().budget().reset_unlimited();
        env.ledger().set_timestamp(FRI_1800_EST);

        let admin = Address::generate(&env);
        let fund_sac = env.register_stellar_asset_contract_v2(Address::generate(&env));
        fund_sac.issuer().set_flag(IssuerFlags::RequiredFlag);
        fund_sac.issuer().set_flag(IssuerFlags::RevocableFlag);
        let usdc_sac = env.register_stellar_asset_contract_v2(Address::generate(&env));

        let feed_args = (
            admin.clone(),
            admin.clone(),
            Asset::Stellar(usdc_sac.address()),
            Asset::Stellar(fund_sac.address()),
            14u32,
            86_400u32,
            1_000u32,
        );
        let feed_id = match wasm {
            Some(w) => env.register(w.feed.as_slice(), feed_args),
            None => env.register(NavFeed, feed_args),
        };
        let feed = NavFeedClient::new(&env, &feed_id);
        feed.publish(&nav(412), &FRI_1800_EST);

        let desk_args = (
            admin.clone(),
            fund_sac.address(),
            usdc_sac.address(),
            feed_id.clone(),
            Schedule::Weekly(WeeklyWindow {
                utc_offset_secs: EST,
                open_secs: 9 * 3_600,
                close_secs: 16 * 3_600,
            }),
            4 * 86_400u64,
            FaucetConfig {
                amount: 100_000 * SHARE,
                cooldown_secs: 0,
            },
        );
        let desk_id = match wasm {
            Some(w) => env.register(w.desk.as_slice(), desk_args),
            None => env.register(IssuerDesk, desk_args),
        };
        StellarAssetClient::new(&env, &fund_sac.address()).set_admin(&desk_id);
        let desk = IssuerDeskClient::new(&env, &desk_id);

        let pool_args = (
            admin.clone(),
            usdc_sac.address(),
            fund_sac.address(),
            feed_id,
            desk_id.clone(),
            FeeCurve {
                base_bps: 4,
                slope_bps: 30,
            },
            Guard {
                max_nav_age_secs: 26 * HOUR,
                max_nav_move_bps: 50,
            },
        );
        let pool_id = match wasm {
            Some(w) => env.register(w.pool.as_slice(), pool_args),
            None => env.register(CurbPool, pool_args),
        };
        // The transfer agent approves the pool to hold fund shares.
        desk.approve(&pool_id);
        // The fund keeps cash on hand for settlements.
        let usdc_sac_client = StellarAssetClient::new(&env, &usdc_sac.address());
        usdc_sac_client.mint(&desk_id, &(10_000_000 * USDC));

        env.ledger().set_timestamp(SAT_0215_EST);
        Fixture {
            admin,
            pool: CurbPoolClient::new(&env, &pool_id),
            feed,
            desk,
            fund: TokenClient::new(&env, &fund_sac.address()),
            usdc: TokenClient::new(&env, &usdc_sac.address()),
            usdc_sac: usdc_sac_client,
            env,
        }
    }

    pub fn at(&self, t: u64) {
        self.env.ledger().set_timestamp(t);
    }

    pub fn now(&self) -> u64 {
        self.env.ledger().timestamp()
    }

    /// A lender holding `amount` USDC who deposits all of it.
    pub fn lender(&self, amount: i128) -> Address {
        let lender = Address::generate(&self.env);
        self.usdc_sac.mint(&lender, &amount);
        self.pool.deposit(&lender, &amount, &0);
        lender
    }

    /// An approved holder with 100,000 fund shares.
    pub fn holder(&self) -> Address {
        let holder = Address::generate(&self.env);
        self.desk.faucet(&holder);
        holder
    }

    pub fn publish(&self, price: i128) {
        self.feed.publish(&price, &self.now());
    }
}

// ------------------------------------------------------------------ exits

#[test]
fn exit_pays_nav_minus_fee_on_a_saturday() {
    let f = Fixture::new();
    f.lender(1_000_000 * USDC);
    let alice = f.holder();
    assert!(!f.desk.is_open(&f.now()));

    let quote = f.pool.quote(&(50_000 * SHARE));
    assert_eq!(quote.verdict, Verdict::Go);
    assert_eq!(quote.gross, 52_060 * USDC);
    assert_eq!(quote.utilization_after_bps, 521);
    assert_eq!(quote.fee_ppm, 409); // 4 bps + 30 bps * 0.0521^2, rounded up
    assert_eq!(quote.fee, 212_925_400);
    assert_eq!(quote.out, 520_387_074_600);
    assert!(quote.liquid);

    let out = f.pool.exit(&alice, &(50_000 * SHARE), &quote.out);
    assert_eq!(out, quote.out);
    assert_eq!(f.usdc.balance(&alice), quote.out);
    assert_eq!(f.fund.balance(&alice), 50_000 * SHARE);
    assert_eq!(f.fund.balance(&f.pool.address), 50_000 * SHARE);

    let state = f.pool.state();
    assert_eq!(state.held_shares, 50_000 * SHARE);
    assert_eq!(state.held_value, 52_060 * USDC);
    // The fee stays in the pool: lenders are up by exactly the fee.
    assert_eq!(state.total_assets, 1_000_000 * USDC + quote.fee);
}

#[test]
fn full_cycle_saturday_exit_to_tuesday_settlement() {
    let f = Fixture::new();
    let lender = f.lender(1_000_000 * USDC);
    let alice = f.holder();
    let out = f.pool.exit(&alice, &(50_000 * SHARE), &0);

    // Saturday: the desk is closed, so the crank has nothing to do.
    let report = f.pool.crank();
    assert_eq!(report.submitted_ticket, 0);
    assert_eq!(f.pool.state().held_shares, 50_000 * SHARE);

    // Monday 08:00 the fund prints a new NAV; at 10:00 the window is open.
    f.at(MON_0900_EST - HOUR);
    f.publish(nav(413));
    f.at(MON_0900_EST + HOUR);
    let report = f.pool.crank();
    assert_eq!(report.submitted_shares, 50_000 * SHARE);
    let ticket = f.desk.ticket(&report.submitted_ticket).unwrap();
    assert_eq!(ticket.owner, f.pool.address);
    assert_eq!(ticket.payout, 52_065 * USDC);
    assert_eq!(ticket.settles_at, TUE_0900_EST);
    let state = f.pool.state();
    assert_eq!(state.held_shares, 0);
    assert_eq!(state.in_flight, 52_065 * USDC);
    assert_eq!(state.open_tickets, 1);
    assert_eq!(f.pool.tickets().len(), 1);

    // Before settlement the crank leaves the ticket alone.
    assert_eq!(f.pool.crank().settled, 0);

    // Tuesday 09:00: splashdown.
    f.at(TUE_0900_EST);
    let report = f.pool.crank();
    assert_eq!(report.settled, 1);
    assert_eq!(report.collected, 52_065 * USDC);
    let state = f.pool.state();
    assert_eq!(state.in_flight, 0);
    assert_eq!(state.open_tickets, 0);
    let gain = 52_065 * USDC - out;
    assert_eq!(state.free_usdc, 1_000_000 * USDC + gain);

    // The lender leaves with the fee and the day's NAV accrual.
    let shares = f.pool.balance(&lender);
    let back = f.pool.withdraw(&lender, &shares, &0);
    assert!(back > 1_000_000 * USDC + gain - USDC / 1_000);
    assert_eq!(f.pool.total_supply(), 0);
}

#[test]
fn the_fee_rises_with_utilization() {
    let f = Fixture::new();
    f.lender(200_000 * USDC);
    let alice = f.holder();
    let first = f.pool.quote(&(40_000 * SHARE));
    f.pool.exit(&alice, &(40_000 * SHARE), &0);
    let second = f.pool.quote(&(40_000 * SHARE));
    assert!(second.utilization_after_bps > first.utilization_after_bps);
    assert!(second.fee_ppm > first.fee_ppm);
    assert!(second.out < first.out);
}

#[test]
fn exit_respects_min_out() {
    let f = Fixture::new();
    f.lender(1_000_000 * USDC);
    let alice = f.holder();
    let quote = f.pool.quote(&(1_000 * SHARE));
    assert_eq!(
        f.pool.try_exit(&alice, &(1_000 * SHARE), &(quote.out + 1)),
        Err(Ok(Error::Slippage.into()))
    );
}

#[test]
fn exit_cannot_outrun_liquidity() {
    let f = Fixture::new();
    f.lender(10_000 * USDC);
    let alice = f.holder();
    let quote = f.pool.quote(&(20_000 * SHARE));
    assert!(!quote.liquid);
    assert_eq!(
        f.pool.try_exit(&alice, &(20_000 * SHARE), &0),
        Err(Ok(Error::InsufficientLiquidity.into()))
    );
}

#[test]
fn rejects_empty_exits() {
    let f = Fixture::new();
    f.lender(1_000 * USDC);
    let alice = f.holder();
    assert_eq!(
        f.pool.try_exit(&alice, &0, &0),
        Err(Ok(Error::NotPositive.into()))
    );
    // One stroop of a share is worth one stroop of USDC, all of it fee.
    assert_eq!(
        f.pool.try_exit(&alice, &1, &0),
        Err(Ok(Error::NotPositive.into()))
    );
}

#[test]
fn exit_needs_the_holders_signature() {
    let f = Fixture::new();
    f.lender(1_000_000 * USDC);
    let alice = f.holder();
    f.pool.exit(&alice, &(10 * SHARE), &0);
    let auths = f.env.auths();
    assert_eq!(auths.len(), 1);
    assert_eq!(auths[0].0, alice);
}

// ----------------------------------------------------------------- guards

#[test]
fn stale_nav_stops_exits() {
    let f = Fixture::new();
    f.lender(1_000_000 * USDC);
    let alice = f.holder();
    f.at(FRI_1800_EST + 26 * HOUR + 1);
    let pre = f.pool.preflight();
    assert_eq!(pre.verdict, Verdict::Stale);
    assert_eq!(pre.nav_age_secs, 26 * HOUR + 1);
    assert_eq!(
        f.pool.try_exit(&alice, &SHARE, &0),
        Err(Ok(Error::NavStale.into()))
    );
    f.publish(nav(413));
    assert_eq!(f.pool.preflight().verdict, Verdict::Go);
    f.pool.exit(&alice, &SHARE, &0);
}

#[test]
fn a_large_move_waits_for_a_human() {
    let f = Fixture::new();
    f.lender(1_000_000 * USDC);
    let alice = f.holder();
    f.at(f.now() + HOUR);
    // +3% passes the feed's 10% sanity bound but not the pool's 0.5% guard.
    let jumped = nav(412) * 103 / 100;
    f.publish(jumped);
    let pre = f.pool.preflight();
    assert_eq!(pre.verdict, Verdict::Moved);
    assert_eq!(pre.move_bps, 300);
    assert_eq!(pre.previous_nav, nav(412));
    assert!(!pre.acknowledged);
    assert_eq!(
        f.pool.try_exit(&alice, &SHARE, &0),
        Err(Ok(Error::NavMoved.into()))
    );

    f.pool.acknowledge_nav(&f.now());
    let pre = f.pool.preflight();
    assert_eq!(pre.verdict, Verdict::Go);
    assert!(pre.acknowledged);
    f.pool.exit(&alice, &SHARE, &0);

    // The acknowledgement covers that print only.
    f.at(f.now() + HOUR);
    f.publish(jumped * 103 / 100);
    assert_eq!(f.pool.preflight().verdict, Verdict::Moved);
}

#[test]
fn acknowledging_needs_the_latest_print() {
    let f = Fixture::new();
    assert_eq!(
        f.pool.try_acknowledge_nav(&(FRI_1800_EST - 1)),
        Err(Ok(Error::BadConfig.into()))
    );
}

#[test]
fn pause_stops_exits_and_deposits_but_not_withdrawals() {
    let f = Fixture::new();
    let lender = f.lender(1_000 * USDC);
    let alice = f.holder();
    f.pool.set_paused(&true);
    assert_eq!(f.pool.preflight().verdict, Verdict::Paused);
    assert_eq!(
        f.pool.try_exit(&alice, &SHARE, &0),
        Err(Ok(Error::Paused.into()))
    );
    let other = Address::generate(&f.env);
    f.usdc_sac.mint(&other, &USDC);
    assert_eq!(
        f.pool.try_deposit(&other, &USDC, &0),
        Err(Ok(Error::Paused.into()))
    );
    let shares = f.pool.balance(&lender);
    f.pool.withdraw(&lender, &shares, &0);
    f.pool.set_paused(&false);
    assert_eq!(f.pool.preflight().verdict, Verdict::Go);
}

#[test]
fn lenders_cannot_trade_on_a_bad_nav_while_shares_are_held() {
    let f = Fixture::new();
    let lender = f.lender(1_000_000 * USDC);
    let alice = f.holder();
    f.pool.exit(&alice, &(1_000 * SHARE), &0);
    f.at(FRI_1800_EST + 27 * HOUR);
    let shares = f.pool.balance(&lender);
    assert_eq!(
        f.pool.try_withdraw(&lender, &(shares / 2), &0),
        Err(Ok(Error::NavStale.into()))
    );
    let other = Address::generate(&f.env);
    f.usdc_sac.mint(&other, &USDC);
    assert_eq!(
        f.pool.try_deposit(&other, &USDC, &0),
        Err(Ok(Error::NavStale.into()))
    );
}

#[test]
fn with_no_shares_held_lenders_move_freely() {
    let f = Fixture::new();
    let lender = f.lender(1_000 * USDC);
    f.at(FRI_1800_EST + 30 * 86_400);
    assert_eq!(f.pool.preflight().verdict, Verdict::Stale);
    let shares = f.pool.balance(&lender);
    assert_eq!(f.pool.withdraw(&lender, &shares, &0), 1_000 * USDC);
}

// -------------------------------------------------------------- lenders

#[test]
fn first_deposit_mints_one_to_one_and_shares_are_tokens() {
    let f = Fixture::new();
    let lender = f.lender(5_000 * USDC);
    assert_eq!(f.pool.balance(&lender), 5_000 * USDC);
    assert_eq!(f.pool.total_supply(), 5_000 * USDC);
    assert_eq!(f.pool.symbol(), String::from_str(&f.env, "CURB"));
    assert_eq!(f.pool.decimals(), 7);

    let friend = Address::generate(&f.env);
    let to: MuxedAddress = friend.clone().into();
    f.pool.transfer(&lender, &to, &(1_000 * USDC));
    assert_eq!(f.pool.balance(&friend), 1_000 * USDC);
    assert_eq!(f.pool.withdraw(&friend, &(1_000 * USDC), &0), 1_000 * USDC);
}

#[test]
fn later_lenders_buy_in_at_the_current_share_price() {
    let f = Fixture::new();
    let first = f.lender(1_000_000 * USDC);
    let alice = f.holder();
    f.pool.exit(&alice, &(50_000 * SHARE), &0);
    let second = f.lender(1_000_000 * USDC);
    // The fee belongs to the first lender, so the second gets fewer shares.
    assert!(f.pool.balance(&second) < f.pool.balance(&first));
}

#[test]
fn withdrawals_wait_for_cash() {
    let f = Fixture::new();
    let lender = f.lender(100_000 * USDC);
    let alice = f.holder();
    f.pool.exit(&alice, &(60_000 * SHARE), &0);
    let shares = f.pool.balance(&lender);
    assert_eq!(
        f.pool.try_withdraw(&lender, &shares, &0),
        Err(Ok(Error::InsufficientLiquidity.into()))
    );
    assert_eq!(
        f.pool.try_withdraw(&lender, &(shares / 4), &(shares)),
        Err(Ok(Error::Slippage.into()))
    );
    f.pool.withdraw(&lender, &(shares / 4), &0);
}

#[test]
fn tiny_deposits_are_refused() {
    let f = Fixture::new();
    f.lender(1_000 * USDC);
    let alice = f.holder();
    f.pool.exit(&alice, &(100 * SHARE), &0);
    // Share price is now above 1, so one stroop buys no share.
    let dust = Address::generate(&f.env);
    f.usdc_sac.mint(&dust, &1);
    assert_eq!(
        f.pool.try_deposit(&dust, &1, &0),
        Err(Ok(Error::ZeroShares.into()))
    );
}

// ----------------------------------------------------------------- crank

#[test]
fn crank_is_permissionless() {
    let f = Fixture::new();
    f.lender(1_000_000 * USDC);
    let alice = f.holder();
    f.pool.exit(&alice, &(1_000 * SHARE), &0);
    f.at(MON_0900_EST - HOUR);
    f.publish(nav(413));
    f.at(MON_0900_EST + HOUR);
    // No signatures at all: the pool authorizes its own transfer to the desk.
    f.env.set_auths(&[]);
    let report = f.pool.crank();
    assert_eq!(report.submitted_shares, 1_000 * SHARE);
    f.at(TUE_0900_EST);
    assert_eq!(f.pool.crank().settled, 1);
}

#[test]
fn a_desk_short_of_cash_delays_but_does_not_break_the_crank() {
    let f = Fixture::new();
    f.lender(1_000_000 * USDC);
    let alice = f.holder();
    f.pool.exit(&alice, &(1_000 * SHARE), &0);
    f.at(MON_0900_EST - HOUR);
    f.publish(nav(413));
    f.at(MON_0900_EST + HOUR);
    f.pool.crank();

    // Drain the desk's cash.
    let reserve = f.desk.reserve();
    let sink = Address::generate(&f.env);
    f.usdc.transfer(&f.desk.address, &sink, &reserve);
    f.at(TUE_0900_EST);
    let report = f.pool.crank();
    assert_eq!(report.settled, 0);
    assert_eq!(f.pool.state().open_tickets, 1);

    f.usdc_sac.mint(&f.desk.address, &(10_000 * USDC));
    assert_eq!(f.pool.crank().settled, 1);
    assert_eq!(f.pool.state().in_flight, 0);
}

#[test]
fn crank_waits_for_a_nav_the_desk_will_strike_on() {
    let f = Fixture::new();
    f.lender(1_000_000 * USDC);
    let alice = f.holder();
    f.pool.exit(&alice, &(1_000 * SHARE), &0);
    // Five days on with no print, the desk refuses; the crank shrugs.
    f.at(MON_0900_EST + 2 * 86_400);
    assert_eq!(f.pool.crank().submitted_ticket, 0);
    f.publish(nav(413));
    assert_ne!(f.pool.crank().submitted_ticket, 0);
}

// ----------------------------------------------------------------- admin

#[test]
fn admin_bounds_are_enforced() {
    let f = Fixture::new();
    assert_eq!(
        f.pool.try_set_fee_curve(&FeeCurve {
            base_bps: MAX_BASE_BPS + 1,
            slope_bps: 0
        }),
        Err(Ok(Error::BadConfig.into()))
    );
    assert_eq!(
        f.pool.try_set_guard(&Guard {
            max_nav_age_secs: 0,
            max_nav_move_bps: 50
        }),
        Err(Ok(Error::BadConfig.into()))
    );
    f.pool.set_fee_curve(&FeeCurve {
        base_bps: 10,
        slope_bps: 50,
    });
    assert_eq!(f.pool.fee_curve().base_bps, 10);
}

#[test]
#[should_panic]
fn only_the_admin_can_pause() {
    let f = Fixture::new();
    f.env.set_auths(&[]);
    f.pool.set_paused(&true);
}

#[test]
fn state_reports_the_balance_sheet() {
    let f = Fixture::new();
    f.lender(1_000_000 * USDC);
    let alice = f.holder();
    let s0 = f.pool.state();
    assert_eq!(s0.utilization_bps, 0);
    assert_eq!(s0.fee_ppm_now, 400);
    f.pool.exit(&alice, &(100_000 * SHARE), &0);
    let s1 = f.pool.state();
    assert!(s1.utilization_bps > 1_000);
    assert!(s1.fee_ppm_now > 400);
    assert_eq!(s1.total_assets, s1.free_usdc + s1.held_value + s1.in_flight);
}

// --------------------------------------------------------------- pricing

mod pricing_props {
    use crate::pricing::*;
    use proptest::prelude::*;

    const SCALE: i128 = 100_000_000_000_000;

    fn curve() -> FeeCurve {
        FeeCurve {
            base_bps: 4,
            slope_bps: 30,
        }
    }

    #[test]
    fn fee_curve_endpoints() {
        assert_eq!(fee_ppm(&curve(), 0), 400);
        assert_eq!(fee_ppm(&curve(), 5_000), 1_150);
        assert_eq!(fee_ppm(&curve(), 10_000), 3_400);
        assert_eq!(fee_ppm(&curve(), 20_000), 3_400); // clamped
    }

    proptest! {
        #[test]
        fn fee_never_falls_as_utilization_rises(a in 0i128..=10_000, b in 0i128..=10_000) {
            let (lo, hi) = if a <= b { (a, b) } else { (b, a) };
            prop_assert!(fee_ppm(&curve(), lo) <= fee_ppm(&curve(), hi));
        }

        #[test]
        fn exits_never_pay_more_than_nav(
            shares in 1i128..1_000_000_000_000_000,
            nav in SCALE / 2..SCALE * 2,
            illiquid in 0i128..1_000_000_000_000_000,
            free in 0i128..1_000_000_000_000_000,
        ) {
            let total = illiquid + free;
            let m = exit_math(shares, nav, SCALE, illiquid, total, &curve()).unwrap();
            prop_assert_eq!(m.out + m.fee, m.gross);
            prop_assert!(m.fee >= 0 && m.out >= 0);
            prop_assert!(m.gross * SCALE <= shares * nav);
            prop_assert!(m.fee_ppm >= 400 && m.fee_ppm <= 3_400);
        }

        #[test]
        fn deposit_then_withdraw_never_profits(
            assets in 1i128..1_000_000_000_000_000,
            supply in 0i128..1_000_000_000_000_000,
            extra in 0i128..1_000_000_000_000,
        ) {
            // A pool at or above a share price of 1.
            let total = supply + extra;
            let minted = shares_for_deposit(assets, supply, total).unwrap();
            let back = assets_for_shares(minted, supply + minted, total + assets).unwrap();
            prop_assert!(back <= assets);
        }
    }
}
