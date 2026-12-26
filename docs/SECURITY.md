# Curb · risks and how the code answers them

Curb is a hackathon build on testnet. It has not been audited. This page lists what could go wrong, what in the code stops it, and which test proves it. Where something is not handled, it says so.

## Who can do what

| Actor | Can | Cannot |
|---|---|---|
| Holder | Exit their own fund shares at NAV minus the fee (`exit`, signed by the holder). | Exit while the NAV guard says no, below their `min_out`, or for more USDC than the pool has free. |
| Lender | Deposit and withdraw USDC (`deposit`, `withdraw`, signed by the lender). Pool shares are SEP‑41 tokens they can move. | Withdraw cash that is tied up in fund shares or owed on tickets, or trade on a NAV the guard rejects while the pool holds shares. |
| Anyone | Call `crank`, which only does what is due: collects settled tickets and, inside the desk's window, hands held shares to the desk. | Choose what the crank does, or sign anything on the pool's behalf. |
| NAV publisher | Publish a NAV to the feed. | Publish a step larger than the feed's limit (10% on the live feeds), a print dated in the future, or one no newer than the last. |
| Admin (one key) | Pause exits and deposits, tune the fee and the guard within hard bounds, acknowledge a large NAV move, hand over the admin role, upgrade the code. | Stop withdrawals (the pause never blocks them), set a base fee above 1% or a utilization slope above 10%, or loosen the guard past 7 days or a 20% move. |

