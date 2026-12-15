//! Hardening tests.
//!
//! * Who signs what: every call needs exactly the signature it should, and
//!   every privileged call across the pool, the NAV feed and the desk refuses
//!   a stranger.
//! * The NAV guard, checked against a three-line model of its rule.
//! * The books under a moving NAV: they add up, they match the desk, exits
//!   never cost lenders, and a wind-down lets every lender out.
//! * Donations to an empty pool never pay the donor, and a depositor who
//!   sends the app's slippage limit loses at most that limit.
//! * Every limit holds at its exact value, not only past it. Mutation
//!   testing (.github/workflows/mutants.yml) found these were untested.

use super::*;
use proptest::prelude::*;
use soroban_sdk::{
    testutils::{MockAuth, MockAuthInvoke},
    BytesN, IntoVal, Val,
};

fn signers(f: &Fixture) -> std::vec::Vec<Address> {
    f.env.auths().into_iter().map(|(a, _)| a).collect()
}

/// The last call was signed by `who` and nobody else.
#[track_caller]
fn signed_only_by(f: &Fixture, who: &Address, call: &str) {
    assert_eq!(signers(f), std::slice::from_ref(who), "{call}");
}

#[test]
fn each_call_needs_exactly_the_right_signature() {
    let f = Fixture::new();
    let lender = Address::generate(&f.env);
    f.usdc_sac.mint(&lender, &(1_000_000 * USDC));
    let alice = f.holder();
    signed_only_by(&f, &alice, "desk.faucet");

    f.pool.deposit(&lender, &(1_000_000 * USDC), &0);
    signed_only_by(&f, &lender, "deposit");
    f.pool.exit(&alice, &(1_000 * SHARE), &0);
    signed_only_by(&f, &alice, "exit");
    f.pool.withdraw(&lender, &(1_000 * USDC), &0);
    signed_only_by(&f, &lender, "withdraw");
    f.pool.transfer(&lender, &alice, &(10 * USDC));
    signed_only_by(&f, &lender, "pool share transfer");

    f.at(MON_0900_EST + HOUR);
    f.publish(nav(413));
    signed_only_by(&f, &f.admin, "feed.publish");
    // The crank needs no account at all: the pool authorizes its own
    // transfer of fund shares to the desk.
    let report = f.pool.crank();
    assert!(report.submitted_ticket > 0);
    assert!(signers(&f).is_empty(), "crank");

    f.pool.acknowledge_nav(&f.now());
    signed_only_by(&f, &f.admin, "acknowledge_nav");
    f.pool.set_paused(&true);
    signed_only_by(&f, &f.admin, "set_paused");
    f.pool.set_fee_curve(&FeeCurve {
        base_bps: 5,
        slope_bps: 30,
    });
    signed_only_by(&f, &f.admin, "set_fee_curve");
    f.pool.set_guard(&Guard {
        max_nav_age_secs: 26 * HOUR,
        max_nav_move_bps: 60,
    });
    signed_only_by(&f, &f.admin, "set_guard");
    f.desk.approve(&lender);
    signed_only_by(&f, &f.admin, "desk.approve");
}

/// The pool keeps itself on the ledger: a state-changing call tops its
/// instance up to 60 days, and once a day has gone by the next call tops it
/// up again.
#[test]
fn the_pool_keeps_itself_alive_for_sixty_days() {
    use soroban_sdk::testutils::storage::Instance as _;
    const DAY: u32 = 17_280; // ledgers
    let f = Fixture::new();
    let ttl = || {
        f.env
            .as_contract(&f.pool.address, || f.env.storage().instance().get_ttl())
    };
    let lender = f.lender(1_000 * USDC);
    assert_eq!(ttl(), 60 * DAY);

    f.env
        .ledger()
        .set_sequence_number(f.env.ledger().sequence() + 2 * DAY);
    assert_eq!(ttl(), 58 * DAY);
    f.pool.withdraw(&lender, &(10 * USDC), &0);
    assert_eq!(ttl(), 60 * DAY);
}

