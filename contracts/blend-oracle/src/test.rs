extern crate std;

use super::*;
use curb_nav_feed::{NavFeed, NavFeedClient};
use soroban_sdk::{
    symbol_short,
    testutils::{storage::Instance as _, Address as _, Ledger},
    Address, Env,
};

const ONE: i128 = 100_000_000_000_000; // 1.0 at 14 decimals
const DAY: u64 = 86_400;

struct Setup {
    env: Env,
    feed: NavFeedClient<'static>,
    oracle: BlendOracleClient<'static>,
    usdc: Asset,
    fund: Asset,
}

fn setup() -> Setup {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(1_800_000_000);
    let usdc = Asset::Stellar(Address::generate(&env));
    let fund = Asset::Stellar(Address::generate(&env));
    let publisher = Address::generate(&env);
    let feed_id = env.register(
        NavFeed,
        (
            Address::generate(&env),
            publisher,
            usdc.clone(),
            fund.clone(),
            14u32,
            86_400u32,
            1_000u32,
        ),
    );
    let oracle_id = env.register(BlendOracle, (feed_id.clone(),));
    Setup {
        feed: NavFeedClient::new(&env, &feed_id),
        oracle: BlendOracleClient::new(&env, &oracle_id),
        env,
        usdc,
        fund,
    }
}

impl Setup {
    fn now(&self) -> u64 {
        self.env.ledger().timestamp()
    }

    fn advance(&self, secs: u64) {
        self.env.ledger().set_timestamp(self.now() + secs);
    }

    fn publish(&self, price: i128) {
        self.feed.publish(&price, &self.now());
    }
}

#[test]
fn it_reads_the_feed_it_was_given() {
    let s = setup();
    assert_eq!(s.oracle.feed(), s.feed.address);
}

#[test]
fn the_fund_is_priced_at_the_feeds_latest_nav() {
    let s = setup();
    s.publish(ONE + ONE / 100);
    assert_eq!(s.oracle.lastprice(&s.fund), s.feed.lastprice(&s.fund));
    assert_eq!(s.oracle.lastprice(&s.fund).unwrap().price, ONE + ONE / 100);

    // A new print reaches the pool in the same ledger: nothing is cached.
    s.advance(DAY);
    s.publish(ONE + ONE / 50);
    let last = s.oracle.lastprice(&s.fund).unwrap();
    assert_eq!(last.price, ONE + ONE / 50);
    assert_eq!(last.timestamp, s.now());
}

#[test]
fn an_unpublished_fund_has_no_price() {
    let s = setup();
    assert_eq!(s.oracle.lastprice(&s.fund), None);
    assert_eq!(s.oracle.price(&s.fund, &s.now()), None);
    assert_eq!(s.oracle.prices(&s.fund, &3), None);
}

#[test]
fn usdc_is_worth_exactly_one_now() {
    let s = setup();
    let at = |t: u64| PriceData {
        price: ONE,
        timestamp: t,
    };
    assert_eq!(s.oracle.lastprice(&s.usdc), Some(at(s.now())));

    // Dated by the ledger, so a Blend pool never finds it stale.
    s.advance(3 * DAY);
    assert_eq!(s.oracle.lastprice(&s.usdc), Some(at(s.now())));
}

#[test]
fn usdc_history_is_one_at_any_time_up_to_now() {
    let s = setup();
    let earlier = s.now() - DAY;
    let later = s.now() + DAY;
    assert_eq!(
        s.oracle.price(&s.usdc, &earlier),
        Some(PriceData {
            price: ONE,
            timestamp: earlier
        })
    );
    assert_eq!(
        s.oracle.price(&s.usdc, &later),
        Some(PriceData {
            price: ONE,
            timestamp: s.now()
        })
    );
    assert_eq!(
        s.oracle.prices(&s.usdc, &5),
        Some(soroban_sdk::vec![
            &s.env,
            PriceData {
                price: ONE,
                timestamp: s.now()
            }
        ])
    );
    assert_eq!(s.oracle.prices(&s.usdc, &0), None);
}

#[test]
fn the_fund_history_passes_straight_through() {
    let s = setup();
    s.publish(ONE);
    let first = s.now();
    s.advance(DAY);
    s.publish(ONE + ONE / 100);

    assert_eq!(
        s.oracle.price(&s.fund, &first),
        s.feed.price(&s.fund, &first)
    );
    assert_eq!(s.oracle.price(&s.fund, &first).unwrap().price, ONE);
    assert_eq!(s.oracle.price(&s.fund, &(first - 1)), None);
    assert_eq!(s.oracle.prices(&s.fund, &2), s.feed.prices(&s.fund, &2));
    assert_eq!(s.oracle.prices(&s.fund, &2).unwrap().len(), 2);
}

#[test]
fn anything_else_has_no_price() {
    let s = setup();
    s.publish(ONE);
    let other = Asset::Stellar(Address::generate(&s.env));
    let symbol = Asset::Other(symbol_short!("USD"));
    for asset in [other, symbol] {
        assert_eq!(s.oracle.lastprice(&asset), None);
        assert_eq!(s.oracle.price(&asset, &s.now()), None);
        assert_eq!(s.oracle.prices(&asset, &1), None);
    }
}

#[test]
fn it_describes_itself_as_the_feed_does() {
    let s = setup();
    assert_eq!(s.oracle.base(), s.usdc);
    assert_eq!(
        s.oracle.assets(),
        soroban_sdk::vec![&s.env, s.usdc.clone(), s.fund.clone()]
    );
    assert_eq!(s.oracle.decimals(), 14);
    assert_eq!(s.oracle.resolution(), 86_400);
}

#[test]
fn one_follows_the_feeds_decimals() {
    let env = Env::default();
    env.mock_all_auths();
    let usdc = Asset::Stellar(Address::generate(&env));
    let fund = Asset::Stellar(Address::generate(&env));
    let feed = env.register(
        NavFeed,
        (
            Address::generate(&env),
            Address::generate(&env),
            usdc.clone(),
            fund,
            7u32,
            3_600u32,
            1_000u32,
        ),
    );
    let oracle = BlendOracleClient::new(&env, &env.register(BlendOracle, (feed,)));
    assert_eq!(oracle.lastprice(&usdc).unwrap().price, 10_000_000);
    assert_eq!(oracle.decimals(), 7);
    assert_eq!(oracle.resolution(), 3_600);
}

#[test]
fn every_blend_read_keeps_it_alive_for_sixty_days() {
    const LEDGERS: u32 = 17_280;
    let s = setup();
    let ttl = || {
        s.env
            .as_contract(&s.oracle.address, || s.env.storage().instance().get_ttl())
    };
    assert_eq!(ttl(), 60 * LEDGERS);
    s.env
        .ledger()
        .set_sequence_number(s.env.ledger().sequence() + 2 * LEDGERS);
    assert_eq!(ttl(), 58 * LEDGERS);
    s.oracle.lastprice(&s.usdc);
    assert_eq!(ttl(), 60 * LEDGERS);
}