The lending demo ([`demo-market`](../contracts/demo-market), [`demo-pair`](../contracts/demo-pair)) adds four roles. They are listed separately in [The lending demo](#the-lending-demo).

The test [`each_call_needs_exactly_the_right_signature`](../contracts/pool/src/test/hardening.rs) records who signed every call. [`strangers_are_refused_everywhere`](../contracts/pool/src/test/hardening.rs) tries every privileged call on the pool, the feed and the desk with a stranger's key (refused) and then with the right key (accepted). [`only_the_admin_can_upgrade`](../contracts/pool/src/test/costs.rs) does a real upgrade on each contract's Wasm.

## Threats

| Threat | What stops it | Proved by |
|---|---|---|
| **A thin‑market price.** The way YieldBlox lost $10.97M in February 2026: one trade on a near‑empty DEX pair moved a tokenized Treasury's price 100×, and a lending pool believed it. | The pool never reads a DEX. Every exit is priced from the SEP‑40 NAV feed. | The pool has no DEX code path to test. The lending demo shows the attack failing against a market that prices through Curb: `the_yieldblox_trade_moves_one_market_and_not_the_other`, and on testnet every hour. |
| **A wrong NAV print.** A fat finger or a stolen publisher key. | The feed refuses steps over its limit. The pool refuses exits after a move of more than 50 bps until the admin acknowledges that exact print. While the pool holds fund shares, lenders cannot deposit or withdraw on a rejected NAV either. | `rejects_impossible_prints`, `a_large_move_waits_for_a_human`, `lenders_cannot_trade_on_a_bad_nav_while_shares_are_held`, and the property test `the_guard_follows_its_rule`, which checks the pool against a three‑line model of the rule over random print histories. |
| **A stale NAV.** The publisher goes quiet. | Exits stop once the latest print is 26 hours old. | `stale_nav_stops_exits`, `the_guard_follows_its_rule` |
| **The issuer does not pay.** The desk is short of cash or defaults. | `crank` collects with `try_claim`, so an unpaid ticket stays open and the rest of the pool keeps working. Cash owed is carried at the ticket's struck payout, and the books always match the desk's tickets. | `a_desk_short_of_cash_delays_but_does_not_break_the_crank`, `books_hold_while_the_nav_moves` (in‑flight cash equals what the desk owes, after every step) |
| **A run on the pool.** Exits drain the free USDC. | An exit can never pay more than the pool holds free. The fee rises with the square of utilization, so the last of the liquidity is the dearest. | `exit_cannot_outrun_liquidity`, `the_fee_rises_with_utilization`, `fee_never_falls_as_utilization_rises` |
| **Lenders run while shares are in orbit.** | Withdrawals come only from free USDC. The rest comes back as tickets settle, and a wind‑down always lets every lender out. | `withdrawals_wait_for_cash`, `pool_invariants_hold`, `books_hold_while_the_nav_moves` |
| **Rounding.** Many small trades that each round in the trader's favour. | Every rounding goes to the pool: gross value down, fee up, shares minted down, assets paid down. All arithmetic is checked (`MathOverflow` on overflow), and release builds keep overflow checks on. | `exits_never_pay_more_than_nav`, `deposit_then_withdraw_never_profits`; the share price never falls except when the fund's own NAV does (`pool_invariants_hold`, `books_hold_while_the_nav_moves`) |
| **The first‑deposit donation attack.** Deposit dust into an empty pool, donate USDC to it, and make the next depositor's shares round to nothing. | A virtual share and a virtual unit of assets (`+ 1` in the share maths) make the donor lose money doing it. The app sends a `min_shares` 0.1% under its quote, so a victim's deposit reverts instead of losing value. Our seed script deposits into each pool right after deploying it, so it is never empty in practice. | `a_donation_never_pays_the_donor`. Residual: someone who calls the contract directly with `min_shares = 0` into an empty pool can still be griefed. |
| **Crank griefing.** Calling the crank to block or bloat it. | The crank only does what is due, and open tickets are capped at 16, so its cost is bounded. | `every_call_fits_a_mainnet_transaction_with_room_to_spare` (below) |
| **Reentrancy.** | Soroban does not let a contract be re‑entered while it is running. The only outside calls are to Stellar Asset Contracts (USDC and the fund) and the desk. | Host rule |
| **The admin key.** | Bounds on every setting (`admin_bounds_are_enforced`). The pause never blocks withdrawals (`pause_stops_exits_and_deposits_but_not_withdrawals`). | Residual, stated plainly: `upgrade` means the admin is fully trusted. `set_admin` takes effect in one step, so a mistyped address loses the role. A production pool puts the admin behind a multisig and a timelock, with a two‑step hand‑over. |
| **Storage expiry.** | Every state‑changing call extends the contract instance to 60 days. Each NAV print and each desk ticket is extended when written. | |

## The lending demo

Two small lending markets ([`contracts/demo-market`](../contracts/demo-market)) and a thin pair ([`contracts/demo-pair`](../contracts/demo-pair)) show what Curb changes for a lending protocol. They are demos, small on purpose and labelled DEMO on‑chain. These are their roles and the risks they test.

| Actor | Can | Cannot |
|---|---|---|
| Borrower | Post fund shares, borrow up to the limit, repay, withdraw shares the loan does not need. | Borrow past `collateral × price × 90%` or past the market's cash, or withdraw shares the loan needs. |
| Liquidator (anyone) | Liquidate a loan past its limit, for a 1% bonus. Signs alone. | Liquidate a loan within its limit, or choose the price or the venue. |
| Market admin | Take back unlent USDC (`reclaim`). Parameters are set once, at deployment, within caps (90% factor at most 95%, bonus at most 10%, rate at most 100% a year). | Touch posted collateral, or change the price source. |
| Pair admin (our keeper) | `reset` the pair's reserves, settling the difference both ways, to put it back at NAV. As the keeper it also liquidates loans past their limit and `cover`s the bad debt they leave in the pair‑priced market. | Move a market priced by Curb. |

| Threat | What stops it | Proved by |
|---|---|---|
| **Pumping the pair to borrow.** | A market priced by Curb reads only `preflight`, so the pair's price never reaches it. | `the_yieldblox_trade_moves_one_market_and_not_the_other`; the hourly replay on testnet |
| **Selling collateral at a bad price.** | Through Curb, a liquidation sells at NAV minus at most 34 bps. It sizes the sale at the highest possible fee, so draining the pool to raise the fee cannot leave the loan short; the change goes back to the borrower. | `liquidation_through_curb_repays_in_full_on_a_saturday_night`, the property test `at_nav_the_market_never_takes_a_loss` |
| **Curb has no free USDC.** | The liquidation fails whole (`SaleFailed`). Nothing moves, and it can be tried again. | `when_curb_cannot_pay_the_liquidation_fails_whole` |
| **A stale or jumping NAV.** | No usable price means no borrowing, withdrawing against debt or liquidating. Repayments always go through. | `a_stale_nav_stops_borrowing_and_liquidation_but_not_repaying`, `a_nav_jump_stops_lending_until_it_is_acknowledged` |
| **A loan worth less than its debt.** | The liquidation sells all the collateral, repays what it raised and books the rest as `bad_debt`, which anyone may `cover`. | `a_loan_worth_less_than_its_debt_sells_everything_and_books_the_rest`, `the_same_liquidation_on_the_thin_pair_leaves_bad_debt` |
| **Liquidating a healthy loan.** | `liquidate` checks that the debt is past the limit at a usable price. | `a_loan_within_its_limit_cannot_be_liquidated`, `a_withdrawal_may_leave_the_loan_exactly_at_its_limit` |
| **A pair so thin its price reads zero.** | A price of zero is not usable: the market priced by it stops lending and liquidating, and repayments still go through. | `a_worthless_pair_halts_the_market_priced_by_it` |
| **Paying out nothing.** | Liquidations, repayments, covers and resets move tokens only when something is owed, so no zero transfers. | `liquidations_move_only_what_they_owe`, `repaying_or_covering_nothing_moves_nothing`, `a_reset_moves_only_the_difference` |
| **Storage expiry.** | Every call extends the contract to 60 days; each loan is extended when written and removed when empty. | `the_market_keeps_itself_and_its_loans_alive_for_sixty_days`, `the_pair_keeps_itself_alive_for_sixty_days`, `an_empty_position_leaves_no_storage_behind` |
| **Rounding.** | Interest rounds up, to the second. Collateral value rounds down. The pair rounds every trade in its own favour, and its constant product never falls. | `interest_accrues_by_the_second_and_rounds_up`, `the_product_never_falls` |
| **Signatures and settings.** | Each call needs exactly the signer it names; settings are capped at deployment. | `each_call_needs_exactly_the_right_signature`, `strangers_cannot_reclaim_or_spend_for_others`, `a_collateral_factor_over_the_cap_is_refused`, `a_bonus_over_the_cap_is_refused`, `a_rate_over_the_cap_is_refused`, `a_zero_collateral_factor_is_refused`, `limits_up_to_their_caps_are_accepted`, `fee_over_the_cap_is_refused` |

Residual, stated plainly: the market admin can take back any USDC not lent out, and the pair admin can set the pair's price at will. A market that prices from the pair trusts that, which is the flaw the demo exists to show.

## The Blend pool

The Blend pool, its backstop, factory and emitter are Blend v2's own code, unchanged, so their security is Blend's: the same Wasm Blend itself installed on testnet. What we add is the price Blend reads, [`contracts/blend-oracle`](../contracts/blend-oracle), and a liquidator that sells to Curb.

| Actor | Can | Cannot |
|---|---|---|
| The oracle | Answer Blend's price calls: the fund at the NAV feed's latest print, USDC at exactly one. | Be changed. It has no admin and no setter; the feed is fixed in its constructor. |
| Pool admin (`curb-admin`) | What Blend lets any pool admin do: queue reserve changes (applied after Blend's one‑week timelock once the pool is active), set the pool's status within Blend's backstop rules. | Change the oracle, or touch anyone's position. |
| Liquidator (anyone) | Start an auction for a loan under its limit, fill it, and sell what it takes anywhere, Curb included. | Start one for a healthy loan, or take more than Blend's auction offers. |

| Threat | What stops it | Proved by |
|---|---|---|
| **Pumping a pair to borrow.** | The oracle reads only Curb's NAV feed. It has no DEX path. | `the_fund_is_priced_at_the_feeds_latest_nav`, `anything_else_has_no_price` |
| **A wrong NAV print.** | The feed refuses steps over its limit (10%), prints dated in the future and prints no newer than the last. | The feed's `rejects_impossible_prints` |
| **A stale NAV.** | The oracle passes the feed's own timestamp through for the fund, never the current time, and Blend's pool refuses any price more than 24 hours old: no borrowing and no liquidating until the next print. Repayments need no price and always go through. | `the_fund_is_priced_at_the_feeds_latest_nav`, `the_fund_history_passes_straight_through`; Blend's pool code |
| **A fund with no NAV yet.** | The oracle returns no price, and Blend refuses to value the reserve. | `an_unpublished_fund_has_no_price` |
| **Nobody fills the auction.** | Anyone may fill a Blend auction, and the collateral on offer grows every block, so it gets more attractive to every liquidator. With Curb as the buyer it pays for itself well before block 200. The keeper fills every one it sees, and the hourly proof fills its own. | The [proof log](https://github.com/0xdopewilly/curb/tree/proof#blend-liquidations-newest-first) |
| **Storage expiry.** | Every price read extends the oracle to 60 days. | `every_blend_read_keeps_it_alive_for_sixty_days` |

Residual, stated plainly: Curb's own NAV guard, which stops Curb's exits after a move of more than 50 bps until the admin acknowledges it, does not sit in front of Blend; Blend trusts the feed within its 10% step limit and its own 24‑hour rule. A production adapter would read Curb's `preflight` and return no price when it says no, halting Blend borrowing and liquidations, not repayments. USDC is priced at exactly one; a production pool would read USDC from a market oracle. The backstop holds a test token in place of BLND (see the README's [On Blend](../README.md#on-blend)).

## Costs on mainnet's limits

[`costs.rs`](../contracts/pool/src/test/costs.rs) runs every Curb contract as its built Wasm and measures each call. Mainnet's per‑transaction limits, read with `stellar network settings` on 2026‑12‑15, are 400M instructions, 40 MiB of memory, 400 ledger entries touched, 200 written, 132,096 bytes written and 16,384 bytes of events. The SDK fails any call past a limit; the test also requires every call to leave a third of each limit spare.

| Call | Instructions | % of limit | Entries | Written (bytes) | Events (bytes) | % of event limit |
|---|---:|---:|---:|---:|---:|---:|
| `deposit` | 1,703,538 | 0.4% | 19 | 772 | 592 | 3.6% |
| `quote` (read only) | 1,363,172 | 0.3% | 10 | 0 | 0 | 0% |
| `exit` | 1,771,702 | 0.4% | 20 | 968 | 724 | 4.4% |
| `withdraw` | 1,715,887 | 0.4% | 19 | 772 | 592 | 3.6% |
| `crank`, desk closed | 1,255,644 | 0.3% | 7 | 908 | 0 | 0% |
| `crank`, hands shares to the desk | 3,580,473 | 0.9% | 17 | 2,472 | 1,260 | 7.7% |
| `crank`, 16 tickets the desk can't pay | 18,797,952 | 4.7% | 25 | 1,100 | 0 | 0% |
| `crank`, settles 16 and opens 1 | 26,910,927 | 6.7% | 53 | 9,000 | 10,088 | 61.6% |

The worst case's tightest limit is event size, not compute. Each settled ticket emits about 600 bytes of events (the desk's payment, the USDC transfer, the pool's `collected`), which is why open tickets are capped at 16.

Reproduce: `stellar contract build && cargo test -p curb-pool costs -- --nocapture`.

The lending demo's calls, from [`demo-market`'s `costs.rs`](../contracts/demo-market/src/test/costs.rs) on the built Wasm, under the same rule:

| Call | Instructions | % of limit | Memory (bytes) | Entries | Written | % of event limit |
|---|---:|---:|---:|---:|---:|---:|
| `deposit` | 838,608 | 0.2% | 1,301,839 | 12 | 4 | 2.5% |
| `borrow`, priced by Curb | 2,403,846 | 0.6% | 3,719,085 | 23 | 5 | 2.7% |
| `liquidate` through Curb | 4,998,873 | 1.2% | 4,137,043 | 28 | 9 | 9.9% |
| `borrow`, priced by the pair | 1,435,254 | 0.4% | 2,460,252 | 16 | 5 | 2.7% |
| `liquidate` into the pair | 2,546,912 | 0.6% | 2,761,518 | 21 | 8 | 7.0% |

A liquidation through Curb is one transaction: the market's own call, Curb's `preflight` and `exit`, the fund and USDC transfers, and the payouts. Reproduce: `cargo test -p curb-demo-market costs -- --nocapture`.

What those calls cost in fees, measured on real transactions: testnet and mainnet charge the same Soroban fee rates (`stellar network settings`, 2026‑12‑15; only storage rent differs). Median fee paid across the hourly proof runs: exit 0.0013 XLM, deposit 0.006 XLM, withdraw 0.017 XLM, crank that collects 0.0011 XLM, crank that hands shares to the desk 0.11 XLM (most of it rent for the new ticket).

## The deployed code is this code

The Rust compiler is pinned ([`rust-toolchain.toml`](../rust-toolchain.toml)), so `stellar contract build` reproduces the deployed Wasm byte for byte. [`scripts/verify-deployed.sh`](../scripts/verify-deployed.sh) fetches every contract in [`deployments/`](../deployments) from the network and compares hashes, and CI runs it on every commit.

| Contract | SHA‑256 of the Wasm |
|---|---|
| Pool | `d84cbd8be6b84e5986139a003d28e41bb395df7b2c312fb9790cce04198714f7` |
| NAV feed | `e22df8a877ecf5459dabd01c14a4b2d7034a03d33c7b178713505e202a1b753d` |
| Issuer desk | `f3b337c65e63b325d20378c07b7ad2d878f38c8293d95d8e41444fafcc8ca2f3` |
| Thin pair (demo) | `f22d85e31bf93611eae92af55a01e3c11ad8843fd287847c82919cc34372ea18` |
| Lending market (demo, both markets) | `b49a145a9f631ecb8804527ec7b4fe52c7ab7f05fd2d720af44de410bfb83402` |

## Mutation testing

[`mutants.yml`](../.github/workflows/mutants.yml) runs [cargo-mutants](https://mutants.rs) over every contract crate. It makes one small wrong edit at a time (a `<` becomes `<=`, a `+` becomes `-`, a function returns a default value) and runs every test. A mutant that no test notices is a gap in the tests.

| Run | Caught | Hung the tests | Missed | Score |
|---|---:|---:|---:|---:|
| [First run](https://github.com/0xdopewilly/curb/actions/runs/49593367991) | 339 | 53 | 24 | 94.2% |
| [After closing the gaps](https://github.com/0xdopewilly/curb/actions/runs/49605873146) | 368 | 46 | 2 | 99.5% |
| [With the lending demo](https://github.com/0xdopewilly/curb/actions/runs/49630756888) | 458 | 166 | 25 | 96.1% |
| [After closing its gaps](https://github.com/0xdopewilly/curb/actions/runs/49638981161) | 526 | 113 | 10 | 98.5% |
| [With the Blend oracle](https://github.com/0xdopewilly/curb/actions/runs/51911719174) | 547 | 111 | 10 | 98.5% |

Score = (caught + hung) / the mutants that compiled: 416 for the exit pool's four crates, 649 once the pair and the market were added, 668 with the Blend oracle. A mutant that hangs the tests counts as caught. In the latest run a further 75 did not compile. Every miss left is equivalent: the four exit‑pool crates catch 414 of 416, the two demo crates 225 of 233, and the Blend oracle 19 of 19.

What the first run's 24 misses were, and what changed:

- **21 were limits never tested at their exact value**: the guard's 26 hours and 50 bps, the fee and guard bounds, both slippage limits, an exit that takes the last free USDC, deposits on a stale NAV with no shares held, the 16‑ticket cap, and the feed's step ceiling. Each now has a test at the limit and one step past it ([`hardening.rs`](../contracts/pool/src/test/hardening.rs), [nav‑feed `test.rs`](../contracts/nav-feed/src/test.rs)).
- **1 was the feed's 60‑day storage lifetime**, now pinned by `the_feed_keeps_itself_alive_for_sixty_days`. An earlier local run had found the same gap in the pool (`the_pool_keeps_itself_alive_for_sixty_days`).
- **2 are equivalent**: they cannot change what the contracts do, because the desk re‑checks the same condition. One lets the crank ask the desk to pay an unsettled ticket, the other lets it ask with zero shares; the desk refuses both.

What the lending demo's first run missed (23, besides those 2), and what changed:

- **15 were real gaps**, now tested ([`demo-market` tests](../contracts/demo-market/src/test.rs), [`demo-pair` tests](../contracts/demo-pair/src/test.rs)):
  - **Transfers of nothing.** Liquidations, repayments, covers and resets that owe nothing must move nothing. The tests read the token's events and count zero transfers.
  - **Limits.** The bonus and rate caps; a withdrawal that leaves a loan exactly at its limit.
  - **A worthless pair.** A pair whose price reads zero must halt the market priced by it.
  - **Storage.** Empty positions are removed, and both contracts keep themselves and their loans alive for 60 days.
- **8 are equivalent.** A cap on the fee that the pool's own bounds make unreachable. A NAV check that Curb's `Go` verdict already implies. Interest on zero debt or zero time. A bad‑debt write of the same number. A pair lookup that fails one line later instead of at once.

Each equivalent is explained in [`.github/mutants-equivalent.txt`](../.github/mutants-equivalent.txt). The workflow still runs them, and it fails on any other miss.

## Not covered

- No audit.
- The lending markets are demos: one collateral, one fixed rate, no lender shares and no interest‑rate model. They exist to compare price sources, not to be used as a lending protocol.
- The issuer desk is a mock of a transfer agent, so its own risks (a real fund's gates, suspensions, fees) are out of scope.
- The NAV publisher here is our script. A real deployment would take NAV from the fund's administrator, and a publisher that moves the NAV by less than the guard's 50 bps on every print could still walk it away over many prints; the defence there is the source, not the contract.