/// Calls `$try_call` signed by `$who` only, for `$contract.$name($args)`.
macro_rules! signed_by {
    ($f:expr, $who:expr, $contract:expr, $name:literal, $args:expr, $try_call:expr) => {{
        let args: soroban_sdk::Vec<Val> = $args.into_val(&$f.env);
        $f.env.mock_auths(&[MockAuth {
            address: $who,
            invoke: &MockAuthInvoke {
                contract: $contract,
                fn_name: $name,
                args,
                sub_invokes: &[],
            },
        }]);
        $try_call
    }};
}

/// For each privileged call: a stranger is refused, and the same call with
/// the same arguments goes through when the right key signs. Setting the
/// admin to itself keeps the fixture intact.
#[test]
fn strangers_are_refused_everywhere() {
    let f = Fixture::new();
    let x = Address::generate(&f.env);
    let a = f.admin.clone();
    let (pool, feed, desk) = (
        f.pool.address.clone(),
        f.feed.address.clone(),
        f.desk.address.clone(),
    );
    let printed = FRI_1800_EST;
    let fee = FeeCurve {
        base_bps: 5,
        slope_bps: 30,
    };
    let guard = Guard {
        max_nav_age_secs: 26 * HOUR,
        max_nav_move_bps: 60,
    };
    let schedule: Schedule = f.desk.schedule();
    let faucet = f.desk.faucet_config();
    let hash = BytesN::from_array(&f.env, &[7; 32]);
    let price = nav(413);
    let at = f.now();

    macro_rules! both {
        ($contract:expr, $name:literal, $args:expr, $call:expr) => {{
            assert!(
                signed_by!(f, &x, &$contract, $name, $args, $call).is_err(),
                "{} accepted a stranger",
                $name
            );
            assert!(
                signed_by!(f, &a, &$contract, $name, $args, $call).is_ok(),
                "{} refused its admin",
                $name
            );
        }};
    }

    both!(
        pool,
        "acknowledge_nav",
        (printed,),
        f.pool.try_acknowledge_nav(&printed)
    );
    both!(pool, "set_paused", (false,), f.pool.try_set_paused(&false));
    both!(
        pool,
        "set_fee_curve",
        (fee.clone(),),
        f.pool.try_set_fee_curve(&fee)
    );
    both!(
        pool,
        "set_guard",
        (guard.clone(),),
        f.pool.try_set_guard(&guard)
    );
    both!(pool, "set_admin", (a.clone(),), f.pool.try_set_admin(&a));

    both!(
        feed,
        "publish",
        (price, at),
        f.feed.try_publish(&price, &at)
    );
    both!(
        feed,
        "set_publisher",
        (a.clone(),),
        f.feed.try_set_publisher(&a)
    );
    both!(
        feed,
        "set_max_step_bps",
        (1_000u32,),
        f.feed.try_set_max_step_bps(&1_000)
    );
    both!(feed, "set_admin", (a.clone(),), f.feed.try_set_admin(&a));

    both!(desk, "approve", (x.clone(),), f.desk.try_approve(&x));
    both!(
        desk,
        "set_schedule",
        (schedule.clone(),),
        f.desk.try_set_schedule(&schedule)
    );
    both!(
        desk,
        "set_faucet",
        (faucet.clone(),),
        f.desk.try_set_faucet(&faucet)
    );
    both!(desk, "set_admin", (a.clone(),), f.desk.try_set_admin(&a));

    // Upgrades: a stranger is refused before the hash is even looked at.
    // (costs.rs upgrades for real, with the admin, on the Wasm build.)
    for (contract, name) in [(&pool, "pool"), (&feed, "feed"), (&desk, "desk")] {
        let refused = signed_by!(f, &x, contract, "upgrade", (hash.clone(),), {
            match name {
                "pool" => f.pool.try_upgrade(&hash).is_err(),
                "feed" => f.feed.try_upgrade(&hash).is_err(),
                _ => f.desk.try_upgrade(&hash).is_err(),
            }
        });
        assert!(refused, "{name}.upgrade accepted a stranger");
    }
}

