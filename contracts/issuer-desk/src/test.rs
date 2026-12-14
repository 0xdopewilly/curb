extern crate std;

mod vectors;

use super::*;
use curb_nav_feed::{NavFeed, NavFeedClient};
use soroban_sdk::{
    testutils::{Address as _, IssuerFlags, Ledger},
    token::{StellarAssetClient, TokenClient},
    Address, Env,
};

const ONE: i128 = 100_000_000_000_000; // 1.0 at 14 decimals
const SHARE: i128 = 10_000_000; // one share, 7 decimals
const EST: i64 = -5 * 3_600;
const MON_0000_UTC: u64 = 1_797_206_400; // Monday 2026-12-14
const MON_0900_EST: u64 = 1_797_256_800;
const MON_1600_EST: u64 = 1_797_282_000;
const FRI_1559_EST: u64 = 1_797_627_540;
const FRI_1600_EST: u64 = 1_797_627_600;
const SAT_0215_EST: u64 = 1_797_664_500;
const NEXT_MON_0900_EST: u64 = 1_797_861_600;

fn us_fund_hours() -> Schedule {
    Schedule::Weekly(WeeklyWindow {
        utc_offset_secs: EST,
        open_secs: 9 * 3_600,
        close_secs: 16 * 3_600,
    })
}

// ------------------------------------------------------------------ calendar

#[test]
fn weekly_window_follows_business_days() {
    let s = us_fund_hours();
    assert!(!s.is_open(MON_0000_UTC));
    assert!(s.is_open(MON_0900_EST));
    assert!(!s.is_open(MON_1600_EST));
    assert!(s.is_open(FRI_1559_EST));
    assert!(!s.is_open(FRI_1600_EST));
    assert!(!s.is_open(SAT_0215_EST));

    // Before Monday's open: Monday's window.
    let w = s.window(MON_0000_UTC);
    assert_eq!(w.opens_at, MON_0900_EST);
    assert_eq!(w.closes_at, MON_1600_EST);
    // Inside the window: that same window.
    assert_eq!(s.window(MON_0900_EST + 60).opens_at, MON_0900_EST);
    // Friday after close and over the weekend: Monday's window.
    assert_eq!(s.window(FRI_1600_EST).opens_at, NEXT_MON_0900_EST);
    assert_eq!(s.window(SAT_0215_EST).opens_at, NEXT_MON_0900_EST);
}

#[test]
fn weekly_settlement_is_next_business_day() {
    let s = us_fund_hours();
    // Monday request settles Tuesday at open.
    assert_eq!(s.settles_at(MON_0900_EST + 600), MON_0900_EST + 86_400);
    // Friday request settles Monday at open.
    assert_eq!(s.settles_at(FRI_1559_EST), NEXT_MON_0900_EST);
}

#[test]
fn rapid_window_cycles() {
    let s = Schedule::Rapid(RapidWindow {
        period_secs: 600,
        open_secs: 120,
        settle_secs: 300,
    });
    assert!(s.is_open(6_000));
    assert!(s.is_open(6_119));
    assert!(!s.is_open(6_120));
    assert_eq!(
        s.window(6_200),
        Window {
            opens_at: 6_600,
            closes_at: 6_720
        }
    );
    assert_eq!(s.settles_at(6_050), 6_350);
}

#[test]
fn rejects_bad_schedules() {
    let backwards = Schedule::Weekly(WeeklyWindow {
        utc_offset_secs: 0,
        open_secs: 10,
        close_secs: 10,
    });
    let zero = Schedule::Rapid(RapidWindow {
        period_secs: 0,
        open_secs: 0,
        settle_secs: 0,
    });
    assert!(!backwards.is_valid());
    assert!(!zero.is_valid());
    assert!(us_fund_hours().is_valid());
}

// --------------------------------------------------------------------- desk

struct Setup {
    env: Env,
    desk: IssuerDeskClient<'static>,
    feed: NavFeedClient<'static>,
    fund: TokenClient<'static>,
    fund_sac: StellarAssetClient<'static>,
    usdc: TokenClient<'static>,
    usdc_sac: StellarAssetClient<'static>,
}

fn setup() -> Setup {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(MON_0900_EST + 3_600);

    let admin = Address::generate(&env);
    let issuer = Address::generate(&env);
    let fund_sac = env.register_stellar_asset_contract_v2(issuer.clone());
    fund_sac.issuer().set_flag(IssuerFlags::RequiredFlag);
    fund_sac.issuer().set_flag(IssuerFlags::RevocableFlag);
    let usdc_sac = env.register_stellar_asset_contract_v2(Address::generate(&env));

    let feed_id = env.register(
        NavFeed,
        (
            admin.clone(),
            admin.clone(),
            Asset::Stellar(usdc_sac.address()),
            Asset::Stellar(fund_sac.address()),
            14u32,
            86_400u32,
            1_000u32,
        ),
    );
    let feed = NavFeedClient::new(&env, &feed_id);
    feed.publish(&(ONE + ONE / 25), &(MON_0900_EST - 3_600)); // NAV 1.04

    let desk_id = env.register(
        IssuerDesk,
        (
            admin.clone(),
            fund_sac.address(),
            usdc_sac.address(),
            feed_id,
            us_fund_hours(),
            4 * 86_400u64,
            FaucetConfig {
                amount: 1_000 * SHARE,
                cooldown_secs: 86_400,
            },
        ),
    );
    // Hand the fund token to the desk, as the issuer does at deployment.
    StellarAssetClient::new(&env, &fund_sac.address()).set_admin(&desk_id);

    Setup {
        desk: IssuerDeskClient::new(&env, &desk_id),
        feed,
        fund: TokenClient::new(&env, &fund_sac.address()),
        fund_sac: StellarAssetClient::new(&env, &fund_sac.address()),
        usdc: TokenClient::new(&env, &usdc_sac.address()),
        usdc_sac: StellarAssetClient::new(&env, &usdc_sac.address()),
        env,
    }
}

