//! Property tests over random sequences of pool operations, with the NAV held
//! constant so that every change in the pool share price comes from the pool
//! itself.
//!
//! * The pool share price never falls.
//! * The balance sheet always adds up: total = free + held + in flight.
//! * No exit pays more than the shares are worth at NAV.
//! * Once every redemption settles, lenders can take out at least what they
//!   put in, less a few stroops of rounding.

use super::*;
use proptest::prelude::*;

#[derive(Clone, Debug)]
enum Op {
    Deposit { lender: usize, thousands: i128 },
    Withdraw { lender: usize, percent: i128 },
    Exit { thousands: i128 },
    Advance { hours: u64 },
    Crank,
}

fn op() -> impl Strategy<Value = Op> {
    prop_oneof![
        (0usize..3, 1i128..400).prop_map(|(lender, thousands)| Op::Deposit { lender, thousands }),
        (0usize..3, 1i128..=100).prop_map(|(lender, percent)| Op::Withdraw { lender, percent }),
        (1i128..150).prop_map(|thousands| Op::Exit { thousands }),
        (1u64..30).prop_map(|hours| Op::Advance { hours }),
        Just(Op::Crank),
    ]
}

/// Pool share price as the fraction (total + 1) / (supply + 1).
fn price(f: &Fixture) -> (i128, i128) {
    let s = f.pool.state();
    (s.total_assets + 1, s.supply + 1)
}

fn price_did_not_fall(before: (i128, i128), after: (i128, i128)) -> bool {
    after.0 * before.1 >= before.0 * after.1
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(40))]

    #[test]
    fn pool_invariants_hold(ops in prop::collection::vec(op(), 1..30)) {
        let f = Fixture::new();
        let nav = nav(412);
        let lenders: std::vec::Vec<Address> =
            (0..3).map(|_| Address::generate(&f.env)).collect();
        for l in &lenders {
            f.usdc_sac.mint(l, &(2_000_000 * USDC));
        }
        let mut deposited = [0i128; 3];
        let mut withdrawn = [0i128; 3];
        let holder = f.holder();

        for op in ops {
            let before = price(&f);
            match op {
                Op::Deposit { lender, thousands } => {
                    let amount = thousands * 1_000 * USDC;
                    if f.pool.try_deposit(&lenders[lender], &amount, &0).is_ok() {
                        deposited[lender] += amount;
                    }
                }
                Op::Withdraw { lender, percent } => {
                    let shares = f.pool.balance(&lenders[lender]) * percent / 100;
                    if shares > 0 {
                        if let Ok(Ok(out)) = f.pool.try_withdraw(&lenders[lender], &shares, &0) {
                            withdrawn[lender] += out;
                        }
                    }
                }
                Op::Exit { thousands } => {
                    let shares = thousands * 1_000 * SHARE;
                    while f.fund.balance(&holder) < shares {
                        f.desk.faucet(&holder);
                    }
                    let usdc_before = f.usdc.balance(&holder);
                    if let Ok(Ok(out)) = f.pool.try_exit(&holder, &shares, &0) {
                        prop_assert_eq!(f.usdc.balance(&holder) - usdc_before, out);
                        prop_assert!(out * ONE <= shares * nav);
                    }
                }
                Op::Advance { hours } => {
                    f.at(f.now() + hours * HOUR);
                    f.publish(nav);
                }
                Op::Crank => {
                    f.pool.crank();
                }
            }
            let s = f.pool.state();
            prop_assert_eq!(s.total_assets, s.free_usdc + s.held_value + s.in_flight);
            prop_assert!(s.free_usdc >= 0 && s.in_flight >= 0);
            prop_assert!(price_did_not_fall(before, price(&f)));
        }

        // Wind down: let every redemption go through the desk and settle.
        // Five-hour steps cannot skip a seven-hour window.
        for _ in 0..60 {
            let s = f.pool.state();
            if s.held_shares == 0 && s.in_flight == 0 {
                break;
            }
            f.at(f.now() + 5 * HOUR);
            f.publish(nav);
            f.pool.crank();
        }
        let s = f.pool.state();
        prop_assert_eq!(s.held_shares, 0);
        prop_assert_eq!(s.in_flight, 0);

        for (i, l) in lenders.iter().enumerate() {
            let shares = f.pool.balance(l);
            if shares > 0 {
                withdrawn[i] += f.pool.withdraw(l, &shares, &0);
            }
        }
        let put_in: i128 = deposited.iter().sum();
        let took_out: i128 = withdrawn.iter().sum();
        prop_assert!(took_out + 64 >= put_in, "lost {} stroops", put_in - took_out);
    }
}