// ------------------------------------------------------------- NAV guard

#[derive(Clone, Debug)]
enum Step {
    /// A new print `after` minutes on, `move_bps` from the last.
    Print {
        after: u64,
        move_bps: i128,
    },
    /// The admin acknowledges the latest print.
    Ack,
    Wait {
        minutes: u64,
    },
}

fn step() -> impl Strategy<Value = Step> {
    prop_oneof![
        3 => (1u64..1_800, -300i128..=300).prop_map(|(after, move_bps)| Step::Print { after, move_bps }),
        1 => Just(Step::Ack),
        2 => (1u64..900).prop_map(|minutes| Step::Wait { minutes }),
    ]
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(48))]

    /// Exits go if and only if the latest print is at most 26 hours old and
    /// either moved at most 50 bps from the one before or was acknowledged.
    #[test]
    fn the_guard_follows_its_rule(steps in prop::collection::vec(step(), 1..40)) {
        let f = Fixture::new();
        f.lender(10_000_000 * USDC);
        let holder = f.holder();
        let guard = f.pool.guard();
        let mut prints = std::vec![(FRI_1800_EST, nav(412))];
        let mut acked: Option<u64> = None;

        for s in steps {
            match s {
                Step::Print { after, move_bps } => {
                    f.at(f.now() + after * 60);
                    let last = prints.last().unwrap().1;
                    let next = last + last * move_bps / 10_000;
                    f.publish(next);
                    prints.push((f.now(), next));
                }
                Step::Ack => {
                    let ts = prints.last().unwrap().0;
                    f.pool.acknowledge_nav(&ts);
                    acked = Some(ts);
                }
                Step::Wait { minutes } => f.at(f.now() + minutes * 60),
            }

            // The model.
            let (ts, price) = *prints.last().unwrap();
            let moved = match prints.len() {
                1 => 0,
                n => crate::pricing::move_bps(prints[n - 2].1, price).unwrap(),
            };
            let fresh = f.now() - ts <= guard.max_nav_age_secs;
            let calm = moved <= i128::from(guard.max_nav_move_bps) || acked == Some(ts);
            let want = if !fresh {
                Verdict::Stale
            } else if !calm {
                Verdict::Moved
            } else {
                Verdict::Go
            };

            prop_assert_eq!(f.pool.preflight().verdict, want);
            let went = f.pool.try_exit(&holder, &(10 * SHARE), &0).is_ok();
            prop_assert_eq!(went, want == Verdict::Go);
        }
    }
}

// ------------------------------------------------- books under a moving NAV

#[derive(Clone, Debug)]
enum Op {
    Deposit {
        lender: usize,
        thousands: i128,
    },
    Withdraw {
        lender: usize,
        percent: i128,
    },
    Exit {
        thousands: i128,
    },
    /// Time passes and the fund prints a new NAV, up to 40 bps either way.
    Print {
        hours: u64,
        move_bps: i128,
    },
    Crank,
    /// Someone sends USDC straight to the pool.
    Donate {
        usdc: i128,
    },
}

fn op() -> impl Strategy<Value = Op> {
    prop_oneof![
        (0usize..3, 1i128..400).prop_map(|(lender, thousands)| Op::Deposit { lender, thousands }),
        (0usize..3, 1i128..=100).prop_map(|(lender, percent)| Op::Withdraw { lender, percent }),
        (1i128..150).prop_map(|thousands| Op::Exit { thousands }),
        (1u64..30, -40i128..=40).prop_map(|(hours, move_bps)| Op::Print { hours, move_bps }),
        Just(Op::Crank),
        (1i128..5_000).prop_map(|usdc| Op::Donate { usdc }),
    ]
}

