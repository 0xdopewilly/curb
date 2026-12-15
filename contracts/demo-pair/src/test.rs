extern crate std;

use super::*;
use proptest::prelude::*;
use soroban_sdk::{
    testutils::Address as _,
    token::{StellarAssetClient, TokenClient},
    Address, Env,
};

const UNIT: i128 = 10_000_000; // 7 decimals

struct Fixture {
    env: Env,
    admin: Address,
    pair: ThinPairClient<'static>,
    fund: TokenClient<'static>,
    usdc: TokenClient<'static>,
    fund_sac: StellarAssetClient<'static>,
    usdc_sac: StellarAssetClient<'static>,
}

impl Fixture {
    /// A pair holding 10 shares and 10.40 USDC: spot 1.04.
    fn new() -> Fixture {
        let env = Env::default();
        env.mock_all_auths();
        let admin = Address::generate(&env);
        let fund = env.register_stellar_asset_contract_v2(Address::generate(&env));
        let usdc = env.register_stellar_asset_contract_v2(Address::generate(&env));
        let id = env.register(ThinPair, (&admin, fund.address(), usdc.address(), 30u32));
        let f = Fixture {
            pair: ThinPairClient::new(&env, &id),
            fund: TokenClient::new(&env, &fund.address()),
            usdc: TokenClient::new(&env, &usdc.address()),
            fund_sac: StellarAssetClient::new(&env, &fund.address()),
            usdc_sac: StellarAssetClient::new(&env, &usdc.address()),
            admin,
            env,
        };
        f.fund_sac.mint(&f.admin, &(1_000 * UNIT));
        f.usdc_sac.mint(&f.admin, &(1_000 * UNIT));
        f.pair.reset(&(10 * UNIT), &(104 * UNIT / 10));
        f
    }

    fn trader(&self, usdc: i128, shares: i128) -> Address {
        let t = Address::generate(&self.env);
        self.usdc_sac.mint(&t, &usdc);
        self.fund_sac.mint(&t, &shares);
        t
    }

    fn held(&self) -> Reserves {
        let id = self.pair.address.clone();
        Reserves {
            fund: self.fund.balance(&id),
            usdc: self.usdc.balance(&id),
        }
    }
}

#[test]
fn starts_at_the_seeded_price() {
    let f = Fixture::new();
    assert_eq!(f.pair.spot(), 104_000_000_000_000);
    assert_eq!(f.pair.decimals(), 14);
    assert_eq!(f.pair.reserves(), f.held());
}

/// The YieldBlox trade: about $95 moves the spot price a hundredfold.
#[test]
fn one_trade_moves_a_thin_market_a_hundredfold() {
    let f = Fixture::new();
    let t = f.trader(100 * UNIT, 0);
    let got = f.pair.buy(&t, &(95 * UNIT), &0);
    assert_eq!(f.fund.balance(&t), got);
    let spot = f.pair.spot();
    assert!(spot > 100 * 104_000_000_000_000, "spot {spot}");
    assert_eq!(f.pair.reserves(), f.held());
}

#[test]
fn quotes_match_trades_and_slippage_is_enforced() {
    let f = Fixture::new();
    let t = f.trader(10 * UNIT, 10 * UNIT);
    let q = f.pair.quote_sell(&UNIT);
    assert_eq!(
        f.pair.try_sell(&t, &UNIT, &(q + 1)),
        Err(Ok(Error::Slippage.into()))
    );
    assert_eq!(f.pair.sell(&t, &UNIT, &q), q);
    let q = f.pair.quote_buy(&UNIT);
    assert_eq!(
        f.pair.try_buy(&t, &UNIT, &(q + 1)),
        Err(Ok(Error::Slippage.into()))
    );
    assert_eq!(f.pair.buy(&t, &UNIT, &q), q);
}

#[test]
fn bad_trades_are_refused() {
    let f = Fixture::new();
    let t = f.trader(1_000 * UNIT, 1_000 * UNIT);
    assert_eq!(
        f.pair.try_buy(&t, &0, &0),
        Err(Ok(Error::NotPositive.into()))
    );
    assert_eq!(
        f.pair.try_sell(&t, &-1, &0),
        Err(Ok(Error::NotPositive.into()))
    );
    // One stroop in buys nothing out.
    assert_eq!(
        f.pair.try_sell(&t, &1, &0),
        Err(Ok(Error::NotPositive.into()))
    );
    assert_eq!(f.pair.try_quote_buy(&0), Err(Ok(Error::NotPositive.into())));
}

