extern crate std;

use super::*;
use soroban_sdk::{
    symbol_short,
    testutils::{Address as _, Ledger},
    Address, Env,
};

const ONE: i128 = 100_000_000_000_000; // 1.0 at 14 decimals
const DAY: u64 = 86_400;

struct Setup {
    env: Env,
    feed: NavFeedClient<'static>,
    fund: Asset,
    publisher: Address,
}

fn setup() -> Setup {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(1_800_000_000);
    let admin = Address::generate(&env);
    let publisher = Address::generate(&env);
    let usdc = Asset::Stellar(Address::generate(&env));
    let fund = Asset::Stellar(Address::generate(&env));
    let id = env.register(
        NavFeed,
        (
            admin,
            publisher.clone(),
            usdc,
            fund.clone(),
            14u32,
            86_400u32,
            1_000u32,
        ),
    );
    let feed = NavFeedClient::new(&env, &id);
    Setup {
        env,
        feed,
        fund,
        publisher,
    }
}

fn now(env: &Env) -> u64 {
    env.ledger().timestamp()
}

fn advance(env: &Env, secs: u64) {
    env.ledger().set_timestamp(now(env) + secs);
}

#[test]
fn empty_feed_has_no_price() {
    let s = setup();
    assert_eq!(s.feed.lastprice(&s.fund), None);
    assert_eq!(s.feed.prices(&s.fund, &5), None);
    assert_eq!(s.feed.price(&s.fund, &now(&s.env)), None);
    assert_eq!(s.feed.decimals(), 14);
    assert_eq!(s.feed.resolution(), 86_400);
    assert_eq!(s.feed.assets().len(), 1);
}

#[test]
fn publishes_and_serves_sep40() {
    let s = setup();
    let t0 = now(&s.env);
    s.feed.publish(&ONE, &t0);
    advance(&s.env, DAY);
    let t1 = now(&s.env);
    s.feed.publish(&(ONE + ONE / 10_000), &t1);

    assert_eq!(
        s.feed.lastprice(&s.fund),
        Some(PriceData {
            price: ONE + ONE / 10_000,
            timestamp: t1
        })
    );
    let history = s.feed.prices(&s.fund, &10).unwrap();
    assert_eq!(history.len(), 2);
    assert_eq!(history.get(0).unwrap().timestamp, t1);
    assert_eq!(history.get(1).unwrap().timestamp, t0);

    // A print holds until the next one replaces it.
    assert_eq!(s.feed.price(&s.fund, &(t0 - 1)), None);
    assert_eq!(s.feed.price(&s.fund, &t0).unwrap().price, ONE);
    assert_eq!(s.feed.price(&s.fund, &(t1 - 1)).unwrap().price, ONE);
    assert_eq!(s.feed.price(&s.fund, &(t1 + 5)).unwrap().timestamp, t1);
    assert_eq!(s.feed.count(), 2);
}

#[test]
fn other_assets_are_unpriced() {
    let s = setup();
    s.feed.publish(&ONE, &now(&s.env));
    let other = Asset::Other(symbol_short!("XLM"));
    assert_eq!(s.feed.lastprice(&other), None);
    assert_eq!(s.feed.prices(&other, &1), None);
    assert_eq!(s.feed.price(&other, &now(&s.env)), None);
}

#[test]
fn binary_search_over_many_prints() {
    let s = setup();
    let start = now(&s.env);
    for i in 0..20u64 {
        s.feed.publish(&(ONE + i as i128), &now(&s.env));
        advance(&s.env, 3_600);
    }
    for i in 0..20u64 {
        let at = start + i * 3_600 + 1_800;
        assert_eq!(s.feed.price(&s.fund, &at).unwrap().price, ONE + i as i128);
    }
}

#[test]
fn rejects_impossible_prints() {
    let s = setup();
    let t = now(&s.env);
    assert_eq!(
        s.feed.try_publish(&0, &t),
        Err(Ok(Error::NotPositive.into()))
    );
    assert_eq!(
        s.feed.try_publish(&ONE, &(t + 1)),
        Err(Ok(Error::FromTheFuture.into()))
    );
    s.feed.publish(&ONE, &t);
    assert_eq!(
        s.feed.try_publish(&ONE, &t),
        Err(Ok(Error::NotNewer.into()))
    );
    advance(&s.env, DAY);
    // 10.01% step against a 10% ceiling.
    assert_eq!(
        s.feed.try_publish(&(ONE + ONE / 1_000 * 101), &now(&s.env)),
        Err(Ok(Error::StepTooLarge.into()))
    );
    // Exactly 10% is allowed.
    s.feed.publish(&(ONE - ONE / 10), &now(&s.env));
}

#[test]
fn only_the_publisher_can_print() {
    let s = setup();
    s.feed.publish(&ONE, &now(&s.env));
    let auths = s.env.auths();
    assert_eq!(auths.len(), 1);
    assert_eq!(auths[0].0, s.publisher);
}

#[test]
#[should_panic]
fn unauthorized_print_fails() {
    let s = setup();
    s.env.set_auths(&[]);
    s.feed.publish(&ONE, &now(&s.env));
}

#[test]
fn prices_is_capped() {
    let s = setup();
    for _ in 0..(MAX_RECORDS + 3) {
        s.feed.publish(&ONE, &now(&s.env));
        advance(&s.env, 60);
    }
    assert_eq!(s.feed.prices(&s.fund, &1_000).unwrap().len(), MAX_RECORDS);
}

#[test]
fn max_step_bounds_are_inclusive() {
    let s = setup();
    assert!(s.feed.try_set_max_step_bps(&0).is_err());
    s.feed.set_max_step_bps(&STEP_CEILING_BPS);
    assert_eq!(s.feed.max_step_bps(), STEP_CEILING_BPS);
    assert!(s
        .feed
        .try_set_max_step_bps(&(STEP_CEILING_BPS + 1))
        .is_err());
}

/// The feed keeps itself and its prints on the ledger for 60 days.
#[test]
fn the_feed_keeps_itself_alive_for_sixty_days() {
    use soroban_sdk::testutils::storage::{Instance as _, Persistent as _};
    let s = setup();
    s.feed.publish(&ONE, &now(&s.env));
    let (instance, record) = s.env.as_contract(&s.feed.address, || {
        let storage = s.env.storage();
        (
            storage.instance().get_ttl(),
            storage.persistent().get_ttl(&DataKey::Record(0)),
        )
    });
    assert_eq!(instance, TTL_EXTEND_TO);
    assert_eq!(record, TTL_EXTEND_TO);
}