fn price(f: &Fixture) -> (i128, i128) {
    let s = f.pool.state();
    (s.total_assets + 1, s.supply + 1)
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(40))]

    #[test]
    fn books_hold_while_the_nav_moves(ops in prop::collection::vec(op(), 1..30)) {
        let f = Fixture::new();
        let mut nav_now = nav(412);
        let lenders: std::vec::Vec<Address> =
            (0..3).map(|_| Address::generate(&f.env)).collect();
        for l in &lenders {
            f.usdc_sac.mint(l, &(2_000_000 * USDC));
        }
        let holder = f.holder();
        let donor = Address::generate(&f.env);

        for op in ops {
            let before = price(&f);
            let mut nav_changed = false;
            match op.clone() {
                Op::Deposit { lender, thousands } => {
                    let _ = f.pool.try_deposit(&lenders[lender], &(thousands * 1_000 * USDC), &0);
                }
                Op::Withdraw { lender, percent } => {
                    let shares = f.pool.balance(&lenders[lender]) * percent / 100;
                    if shares > 0 {
                        let _ = f.pool.try_withdraw(&lenders[lender], &shares, &0);
                    }
                }
                Op::Exit { thousands } => {
                    let shares = thousands * 1_000 * SHARE;
                    while f.fund.balance(&holder) < shares {
                        f.desk.faucet(&holder);
                    }
                    if let Ok(Ok(out)) = f.pool.try_exit(&holder, &shares, &0) {
                        prop_assert!(out * ONE <= shares * nav_now);
                    }
                }
                Op::Print { hours, move_bps } => {
                    f.at(f.now() + hours * HOUR);
                    nav_now += nav_now * move_bps / 10_000;
                    f.publish(nav_now);
                    nav_changed = true;
                }
                Op::Crank => {
                    f.pool.crank();
                }
                Op::Donate { usdc } => {
                    f.usdc_sac.mint(&donor, &(usdc * USDC));
                    f.usdc.transfer(&donor, &f.pool.address, &(usdc * USDC));
                }
            }

            let s = f.pool.state();
            prop_assert_eq!(s.total_assets, s.free_usdc + s.held_value + s.in_flight);
            // In-flight cash is exactly what the desk owes on open tickets.
            let owed: i128 = f.pool.tickets().iter().map(|t| t.payout).sum();
            prop_assert_eq!(s.in_flight, owed);
            prop_assert_eq!(s.free_usdc, f.usdc.balance(&f.pool.address));
            // Only the fund's own NAV moves the pool share price down.
            if !nav_changed {
                let after = price(&f);
                prop_assert!(after.0 * before.1 >= before.0 * after.1, "price fell on {:?}", op);
            }
        }

        // Wind down: every redemption settles, then every lender gets out.
        for _ in 0..60 {
            let s = f.pool.state();
            if s.held_shares == 0 && s.in_flight == 0 {
                break;
            }
            f.at(f.now() + 5 * HOUR);
            f.publish(nav_now);
            f.pool.crank();
        }
        let s = f.pool.state();
        prop_assert_eq!(s.held_shares, 0);
        prop_assert_eq!(s.in_flight, 0);
        for l in &lenders {
            let shares = f.pool.balance(l);
            if shares > 0 {
                prop_assert!(f.pool.try_withdraw(l, &shares, &0).is_ok());
            }
        }
        prop_assert_eq!(f.pool.state().supply, 0);
    }
}

// ------------------------------------------------- donations to an empty pool

