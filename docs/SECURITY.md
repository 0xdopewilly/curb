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

The test [`each_call_needs_exactly_the_right_signature`](../contracts/pool/src/test/hardening.rs) records who signed every call. [`strangers_are_refused_everywhere`](../contracts/pool/src/test/hardening.rs) tries every privileged call on the pool, the feed and the desk with a stranger's key (refused) and then with the right key (accepted). [`only_the_admin_can_upgrade`](../contracts/pool/src/test/costs.rs) does a real upgrade on each contract's Wasm.

## Threats

| Threat | What stops it | Proved by |
|---|---|---|
| **A thin‑market price.** The way YieldBlox lost $10.97M in February 2026: one trade on a near‑empty DEX pair moved a tokenized Treasury's price 100×, and a lending pool believed it. | The pool never reads a DEX. Every exit is priced from the SEP‑40 NAV feed. | There is no DEX code path to test. The guard tests below cover the feed. |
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

What those calls cost in fees, measured on real transactions: testnet and mainnet charge the same Soroban fee rates (`stellar network settings`, 2026‑12‑15; only storage rent differs). Median fee paid across the hourly proof runs: exit 0.0013 XLM, deposit 0.006 XLM, withdraw 0.017 XLM, crank that collects 0.0011 XLM, crank that hands shares to the desk 0.11 XLM (most of it rent for the new ticket).

## The deployed code is this code

The Rust compiler is pinned ([`rust-toolchain.toml`](../rust-toolchain.toml)), so `stellar contract build` reproduces the deployed Wasm byte for byte. [`scripts/verify-deployed.sh`](../scripts/verify-deployed.sh) fetches every contract in [`deployments/`](../deployments) from the network and compares hashes, and CI runs it on every commit.

| Contract | SHA‑256 of the Wasm |
|---|---|
| Pool | `d84cbd8be6b84e5986139a003d28e41bb395df7b2c312fb9790cce04198714f7` |
| NAV feed | `e22df8a877ecf5459dabd01c14a4b2d7034a03d33c7b178713505e202a1b753d` |
| Issuer desk | `f3b337c65e63b325d20378c07b7ad2d878f38c8293d95d8e41444fafcc8ca2f3` |

## Mutation testing

[`mutants.yml`](../.github/workflows/mutants.yml) runs [cargo-mutants](https://mutants.rs) over all four contract crates. It makes one small wrong edit at a time (a `<` becomes `<=`, a `+` becomes `-`, a function returns a default value) and runs every test. A mutant that no test notices is a gap in the tests.

| Run | Caught | Hung the tests | Missed | Score |
|---|---:|---:|---:|---:|
| [First run](https://github.com/0xdopewilly/curb/actions/runs/49593367991) | 339 | 53 | 24 | 94.2% |
| [After closing the gaps](https://github.com/0xdopewilly/curb/actions/runs/49598526479) | 368 | 46 | 2 | 99.5% |

Score = (caught + hung) / the 416 mutants that compiled. A mutant that hangs the tests counts as caught. A further 45 did not compile.

What the first run's 24 misses were, and what changed:

- **21 were limits never tested at their exact value**: the guard's 26 hours and 50 bps, the fee and guard bounds, both slippage limits, an exit that takes the last free USDC, deposits on a stale NAV with no shares held, the 16‑ticket cap, and the feed's step ceiling. Each now has a test at the limit and one step past it ([`hardening.rs`](../contracts/pool/src/test/hardening.rs), [nav‑feed `test.rs`](../contracts/nav-feed/src/test.rs)).
- **1 was the feed's 60‑day storage lifetime**, now pinned by `the_feed_keeps_itself_alive_for_sixty_days`. An earlier local run had found the same gap in the pool (`the_pool_keeps_itself_alive_for_sixty_days`).
- **2 are equivalent**, and they are the only ones left: they cannot change what the contracts do, because the desk re‑checks the same condition. One lets the crank ask the desk to pay an unsettled ticket, the other lets it ask with zero shares; the desk refuses both. Each is explained in [`.github/mutants-equivalent.txt`](../.github/mutants-equivalent.txt). The workflow still runs them, and fails on any other miss.

## Not covered

- No audit.
- The issuer desk is a mock of a transfer agent, so its own risks (a real fund's gates, suspensions, fees) are out of scope.
- The NAV publisher here is our script. A real deployment would take NAV from the fund's administrator, and a publisher that moves the NAV by less than the guard's 50 bps on every print could still walk it away over many prints; the defence there is the source, not the contract.