fn set_time(env: &Env, t: u64) {
    env.ledger().set_timestamp(t);
}

#[test]
fn fund_is_allowlisted() {
    let s = setup();
    let alice = Address::generate(&s.env);
    let bob = Address::generate(&s.env);
    s.desk.approve(&alice);
    s.fund_sac.mint(&alice, &(10 * SHARE));
    // Bob was never approved, so he cannot receive shares.
    assert!(s.fund.try_transfer(&alice, &bob, &SHARE).is_err());
    s.desk.approve(&bob);
    s.fund.transfer(&alice, &bob, &SHARE);
    assert_eq!(s.fund.balance(&bob), SHARE);
}

#[test]
fn faucet_approves_and_drips_once_per_cooldown() {
    let s = setup();
    let alice = Address::generate(&s.env);
    assert!(!s.fund_sac.authorized(&alice));
    assert_eq!(s.desk.faucet(&alice), 1_000 * SHARE);
    assert!(s.fund_sac.authorized(&alice));
    assert_eq!(s.fund.balance(&alice), 1_000 * SHARE);
    assert_eq!(
        s.desk.try_faucet(&alice),
        Err(Ok(Error::FaucetCooldown.into()))
    );
    set_time(&s.env, s.env.ledger().timestamp() + 86_400);
    s.desk.faucet(&alice);
    assert_eq!(s.fund.balance(&alice), 2_000 * SHARE);

    s.desk.set_faucet(&FaucetConfig {
        amount: 0,
        cooldown_secs: 0,
    });
    assert_eq!(
        s.desk.try_faucet(&Address::generate(&s.env)),
        Err(Ok(Error::FaucetOff.into()))
    );
}

#[test]
fn redemption_cycle() {
    let s = setup();
    let alice = Address::generate(&s.env);
    s.desk.faucet(&alice);

    let ticket = s.desk.request_redemption(&alice, &(100 * SHARE));
    assert_eq!(ticket.id, 1);
    assert_eq!(ticket.nav, ONE + ONE / 25);
    assert_eq!(ticket.payout, 104 * SHARE); // 100 shares at 1.04
    assert_eq!(ticket.settles_at, MON_0900_EST + 86_400);
    assert_eq!(s.fund.balance(&alice), 900 * SHARE);
    assert_eq!(s.fund.balance(&s.desk.address), 0); // burned
    assert_eq!(s.desk.next_id(), 2);

    assert_eq!(
        s.desk.try_claim(&ticket.id),
        Err(Ok(Error::NotSettled.into()))
    );
    set_time(&s.env, ticket.settles_at);
    assert_eq!(
        s.desk.try_claim(&ticket.id),
        Err(Ok(Error::ReserveShort.into()))
    );
    s.usdc_sac.mint(&s.desk.address, &(1_000 * SHARE));
    assert_eq!(s.desk.reserve(), 1_000 * SHARE);
    assert_eq!(s.desk.claim(&ticket.id), 104 * SHARE);
    assert_eq!(s.usdc.balance(&alice), 104 * SHARE);
    assert!(s.desk.ticket(&ticket.id).unwrap().claimed);
    assert_eq!(
        s.desk.try_claim(&ticket.id),
        Err(Ok(Error::AlreadyClaimed.into()))
    );
}

#[test]
fn claim_needs_the_owner() {
    let s = setup();
    let alice = Address::generate(&s.env);
    s.desk.faucet(&alice);
    let ticket = s.desk.request_redemption(&alice, &SHARE);
    s.usdc_sac.mint(&s.desk.address, &(10 * SHARE));
    set_time(&s.env, ticket.settles_at);
    s.desk.claim(&ticket.id);
    let auths = s.env.auths();
    assert_eq!(auths[0].0, alice);
}

#[test]
fn closed_window_refuses_requests() {
    let s = setup();
    let alice = Address::generate(&s.env);
    s.desk.faucet(&alice);
    set_time(&s.env, SAT_0215_EST);
    assert!(!s.desk.is_open(&SAT_0215_EST));
    assert_eq!(
        s.desk.try_request_redemption(&alice, &SHARE),
        Err(Ok(Error::WindowClosed.into()))
    );
    assert_eq!(s.desk.window(&SAT_0215_EST).opens_at, NEXT_MON_0900_EST);
}

#[test]
fn stale_nav_refuses_requests() {
    let s = setup();
    let alice = Address::generate(&s.env);
    s.desk.faucet(&alice);
    // Five days on, Monday's print is too old to strike on.
    set_time(&s.env, NEXT_MON_0900_EST + 3_600);
    assert_eq!(
        s.desk.try_request_redemption(&alice, &SHARE),
        Err(Ok(Error::StaleNav.into()))
    );
    s.feed.publish(&ONE, &NEXT_MON_0900_EST);
    s.desk.request_redemption(&alice, &SHARE);
}

#[test]
fn rejects_non_positive_requests() {
    let s = setup();
    let alice = Address::generate(&s.env);
    assert_eq!(
        s.desk.try_request_redemption(&alice, &0),
        Err(Ok(Error::NotPositive.into()))
    );
}