proptest! {
    #![proptest_config(ProptestConfig::with_cases(64))]

    /// The classic first-deposit attack: deposit dust, donate, and hope the
    /// next depositor's shares round down to nothing. The virtual share means
    /// the donor always loses money doing it, and a depositor who sends the
    /// app's limit (the quote less 0.1%) either gets the quote's worth back
    /// or the deposit reverts.
    #[test]
    fn a_donation_never_pays_the_donor(
        first in 1i128..1_000 * USDC,
        gift in 0i128..10_000_000 * USDC,
        amount in 1i128..10_000_000 * USDC,
    ) {
        let f = Fixture::new();
        let (attacker, victim) = (Address::generate(&f.env), Address::generate(&f.env));
        f.usdc_sac.mint(&attacker, &(first + gift));
        f.usdc_sac.mint(&victim, &amount);

        let mine = f.pool.deposit(&attacker, &first, &0);
        // The victim's app quotes before the donation lands.
        let s = f.pool.state();
        let quote = crate::pricing::shares_for_deposit(amount, s.supply, s.total_assets).unwrap();
        let min_shares = quote - quote / 1_000;
        if gift > 0 {
            f.usdc.transfer(&attacker, &f.pool.address, &gift);
        }

        let deposited = quote > 0 && matches!(f.pool.try_deposit(&victim, &amount, &min_shares), Ok(Ok(_)));
        let theirs = f.pool.balance(&victim);
        let back = if theirs > 0 { f.pool.withdraw(&victim, &theirs, &0) } else { 0 };
        let taken = f.pool.withdraw(&attacker, &mine, &0);

        prop_assert!(taken <= first + gift, "donor profited: put in {}, took {}", first + gift, taken);
        if deposited {
            prop_assert!(back >= amount - amount / 1_000 - 1, "depositor lost more than the limit: {} -> {}", amount, back);
        }
    }
}

// ------------------------------------------------------------- boundaries
// Each limit at its exact value and one step past it.

#[test]
fn admin_bounds_are_inclusive() {
    let f = Fixture::new();
    let fee = |base_bps, slope_bps| FeeCurve {
        base_bps,
        slope_bps,
    };
    assert!(f
        .pool
        .try_set_fee_curve(&fee(MAX_BASE_BPS, MAX_SLOPE_BPS))
        .is_ok());
    assert!(f.pool.try_set_fee_curve(&fee(MAX_BASE_BPS + 1, 0)).is_err());
    assert!(f
        .pool
        .try_set_fee_curve(&fee(0, MAX_SLOPE_BPS + 1))
        .is_err());

    let guard = |max_nav_age_secs, max_nav_move_bps| Guard {
        max_nav_age_secs,
        max_nav_move_bps,
    };
    assert!(f
        .pool
        .try_set_guard(&guard(MAX_NAV_AGE_SECS, MAX_NAV_MOVE_BPS))
        .is_ok());
    assert!(f.pool.try_set_guard(&guard(1, 1)).is_ok());
    // Each bad field alone is enough to refuse.
    for bad in [
        guard(0, 50),
        guard(MAX_NAV_AGE_SECS + 1, 50),
        guard(HOUR, 0),
        guard(HOUR, MAX_NAV_MOVE_BPS + 1),
    ] {
        assert!(f.pool.try_set_guard(&bad).is_err(), "{bad:?}");
    }
}

#[test]
fn the_guard_limits_are_inclusive() {
    let f = Fixture::new();
    f.lender(1_000_000 * USDC);
    let alice = f.holder();
    let guard = f.pool.guard();

    // A print exactly max_nav_age_secs old still counts; a second more does not.
    f.at(FRI_1800_EST + guard.max_nav_age_secs);
    assert_eq!(f.pool.preflight().verdict, Verdict::Go);
    assert!(f.pool.try_exit(&alice, &SHARE, &0).is_ok());
    f.at(FRI_1800_EST + guard.max_nav_age_secs + 1);
    assert_eq!(f.pool.preflight().verdict, Verdict::Stale);

    // A move of exactly max_nav_move_bps is fine; 51 bps waits for a human.
    let last = nav(412);
    f.publish(last + last * i128::from(guard.max_nav_move_bps) / 10_000);
    assert_eq!(f.pool.preflight().move_bps, guard.max_nav_move_bps);
    assert_eq!(f.pool.preflight().verdict, Verdict::Go);
    let last = f.pool.preflight().nav;
    f.at(f.now() + 60);
    f.publish(last + last * 51 / 10_000);
    assert_eq!(f.pool.preflight().move_bps, 51);
    assert_eq!(f.pool.preflight().verdict, Verdict::Moved);
}