#[test]
fn shares_to_raise_is_the_least_that_raises_the_target() {
    let f = Fixture::new();
    for target in [1, 1_000, UNIT, 5 * UNIT, 10 * UNIT, 104 * UNIT / 10 - 1] {
        let s = f.pair.shares_to_raise(&target).unwrap();
        assert!(f.pair.quote_sell(&s) >= target, "target {target}");
        if s > 1 {
            assert!(
                f.pair
                    .try_quote_sell(&(s - 1))
                    .map_or(true, |r| r.unwrap() < target),
                "target {target}"
            );
        }
    }
    assert_eq!(f.pair.shares_to_raise(&(104 * UNIT / 10)), None);
    assert_eq!(f.pair.shares_to_raise(&0), None);
}

#[test]
fn reset_settles_both_ways_with_the_admin() {
    let f = Fixture::new();
    let t = f.trader(100 * UNIT, 0);
    f.pair.buy(&t, &(95 * UNIT), &0);
    let (af, au) = (f.fund.balance(&f.admin), f.usdc.balance(&f.admin));
    let r = f.pair.reserves();
    f.pair.reset(&(10 * UNIT), &(104 * UNIT / 10));
    assert_eq!(f.pair.spot(), 104_000_000_000_000);
    assert_eq!(f.pair.reserves(), f.held());
    // The admin paid in the missing shares and took out the extra USDC.
    assert_eq!(f.fund.balance(&f.admin), af - (10 * UNIT - r.fund));
    assert_eq!(f.usdc.balance(&f.admin), au + (r.usdc - 104 * UNIT / 10));
    assert_eq!(
        f.pair.try_reset(&0, &UNIT),
        Err(Ok(Error::NotPositive.into()))
    );
}

#[test]
fn only_the_admin_resets() {
    let f = Fixture::new();
    f.env.set_auths(&[]);
    assert!(f.pair.try_reset(&UNIT, &UNIT).is_err());
}

#[test]
fn fee_up_to_the_cap_is_accepted() {
    let env = Env::default();
    let a = Address::generate(&env);
    let id = env.register(ThinPair, (&a, &a, &a, MAX_FEE_BPS));
    assert_eq!(ThinPairClient::new(&env, &id).fee_bps(), MAX_FEE_BPS);
}

#[test]
#[should_panic(expected = "Error(Contract, #4)")]
fn fee_over_the_cap_is_refused() {
    let env = Env::default();
    let a = Address::generate(&env);
    env.register(ThinPair, (&a, &a, &a, MAX_FEE_BPS + 1));
}

/// How many SAC `transfer` events of zero `token` has emitted.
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
fn a_reset_moves_only_the_difference() {
    let f = Fixture::new();
    // Same shares, more USDC: only USDC moves, in.
    f.pair.reset(&(10 * UNIT), &(11 * UNIT));
    assert_eq!(zero_transfers(&f.env, &f.fund.address), 0);
    assert_eq!(zero_transfers(&f.env, &f.usdc.address), 0);
    // Same USDC, fewer shares: only shares move, out.
    f.pair.reset(&(9 * UNIT), &(11 * UNIT));
    assert_eq!(zero_transfers(&f.env, &f.fund.address), 0);
    assert_eq!(zero_transfers(&f.env, &f.usdc.address), 0);
    // Nothing to change: nothing moves.
    f.pair.reset(&(9 * UNIT), &(11 * UNIT));
    assert_eq!(zero_transfers(&f.env, &f.fund.address), 0);
    assert_eq!(zero_transfers(&f.env, &f.usdc.address), 0);
    assert_eq!(f.pair.reserves(), f.held());
}

#[test]
fn the_pair_keeps_itself_alive_for_sixty_days() {
    use soroban_sdk::testutils::{storage::Instance as _, Ledger as _};
    const DAY: u32 = 17_280; // ledgers
    let f = Fixture::new();
    let ttl = || {
        f.env
            .as_contract(&f.pair.address, || f.env.storage().instance().get_ttl())
    };
    assert_eq!(ttl(), 60 * DAY);
    f.env
        .ledger()
        .set_sequence_number(f.env.ledger().sequence() + 2 * DAY);
    assert_eq!(ttl(), 58 * DAY);
    let t = f.trader(UNIT, 0);
    f.pair.buy(&t, &UNIT, &0);
    assert_eq!(ttl(), 60 * DAY);
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(64))]

    /// Trades never lower the product of the reserves, and the books always
    /// match the balances.
    #[test]
    fn the_product_never_falls(trades in prop::collection::vec((any::<bool>(), 1i128..50 * UNIT), 1..12)) {
        let f = Fixture::new();
        let t = f.trader(10_000 * UNIT, 10_000 * UNIT);
        let mut k = 10 * UNIT * (104 * UNIT / 10);
        for (buy, amount) in trades {
            let r = if buy { f.pair.try_buy(&t, &amount, &0) } else { f.pair.try_sell(&t, &amount, &0) };
            let _ = r;
            let now = f.pair.reserves();
            prop_assert_eq!(&now, &f.held());
            prop_assert!(now.fund > 0 && now.usdc > 0);
            prop_assert!(now.fund * now.usdc >= k);
            k = now.fund * now.usdc;
        }
    }
}