#[test]
fn slippage_limits_are_inclusive() {
    let f = Fixture::new();
    f.lender(1_000 * USDC);
    let lender = Address::generate(&f.env);
    f.usdc_sac.mint(&lender, &(2_000 * USDC));

    let amount = 777 * USDC + 3;
    let s = f.pool.state();
    let minted = crate::pricing::shares_for_deposit(amount, s.supply, s.total_assets).unwrap();
    assert!(f.pool.try_deposit(&lender, &amount, &(minted + 1)).is_err());
    assert_eq!(f.pool.deposit(&lender, &amount, &minted), minted);

    let burn = minted / 3;
    let s = f.pool.state();
    let paid = crate::pricing::assets_for_shares(burn, s.supply, s.total_assets).unwrap();
    assert!(f.pool.try_withdraw(&lender, &burn, &(paid + 1)).is_err());
    assert_eq!(f.pool.withdraw(&lender, &burn, &paid), paid);
}

/// An exit may take every last unit of free USDC.
#[test]
fn an_exit_may_empty_the_pool() {
    let f = Fixture::new();
    let shares = 1_000 * SHARE;
    // A pool smaller than the exit is fully used, so the fee is the top of
    // the curve whatever the pool's size: price it against a one-stroop pool.
    let m = crate::pricing::exit_math(shares, nav(412), ONE, 0, 1, &f.pool.fee_curve()).unwrap();
    f.lender(m.out);
    let alice = f.holder();
    assert_eq!(f.pool.exit(&alice, &shares, &0), m.out);
    assert_eq!(f.pool.state().free_usdc, 0);
}

/// With no fund shares in the pool the NAV cannot move its share price, so
/// even a month-old NAV does not stop lenders.
#[test]
fn with_no_shares_held_a_stale_nav_does_not_block_lenders() {
    let f = Fixture::new();
    let lender = f.lender(1_000 * USDC);
    f.at(FRI_1800_EST + 30 * 24 * HOUR);
    assert_eq!(f.pool.preflight().verdict, Verdict::Stale);
    let other = Address::generate(&f.env);
    f.usdc_sac.mint(&other, &USDC);
    assert!(f.pool.try_deposit(&other, &USDC, &0).is_ok());
    assert!(f.pool.try_withdraw(&lender, &(10 * USDC), &0).is_ok());
}

/// At 16 open tickets the crank stops opening more: the shares wait in the
/// pool until a ticket settles.
#[test]
fn open_tickets_are_capped_at_16() {
    let f = Fixture::new();
    f.lender(1_000_000 * USDC);
    let alice = f.holder();
    let reserve = f.desk.reserve();
    let sink = Address::generate(&f.env);
    f.usdc.transfer(&f.desk.address, &sink, &reserve);

    let mut day = 0;
    while f.pool.state().open_tickets < MAX_OPEN_TICKETS {
        assert!(day < 40, "tickets did not pile up");
        f.at(business_day(day, 10));
        f.publish(nav(413));
        f.pool.exit(&alice, &(100 * SHARE), &0);
        f.pool.crank();
        day += 1;
    }

    f.at(business_day(day, 10));
    f.publish(nav(413));
    f.pool.exit(&alice, &(100 * SHARE), &0);
    let report = f.pool.crank();
    assert_eq!(report.submitted_ticket, 0);
    let s = f.pool.state();
    assert_eq!(s.open_tickets, MAX_OPEN_TICKETS);
    assert_eq!(s.held_shares, 100 * SHARE);
}
