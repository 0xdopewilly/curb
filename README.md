# Curb

**Sell tokenized funds at NAV, any hour. So lending markets can take them as collateral.**

Curb is a USDC pool on Stellar. It buys tokenized fund shares at the fund's published price (its NAV) at any hour, pays in the same ledger, and redeems the shares with the issuer at the next window. Lenders supply the USDC and earn the fees.

It is built for lending markets first. A tokenized Treasury fund is good collateral only if a lending market can price it honestly and sell it when a loan goes bad, at 3 a.m. on a Sunday too. In February 2026 a Stellar lending pool priced one from a thin DEX pair; a single trade moved that price about a hundredfold, and the pool lost $10.97 million. A market that prices fund shares through Curb cannot be moved by a trade, and it always has a buyer at NAV. Holders who want cash outside fund hours use the same pool.

[![ci](https://github.com/0xdopewilly/curb/actions/workflows/ci.yml/badge.svg)](https://github.com/0xdopewilly/curb/actions/workflows/ci.yml)
[![hourly proof](https://github.com/0xdopewilly/curb/actions/workflows/proof.yml/badge.svg)](https://github.com/0xdopewilly/curb/tree/proof)
[![keeper](https://github.com/0xdopewilly/curb/actions/workflows/keeper.yml/badge.svg)](https://github.com/0xdopewilly/curb/actions/workflows/keeper.yml)

| | |
|---|---|
| **Live app** | https://curb-exit.vercel.app |
| **Demo film** (3:16, everything in it filmed live on testnet) | https://youtu.be/ypcfhc-2BLU |
| **Collateral at NAV** (two lending markets, the YieldBlox trade replayed, liquidate a loan yourself) | https://curb-exit.vercel.app/collateral |
| **On Blend** (Blend's own pool contract, priced by Curb's NAV feed, liquidated through Curb) | https://curb-exit.vercel.app/blend |
| **10‑minute demo clock** (same contracts, a fast desk) | https://curb-exit.vercel.app/exit?clock=rapid |
| **Hourly on‑chain proof** (every run, every transaction) | https://github.com/0xdopewilly/curb/tree/proof |
| **Docs** | https://curb-exit.vercel.app/docs |
| **Network** | Stellar testnet, protocol 30. Mainnet port with tiny balances planned, see [Status](#status-and-roadmap). |

Built for **Stellar Hacks: Full Orbit**.

![Curb](docs/screens/hero.png)

## Curb in one minute

- **The problem.** Tokenized money‑market funds are becoming collateral, and a lending market has to do two things with collateral: price it, and sell it when a loan goes bad. A fund share has one honest price a day, its NAV. The issuer buys shares back only in its window: business days, roughly 09:00 to 16:00 New York time, cash the next business day, about 35 of the week's 168 hours. The fund's DEX pair is thin. Price from the pair, and one trade can move it a hundredfold (YieldBlox, $10.97M). Price at NAV, and on a Saturday nobody buys at that price.
- **What Curb does.** It buys fund shares at any hour at NAV minus 4 to 34 bps and pays USDC in about five seconds. It hands the shares to the issuer in the next window and collects the USDC back.
- **What a lending market gets.** A price one trade cannot move (the NAV, through Curb's guarded `preflight`) and a buyer at that price at any hour (`exit`). Two calls. Blend's own pool contract runs on it unchanged on testnet: Curb's NAV feed is its oracle, and its liquidators sell to Curb, so the debt is repaid in full. See [On Blend](#on-blend). On testnet, the same 100‑share loan in two markets with the same code: liquidated through Curb, it is repaid in full; liquidated into a thin pair, 10% comes back and 84.96 USDC is bad debt. See [Lending against fund shares](#lending-against-fund-shares).
- **What a holder gets.** Cash at NAV outside fund hours, without selling into a thin book.
- **Who pays for it.** Lenders fund the pool and earn every fee. The fee rises as the pool fills, so the last dollar of liquidity is the best paid.
- **Why it is safe to price this way.** Curb never reads a DEX price. Every sale is priced from the NAV feed and checked by a guard inside the contract. A stale NAV or a sudden jump stops exits until a human looks, and a market that prices through Curb stops lending too.

## Contents

- [For judges: where to look](#for-judges-where-to-look)
- [Try it](#try-it)
- [Lending against fund shares](#lending-against-fund-shares)
- [On Blend](#on-blend)
- [On‑chain proof](#on-chain-proof)
- [The market](#the-market)
- [How it works](#how-it-works)
- [Real and mock](#real-and-mock)
- [Tests](#tests)
- [Run it yourself](#run-it-yourself)
- [Code map](#code-map)
- [Glossary](#glossary)
- [Status and roadmap](#status-and-roadmap)

## For judges: where to look

The quickest start is the [3‑minute film](https://youtu.be/ypcfhc-2BLU): a live exit at 4 a.m. on a Saturday, the transaction on the explorer, the YieldBlox trade replayed, and a real liquidation on Blend's pool, all on testnet.

| Criterion | What to look at |
|---|---|
| **Working product** (30) | The [live app](https://curb-exit.vercel.app), with a built‑in test wallet so no extension is needed. On [Collateral](https://curb-exit.vercel.app/collateral) you open the same loan in two lending markets and liquidate both from your own wallet, in about a minute. [On Blend](https://curb-exit.vercel.app/blend) shows Blend's own pool contract lending against the fund at Curb's NAV, and its liquidations sold to Curb. The [hourly proof log](https://github.com/0xdopewilly/curb/tree/proof): every hour a headless browser uses the live app as a new visitor (exit, lend, the Collateral page's liquidation), a script follows the exit through settlement, another replays the YieldBlox trade, and another liquidates a loan on the Blend pool. Every transaction is recorded. A [keeper](.github/workflows/keeper.yml) keeps both deployments running every 10 minutes. |
| **Innovation** (25) | A liquidation venue at NAV for permissioned fund tokens. A lending market prices through Curb's `preflight` and liquidates with `exit`, so a thin pair cannot move its price and a bad loan can close on a Sunday night. Pricing comes from a SEP‑40 NAV feed, never a DEX, with the guard inside the contract. A permissionless crank hands shares to the issuer and collects settlement. Blend's own pool contract runs on it unchanged: a 137‑line SEP‑40 adapter puts the NAV feed in front of Blend's oracle call, and Blend liquidators fill before the debt starts shrinking, because Curb buys the collateral at NAV at any hour. See [On Blend](#on-blend), [Lending against fund shares](#lending-against-fund-shares) and [How it works](#how-it-works). |
| **Market fit** (25) | $4.92B of real‑world assets already live on Stellar, most of it in tokenized Treasury funds that redeem on business days or by hand. Stellar's own $10.97M YieldBlox loss came from pricing one off a thin DEX pair; we replay that trade on testnet every hour. Instant exits at NAV are proven on other chains (Circle for BUIDL, Superstate, Upshift). The hard questions (why not the issuer, permissioned tokens, what lenders earn) are answered in [The market](#hard-questions). |
| **Code quality** (20) | 116 contract tests, including property tests over random sequences, a model of the NAV guard, and a lending market that must never take a loss at NAV. Every privileged call is tried with a stranger's key. Mutation testing over all seven contract crates: of 668 deliberate bugs, the tests catch 658, and the other 10 cannot change behaviour (each is explained). Costs measured on the real Wasm against mainnet's limits: a liquidation through Curb uses 1.2% of the instruction limit. The thirteen live contracts built here are byte for byte this repo's build, and the five Blend contracts are Blend's published code, both checked in CI. 4,177 shared vectors pin the app's TypeScript maths to the contracts. See [Tests](#tests), [risks](docs/SECURITY.md) and [`AGENTS.md`](AGENTS.md). |

## Try it

### Liquidate a loan yourself, in about a minute

![Two lending markets, one priced by a thin pair and one by Curb](docs/screens/collateral.png)

1. Open https://curb-exit.vercel.app/collateral. Two lending markets with the same code and terms (lend up to 90% of the collateral's value, 1% liquidation bonus, 8% a year). One lends on the price of a thin TBILL/USDC pair, the other on the NAV through Curb.
2. **The YieldBlox trade, replayed.** Drag the trade size. At 95 USDC the pair's price moves about a hundredfold, and the pair‑priced market would lend about 860 USDC against 9 shares worth 9.38. The Curb‑priced market would lend 8.44. The card links the last real run of this trade on testnet.
3. **Liquidate it yourself.** Connect the test wallet. The button walks you through activation, trustlines and demo shares. Then one press:
   - posts 100 shares in each market and borrows the most each allows;
   - waits a few seconds for interest to take both loans past their limit;
   - liquidates both, as anyone may.

   Through Curb the loan is repaid in full. Into the pair about 10% comes back, and the rest is bad debt. The lab then covers that bad debt with what you borrowed, puts the pair back and returns your spare shares, so the next visitor finds the demo as you did.

### Exit at NAV, in two minutes

![The launch window dial and the flight plan](docs/screens/home.png)

1. Open https://curb-exit.vercel.app/exit?clock=rapid. The **10‑min demo** clock opens a 3‑minute issuer window every 10 minutes and settles 5 minutes later, so you can watch a whole cycle over a coffee.
2. Press **Connect wallet** and pick **Test wallet in this browser**. No extension needed: the app makes a testnet key and keeps it in your browser. Or pick **Stellar wallet** to use Varial (formerly Freighter), xBull, Lobstr, Albedo, Hana and others through Stellar Wallets Kit, set to **Testnet**.
3. The **Flight plan** button walks you through it, one real transaction per step:
   - **Activate your testnet account** (Friendbot gives you test XLM).
   - **Add TBILL‑X and USDC to your wallet** (trustlines).
   - **Get 1,000 demo fund shares** (the mock issuer approves your wallet and mints them).
   - **Escape now**: you are paid USDC at NAV minus the fee. The transaction refuses to pay less than 5 bps under the quote you saw.
4. Open **Queue** to watch your exit fly. Your shares wait in orbit until the next window. Press **Run the crank** yourself (anyone may), or let the keeper do it. About five minutes later the ticket settles and the next crank brings the USDC home.
5. On **Exit**, try the **NAV guard** drills: a thin‑market price spike is ignored; a stale NAV or a 3% NAV jump halts exits.
6. Open **Lend** to fund the pool. If you have no USDC yet, a **Swap 500 test XLM for USDC** step buys Circle's testnet USDC on the Stellar DEX. Withdraw any time from free USDC.

The **Fund hours** clock, the default, is the same app on a desk that keeps US fund hours. Switch clocks from any page; the page updates in place.

## Lending against fund shares

A lending market does two things with collateral. It prices it, to decide how much to lend, and it sells it when a loan goes bad. For a tokenized fund on Stellar both are hard today. The only market price is a thin DEX pair, and the issuer buys shares back only in its window.

To show the difference, the repo has two small lending markets ([`contracts/demo-market`](contracts/demo-market)). They have the same code and the same terms: a 90% collateral factor, a 1% liquidation bonus and 8% a year. They differ in one setting, where the price comes from:

| | Priced by the pair | Priced by Curb |
|---|---|---|
| Price it lends on | The spot price of a thin TBILL/USDC pair ([`contracts/demo-pair`](contracts/demo-pair)), seeded with 10 shares, much like the USTRY pair | The fund's NAV, read through Curb's `preflight` |
| Where it sells collateral | Into that pair | To Curb, with `exit` |
| When the NAV is stale or jumps | No guard | Stops lending and liquidating until the guard says `Go`; repayments always go through |

### What happened on testnet

The hourly proof runs this from a fresh wallet ([`web/e2e/lending.mjs`](web/e2e/lending.mjs)). These figures are from its first run, on 15 Dec 2026, on the Fund hours deployment.

**The YieldBlox trade.** 95 USDC buys 9.01 shares from the pair and moves its price from 1.0414 to 106.42, 102 times over. The pair‑priced market then lends 862.87 USDC against those 9.01 shares, which are worth 9.38 at NAV. The Curb‑priced market refuses the same loan, because its limit is 8.44. When the inflated loan is liquidated, the pair raises 4.95 USDC and the market books 857.92 of bad debt.

**The same loan, liquidated both ways.** 100 shares go into each market, and each lends the most it allows. Once interest takes the loans past their limits, both are liquidated:

| | Through Curb, at NAV | Into the thin pair |
|---|---|---|
| Borrowed | 93.73 USDC | 94.50 USDC |
| Shares sold | 91.21 of 100 | 100 of 100 |
| Raised | 94.95 USDC | 9.54 USDC |
| Repaid | 93.73, in full | 9.54 |
| **Bad debt** | **0** | **84.96 USDC** |
| Liquidator's bonus | 0.94 USDC | nothing |
| Back to the borrower | 0.28 USDC and 8.79 shares | nothing |

| What | Transaction |
|---|---|
| 95 USDC moves the pair 102 times | [`7af4aa2a…`](https://stellar.expert/explorer/testnet/tx/7af4aa2a07e151de600a80d76bcb1aeb5e53d2fcea8ea8ec5c3e5ccb332c0609) |
| The pair‑priced market lends 862.87 USDC against 9.01 shares | [`c8d5c52d…`](https://stellar.expert/explorer/testnet/tx/c8d5c52d135ff2f566be8934786dd5e3cb198ff312a5041b86f4cd235f470599) |
| That loan liquidated into the pair: 4.95 raised, 857.92 bad debt | [`a22147c1…`](https://stellar.expert/explorer/testnet/tx/a22147c1924b81d1a9c09a1a9e9a54dd17d4fc6ebfe67fdf5dd53c135507af07) |
| The 100‑share loan liquidated through Curb: repaid in full | [`ecacf39c…`](https://stellar.expert/explorer/testnet/tx/ecacf39cee71c92500fa59dc125477eb0a002bfa7e44d1382c2c71986c5bbdc3) |
| The same loan liquidated into the pair: 84.96 bad debt | [`6d703644…`](https://stellar.expert/explorer/testnet/tx/6d7036441ee2659177f631619a8642fe63f584717298f4a54c24ee51e6ab87b3) |

The Curb‑priced market's refusal happens in simulation, so it sends no transaction; the run records the contract error, `OverLimit`. Every later run is on the [proof page](https://github.com/0xdopewilly/curb/tree/proof#lending-demo-newest-first).

### How a market plugs in

Two calls on the Curb pool, simplified from [`contracts/demo-market/src/lib.rs`](contracts/demo-market/src/lib.rs):

```rust
// Price: the NAV, and whether it is safe to lend on.
let p = curb.preflight();                    // verdict, NAV, its age, its last move
let usable = p.verdict == Verdict::Go && p.nav > 0;

// Liquidate: sell just enough shares to Curb, at NAV minus the fee.
let shares = shares_for(debt + bonus, p.nav, max_fee).min(collateral);
let usdc = curb.exit(&market, &shares, &0);  // in the same transaction, at any hour
```

The market must be an approved holder of the fund token, like anyone who holds it (`desk.approve(market)` in the demo). Suppose Curb's pool does not hold enough free USDC. Then `exit` fails, and so does the whole liquidation (`SaleFailed`). Nothing moves, and the loan can be liquidated again once lenders add USDC or a settlement comes in. The test [`when_curb_cannot_pay_the_liquidation_fails_whole`](contracts/demo-market/src/test.rs) checks this.

### What is demo here

The two markets and the pair are small stand‑ins for a real lending protocol such as Blend: one collateral, one rate, no lender shares. That keeps the comparison about the price source and nothing else. Their on‑chain metadata says DEMO. The keeper liquidates any loan past its limit in either market, for example one a visitor left mid‑run. It covers whatever a liquidation into the pair could not repay, so the market can keep lending, then puts the pair back at NAV when it is more than 0.5% away. The same idea on Blend's own pool contract is in [On Blend](#on-blend).

## On Blend

Blend is the lending protocol most of Stellar uses, and the YieldBlox pool was a Blend pool. So Curb also runs under **Blend's own pool contract**, unchanged, on testnet. The [On Blend page](https://curb-exit.vercel.app/blend) reads it live.

| | |
|---|---|
| **The pool** | Blend v2's published code, deployed through Blend's pool factory by [`scripts/blend-deploy.sh`](scripts/blend-deploy.sh): "Curb TBILL‑D", which lends USDC against the demo fund at a 90% collateral factor. Its backstop, emitter and factory are Blend's code too. CI fetches each of them from testnet and checks its hash against Blend's. |
| **Its price** | Blend reads every price from one SEP‑40 oracle. Ours is [`contracts/blend-oracle`](contracts/blend-oracle), an adapter with no admin: USDC at 1.00, the fund at Curb's NAV feed. A trade cannot move it. |
| **Its liquidations** | Blend sells collateral by Dutch auction. For 200 blocks (about 17 minutes) the collateral on offer grows 0.5% a block. After that the debt the filler repays shrinks 0.5% a block. Whatever it has shrunk by stays on the borrower's loan after the collateral behind it has gone: unpaid, and once the loan has no collateral left, Blend books it as bad debt for the pool's backstop. A liquidator who can sell the collateral at NAV, at any hour, fills before block 200 and repays the auctioned debt in full. The [keeper](scripts/keeper.sh) does exactly that: it starts the auction, fills it, and sells the shares to Curb with `exit`. Any Blend liquidator can do the same. |

**The first liquidation, 26 Dec 2026.** A borrower posted 100 TBILL‑D and borrowed 93.83 USDC, the most Blend allows. Eight minutes later interest had taken the loan under its limit. The keeper started Blend's auction for 60% of it (Blend liquidates part of a loan, enough to make it healthy again), filled it at block 199 of 200, repaid all 56.30 USDC of that debt, and took 56.42 shares. It sold them to Curb at NAV for 58.79 USDC. With only the thin pair to sell into, those 56.42 shares fetch 8.85 USDC. A liquidator with no other buyer waits until the debt has shrunk to that, at block 369, and 47.45 USDC of it, 84%, is left unpaid.

| What | Transaction |
|---|---|
| A borrower posts 100 TBILL‑D on Blend's pool and borrows 93.83 USDC | [`d364da10…`](https://stellar.expert/explorer/testnet/tx/d364da10a6ee44e6dec9e206546ba8ff8ae502a372621f041a165df28872a1f8) |
| The loan is under its limit: the keeper starts Blend's auction for 60% of it | [`35762fd8…`](https://stellar.expert/explorer/testnet/tx/35762fd84a10a8be09973ba1a9ccf6704f00a46635ab43d9d7ece825cd70a7f7) |
| The keeper fills at block 199: repays 56.30 USDC, takes 56.42 shares | [`9cecb915…`](https://stellar.expert/explorer/testnet/tx/9cecb915de2021690c416b07c82493fa7a3e6dcbb5803d592ff978d7c82ff360) |
| It sells them to Curb at NAV for 58.79 USDC | [`63897796…`](https://stellar.expert/explorer/testnet/tx/63897796eee3f7563282f9d479259a588e092d3c41a78bc9bb42b5d590285449) |

Every hour the proof does it again from two fresh wallets, a borrower and a liquidator ([`web/e2e/blend.mjs`](web/e2e/blend.mjs)), and the borrower then repays the rest so the pool ends the run as it started. Every run is on the [proof page](https://github.com/0xdopewilly/curb/tree/proof#blend-liquidations-newest-first).

**How a Blend liquidator uses Curb.** One `submit` to the Blend pool, then one call to Curb:

```rust
// Fill the auction, repay the debt it hands over, take the collateral out.
blend_pool.submit(&me, &me, &me, &vec![&env,
    Request { request_type: 6, address: borrower, amount: 100 },    // fill all of the auction
    Request { request_type: 5, address: usdc, amount: debt },       // repay that debt
    Request { request_type: 3, address: fund, amount: i128::MAX },  // withdraw the shares
]);
// Sell the shares at NAV, at any hour, paid in the same ledger.
let usdc_out = curb.exit(&me, &shares, &min_out);
```

**What is ours here, not Blend's.** The oracle adapter, and the backstop's assets. A Blend pool goes active only once its backstop holds enough backstop LP tokens. On Blend's shared testnet backstop that is about $64k of BLND:USDC LP, more than Blend's faucet hands out. So our pool has its own backstop, deployed from Blend's backstop code, holding an LP made by Blend's comet factory from a test token (BACKSTOP) and USDC. The pool's lending USDC is ours too. Its USDC rate is set high, about 100% a year, so that a loan at its limit goes under within minutes and the proof can liquidate one every hour.

## On‑chain proof

### Every hour, a fresh visitor uses the live app

A job, [`.github/workflows/proof.yml`](.github/workflows/proof.yml), runs every hour from :23 UTC. It opens https://curb-exit.vercel.app in a headless browser as a brand‑new visitor and:

1. makes a fresh wallet and activates it with Friendbot;
2. on the **10‑min demo** clock, adds trustlines, gets demo shares and **exits 10 shares at NAV**;
3. **lends** the USDC it was paid, then **withdraws** it;
4. switches to the **Fund hours** clock in place and **exits 10 TBILL‑D** there too;
5. follows the demo exit on‑chain until the pool has **handed the shares to the issuer desk**, the ticket has **settled**, and a crank has **collected the USDC** back into the pool;
6. from another fresh wallet, **replays the YieldBlox trade** against the two lending markets, then liquidates **the same loan** in both ([`web/e2e/lending.mjs`](web/e2e/lending.mjs));
7. opens the **Collateral page** with one more fresh wallet and presses **Liquidate it yourself**, as a visitor would. It passes only if Curb's side repays in full and the pair's side books bad debt;
8. alongside the rest, **liquidates a loan on Blend's own pool contract** from two more fresh wallets ([`web/e2e/blend.mjs`](web/e2e/blend.mjs)): one borrows at the limit, the other starts Blend's auction once the loan is under, fills it before block 200 so the debt is repaid in full, and sells the shares to Curb. The borrower then repays the rest.

Each run appends its transaction hashes to [`runs.jsonl`](https://github.com/0xdopewilly/curb/blob/proof/runs.jsonl) on the `proof` branch and rewrites the [proof page](https://github.com/0xdopewilly/curb/tree/proof): totals, then a row per run linking every transaction on stellar.expert. The job needs no secrets: each run makes its own wallet, and the crank needs no rights. The scripts are [`web/e2e/flight.mjs`](web/e2e/flight.mjs), [`web/e2e/cycle.mjs`](web/e2e/cycle.mjs), [`web/e2e/lending.mjs`](web/e2e/lending.mjs) and [`web/e2e/blend.mjs`](web/e2e/blend.mjs), and you can run them yourself. The proof page shows the pass rate over the last 24 hours, the last 7 days, since the 21 Dec fixes and all time.

The proof has caught a real outage. From 16 to 21 Dec the lending demo failed in most runs: an RPC answer sometimes left out a transaction's return value, which stopped runs with their loans open, and the keeper that should have closed those loans could not see them, because the RPC searches only about 14 hours of events per query. Both are fixed, the stuck loans are closed, and the [proof page](https://github.com/0xdopewilly/curb/tree/proof#incidents) explains it in full. The failed runs stay in the log.

Hourly runs use no DEX liquidity: a run's USDC comes from its own exit. Each exit is 10 shares, so a month of runs uses a small part of the mock desk's cash reserve. The lending runs send their leftover USDC back to the desk.

### Live contracts

Stellar testnet. Full addresses are in [`deployments/`](deployments).

| | Fund hours (`testnet.json`) | 10‑min demo (`testnet-rapid.json`) |
|---|---|---|
| Pool | [`CBN2HDCG…3EUUYU`](https://stellar.expert/explorer/testnet/contract/CBN2HDCGGLZV32HDBTHPWU6UPXKTX6BEONDK7S27Q3RAVXQUB63EUUYU) | [`CDCH42YZ…XQGKKRG`](https://stellar.expert/explorer/testnet/contract/CDCH42YZNNWCNIFA5F2BAH27FQ4VZ7MTGJZKDFOGIE6PJM7NSXQGKKRG) |
| NAV feed (SEP‑40) | [`CAP6L2AT…242FMG`](https://stellar.expert/explorer/testnet/contract/CAP6L2ATMQFPKGJ43AEUGKMYDC4P54S4VZD3BWEEJEQGQ64KOH242FMG) | [`CD5CY3U6…SQQ5EI3`](https://stellar.expert/explorer/testnet/contract/CD5CY3U6UENCQ4LNY5HZ5AJ4SXSGM46RU3GBPXZVMKGJWGGZ3SQQ5EI3) |
| Issuer desk (mock) | [`CAMJOUOX…GTKBTH`](https://stellar.expert/explorer/testnet/contract/CAMJOUOXT6XHCXLYJBJ7FLQHR46HWMI6HZLB55ZWXMO66SMJ6ZGTKBTH) | [`CCRZ4QV7…RM565B`](https://stellar.expert/explorer/testnet/contract/CCRZ4QV7L2P35MO3EEOWA2X3QO322IWRE5UALCOGWL754MHSS4RM565B) |
| Fund token (SAC) | [`CD3DC6ST…VD6W6N2`](https://stellar.expert/explorer/testnet/contract/CD3DC6ST2MQVAGWALHRH4SXKAV5Q6UU3HRO6KWNAY4ZNIW3BNVD6W6N2) TBILLD | [`CCDY4MDD…SLPBUN`](https://stellar.expert/explorer/testnet/contract/CCDY4MDD7WXFINOA6RBJUXHBXSGMTVAALSLD2SZUDHNTYBHN74SLPBUN) TBILLX |
| Thin pair (demo) | [`CDXZSOTW…NZRF2X`](https://stellar.expert/explorer/testnet/contract/CDXZSOTWQLIP5JYQ44EQO3ZSA3V3QBA6LXJ43OQUDSPQQKNIT6NZRF2X) | [`CAQYEJ7I…PURLK5`](https://stellar.expert/explorer/testnet/contract/CAQYEJ7I5LT5L6LEWRE5J2OOT3QX4JOC2HJOSWSBOGB4FZEYO6PURLK5) |
| Market priced by the pair (demo) | [`CDXBBNN3…XWZIEY`](https://stellar.expert/explorer/testnet/contract/CDXBBNN36PK3C3UO6LL26RJZBNFV2PL5CB75NRWPNXMR4ZE27VXWZIEY) | [`CAD5NW36…FN5T3R`](https://stellar.expert/explorer/testnet/contract/CAD5NW36HPUTNWEQBBDTFZSMEBUKRIQRKJAUXF5VVQY3RM37WJFN5T3R) |
| Market priced by Curb (demo) | [`CABRJ35J…LOBYUD`](https://stellar.expert/explorer/testnet/contract/CABRJ35JXTWGYIAIWYQED4OGQHLWE2KLITBOAGSV35XQJRXH72LOBYUD) | [`CDSZK7WP…UPVFRE`](https://stellar.expert/explorer/testnet/contract/CDSZK7WPR2KRA7AS6JPMQCSUOUHUXF77YOLEW64TUKQWWMQAXMUPVFRE) |
| USDC (SAC) | [`CBIELTK6…MXQDAMA`](https://stellar.expert/explorer/testnet/contract/CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA), Circle's testnet issuer `GBBD47IF…LLFLA5` | same |

Blend, on the Fund hours deployment. Blend's own code unless marked; full addresses under `blend` in [`deployments/testnet.json`](deployments/testnet.json).

| | |
|---|---|
| Pool "Curb TBILL‑D" (Blend v2 pool) | [`CA72PKNL…R2GGBQ`](https://stellar.expert/explorer/testnet/contract/CA72PKNLLFJIBSB5BEF6GKILSZE2DVQQ4C2OHL7LQAQTRKDCKGR2GGBQ) |
| Oracle: Curb's NAV for Blend (ours) | [`CA7Y3CXB…TUYAMW`](https://stellar.expert/explorer/testnet/contract/CA7Y3CXBNGYUH5DDQY5J4QCAFWUCRBKJVWCLQ45ZYZHLU2E4G3TUYAMW) |
| Backstop | [`CDEVKNJJ…3GPWKZQ`](https://stellar.expert/explorer/testnet/contract/CDEVKNJJZD2PTIRRXZWTHYQZGNJIGEYSFT5PBUOFTMATN5URU3GPWKZQ) |
| Pool factory | [`CBSMR6KR…ZL2OKM6`](https://stellar.expert/explorer/testnet/contract/CBSMR6KRMQRDW3Z26OY2ZPKVFHO3RMHQXO6FTJANUDILIPFITZL2OKM6) |
| Emitter | [`CAOGEV3P…EYUNKDW`](https://stellar.expert/explorer/testnet/contract/CAOGEV3PUPDIHPTDBB2SCJ7PFWQVYFDOOCPEHZZYMKZH743XTEYUNKDW) |
| Backstop LP (Blend's comet) | [`CASV6OY5…ODISNA`](https://stellar.expert/explorer/testnet/contract/CASV6OY52AUXXR26XUCRHYM35SKELVSEWZKZHMIGL4HFITOXKTODISNA) |

### Landmark transactions

The first of each step, from the launch on 2026‑12‑14.

Fund hours:

| What | Transaction |
|---|---|
| Lender A deposits 20,000 USDC | [`54e20c52…`](https://stellar.expert/explorer/testnet/tx/54e20c5297cff1b9308c7729e4dcfcc1f027ec7f761a49bf8924e437acf10762) |
| Lender B deposits 15,000 USDC | [`9c52d67e…`](https://stellar.expert/explorer/testnet/tx/9c52d67e4f49a7df9972a9c02aec07f6aa913ecc903cb15042c2df1dfd8f752b) |
| A holder exits 400 TBILL‑D for 416.34 USDC (Monday, window open) | [`1cece4a0…`](https://stellar.expert/explorer/testnet/tx/1cece4a064155b1ad42c18c90c3ece319b524b0f8f07f47d043e584e5cf78709) |
| A wallet with no special rights cranks: ticket #1, 400 shares struck at NAV 1.041279, settles Tuesday 09:00 New York | [`1a30d83a…`](https://stellar.expert/explorer/testnet/tx/1a30d83af0bec8aaf0656f08ee175e8805aa135908006e12157813bd9cde8b09) |
| Tuesday, after settlement: the keeper collects 416.51 USDC for ticket #1, and lenders keep the 0.17 USDC fee | [`8cc11115…`](https://stellar.expert/explorer/testnet/tx/8cc111152638e86d352456a4dfcc0c59b717186e270c3eba8dc7f68a5993f780) |

10‑min demo:

| What | Transaction |
|---|---|
| Lender C deposits 20,000 USDC | [`cafba1f7…`](https://stellar.expert/explorer/testnet/tx/cafba1f7c8ee8f16c6421b002fb4645794f8247f72d062e60cee35173f2493e9) |
| A holder exits 250 TBILL‑X for 260.22 USDC | [`fc07246e…`](https://stellar.expert/explorer/testnet/tx/fc07246e03f3ceac1e333da3e9ebfa3c59bfaea194b99578eba3a208971c3e98) |
| The keeper cranks in the window: ticket #1 | [`baa23ed8…`](https://stellar.expert/explorer/testnet/tx/baa23ed8b5fa43220d76a1d14d57a90d85a33596cb3de2b5e7a7065cfabd8339) |
| Five minutes later the ticket has settled; the next crank collects 260.32 USDC into the pool, and lenders keep the 0.10 USDC fee | [`e94b9f46…`](https://stellar.expert/explorer/testnet/tx/e94b9f46ce0ba139454acc07882f47765d1f1ad4f83e59c4f9d684382f243e9e) |

### Check it yourself

Every number in the app is read from the chain. To read a pool directly with [stellar-cli](https://developers.stellar.org/docs/tools/cli):

```bash
POOL=CDCH42YZNNWCNIFA5F2BAH27FQ4VZ7MTGJZKDFOGIE6PJM7NSXQGKKRG   # the 10-min demo pool
stellar keys generate reader --network testnet --fund            # any funded account can read
stellar contract invoke --id $POOL --source reader --network testnet --send=no -- state
stellar contract invoke --id $POOL --source reader --network testnet --send=no -- tickets
stellar contract invoke --id $POOL --source reader --network testnet --send=no -- preflight
```

Or open a pool on stellar.expert and read its events: `exit`, `deposit`, `withdraw`, `submitted` (shares handed to the desk) and `collected` (USDC back).

The lending markets read the same way:

```bash
MARKET=CDSZK7WPR2KRA7AS6JPMQCSUOUHUXF77YOLEW64TUKQWWMQAXMUPVFRE   # the 10-min demo's market priced by Curb
stellar contract invoke --id $MARKET --source reader --network testnet --send=no -- state
stellar contract invoke --id $MARKET --source reader --network testnet --send=no -- price
```

## The market

### Tokenized funds already live on Stellar

| | Value | Source |
|---|---|---|
| Real‑world assets on Stellar | $4.92B | [rwa.xyz](https://app.rwa.xyz/networks/stellar), 15 Dec 2026 |
| Spiko (EU and US T‑bill funds) | $2.5B | same page, by platform |
| Franklin Templeton (BENJI, the OnChain U.S. Government Money Fund) | $1.2B | same page, by platform |
| Ondo (USDY) | $540.7M | same page, by platform |
| Tokenized US Treasury funds, every chain | $14.77B | [rwa.xyz](https://app.rwa.xyz/treasuries), 15 Dec 2026 |

### How they redeem today

| Fund | Redemption, in the issuer's words | Source |
|---|---|---|
| Franklin BENJI | "purchases and redemptions of Fund shares will only be processed during normal business hours on business days" | [SEC summary prospectus](https://www.sec.gov/Archives/edgar/data/1786958/000174177325002849/c497k.htm), 1 Aug 2025 |
| Spiko USTBL, EUTBL | Orders execute every business day; orders after the 11:30 Paris cut‑off "are deferred to the next business day's execution" | [Spiko docs](https://docs.spiko.io/embedded/distributor_api_recipes/order_lifecycle) |
| Ondo USDY on Stellar | "Manual via support, paired with USDC $5,000 minimum; each request is reviewed individually". Instant redemption exists only on other chains. | [Ondo docs](https://docs.ondo.finance/general-access-products/usdy/at-a-glance.md) |
| Etherfuse Stablebonds | "Redemptions are filled from market liquidity", and show "Insufficient Liquidity" until more arrives | [Etherfuse support](https://support.etherfuse.com/articles/7757063545-how-on-chain-purchases-work) |

These are permissioned tokens: holders sit on an allowlist that the transfer agent keeps. Curb's pool is just another approved holder, which is how the demo desk works too (`approve`). BENJI shares have been transferable peer to peer, retail included, since May 2025 ([Stellar case study](https://stellar.org/case-studies/franklin-templeton)), so a holder can hand shares to an approved pool.

### Why a DEX price is not enough

On 22 February 2026 the collateral behind a $10.97 million loss on Stellar was a tokenized Treasury. YieldBlox's pool on Blend accepted USTRY, "a yield‑bearing US Treasury stablebond from Etherfuse", whose USDC pair on the Stellar DEX had "less than $1 in hourly trading volume". One trade "pushed USTRY from ~$1.06 to ~$106.74", the oracle followed, and the inflated collateral was borrowed against ([rekt.news](https://rekt.news/yieldblox-rekt)). A fund share has one honest price a day, its NAV. Curb prices only from that.

### The same idea works elsewhere

| Who | What | When |
|---|---|---|
| Circle, for BlackRock's BUIDL | A USDC contract giving holders "a near‑instant, 24/7 BUIDL off‑ramp" | [April 2024](https://www.circle.com/en/pressroom/circle-announces-usdc-smart-contract-for-transfers-by-blackrocks-buidl-fund-investors) |
| Superstate, Invesco USTB | USDC proceeds "delivered immediately (including non‑business days, subject to available liquidity)" | [docs](https://docs.superstate.com/investors/tokenized-funds/available-funds/invesco-ustb.md) |
| Upshift Clear | Liquidity providers front instant redemptions while "the actual underlying redemption from the RWA issuer happens in the background"; launched with Superstate's USCC | [May 2026](https://www.theblock.co/post/401285/upshift-rolls-out-new-vault-platform-providing-bridging-capital-for-instant-rwa-redemptions) |

Curb is that pattern, built for Stellar: priced from a SEP‑40 NAV feed that Blend can already read, guarded inside the contract, settled by a crank anyone can call, and open source. We found no on‑chain USDC exit at NAV on Stellar that is open at all hours.

### Who it is for

- **Lending protocols** that want tokenized funds as collateral. They need an honest price and somewhere to liquidate at that price at any hour. That is the part of the YieldBlox story Curb fixes: liquidations at NAV, never at whatever a thin book prints. See [Lending against fund shares](#lending-against-fund-shares).
- **Holders** of tokenized treasury and money‑market funds (treasurers, DAOs, market makers, wallets) who need cash outside fund hours.
- **Lenders** who want a short, fee‑paying USDC position backed by fund shares valued at NAV.
- **Issuers**, whose funds become usable as collateral and cash at any hour without changing their own redemption process.

### Hard questions

**Why not the issuer?** Some issuers already offer instant redemption on other chains. Each does it for its own fund, from its own balance sheet, "subject to available liquidity" (Superstate). A lending market that takes five funds as collateral would need five integrations and five liquidity promises, and most funds on Stellar offer none yet. Curb is one pool with one interface for any fund that has a SEP‑40 NAV feed and a redemption desk. Its USDC comes from lenders who are paid for it, not from the issuer. The issuer's process does not change: Curb redeems in the normal window, like any holder.

**Permissioned tokens.** Tokenized funds keep an allowlist through their transfer agent. On Stellar that is an `AUTH_REQUIRED` asset, as the demo fund is. The Curb pool and any lending market that holds collateral must be approved holders: one approval per contract (`desk.approve` in the demo). Curb does not widen who can hold the fund. Only an approved holder can sell to it, and the pool hands shares only to the issuer's desk. A production pool would be run with, or by, a regulated partner that the transfer agent already works with.

**What do lenders earn, and what do they risk?** Each exit pays a fee, from 4 bps when the pool is idle to 34 bps when it is full. While the pool holds fund shares they keep earning the fund's yield, because they are valued at NAV. The cash comes back at settlement, one business day after the window, and can be used again. Free USDC earns nothing, so returns depend on flow, and a pool should be sized to the flow it sees. The risks are the NAV falling while shares are held, and the issuer failing to pay a ticket. The guard stops new exits on a stale or jumping NAV, and the fee is the price of the rest.

**What if Curb runs out of USDC?** Exits wait for the next settlement or new deposits, and a liquidation through Curb fails whole, so it can be tried again. Nothing is ever sold below NAV minus the fee. A lending market can keep a second venue as a fallback.

## How it works

### One exit, start to finish

```mermaid
sequenceDiagram
    autonumber
    actor H as Holder
    participant P as Curb pool
    participant F as NAV feed (SEP-40)
    participant D as Issuer desk
    actor L as Lenders
    L->>P: deposit USDC, receive CURB pool shares
    H->>P: exit(shares, min_out)
    P->>F: read NAV and run the guard
    P-->>H: USDC at NAV minus the fee, same ledger
    Note over P: the shares wait in orbit, valued at NAV
    P->>D: crank, while the window is open: hand the shares over
    D-->>P: ticket struck at NAV, settles T+1
    P->>D: crank, after settlement: collect
    D-->>P: USDC back in the pool
    L->>P: withdraw USDC, fees included
```

| Stage | What happens | Contract call |
|---|---|---|
| 01 Ignition, T+0 | The holder sells fund shares to the pool at NAV minus a fee and is paid USDC in the same ledger, about five seconds. | `pool.exit(holder, shares, min_out)` |
| 02 Orbit | The pool holds the shares. Their value follows the NAV, so lenders carry the fund's yield meanwhile. | `pool.state()` |
| 03 Re‑entry | While the issuer's window is open, anyone cranks: the pool hands every held share to the redemption desk, which strikes them at NAV and opens a ticket. | `pool.crank()` → `desk.request_redemption` |
| 04 Splashdown, T+1 | Once the ticket settles, the next crank collects the USDC back into the pool. | `pool.crank()` → `desk.claim` |

### Pricing

```
gross   = shares × NAV                      (rounded down)
u_after = (held value + in flight + gross) / total assets
fee_bps = base_bps + slope_bps × u_after²   (4 + 30·u² here)
out     = gross − gross × fee_bps / 10,000  (fee rounded up)
```

The fee as the pool fills:

| Pool used after your exit | 0% | 25% | 50% | 75% | 100% |
|---|---|---|---|---|---|
| Fee | 4 bps | 5.9 bps | 11.5 bps | 20.9 bps | 34 bps |

A worked example from the live app: exiting 100 TBILL‑D at NAV 1.041279 with the pool about 1% used gives 104.1279 USDC gross, a fee of about 4.0 bps (0.0417 USDC), and **104.09 USDC** paid.

Every rounding favours the pool, so no exit can make lenders poorer. The fee is cheap while the pool is liquid and dear for the last dollars, which is when lenders carry the most risk and when new lenders should be paid to arrive. The app quotes with a line‑for‑line port of the contract's pricing module ([`web/src/lib/pricing.ts`](web/src/lib/pricing.ts)), so the number on screen is the number the contract computes. Shared test vectors check that on every commit.

**Network fees.** Testnet and mainnet charge the same Soroban fee rates (only storage rent differs, because it depends on each network's size), so the hourly proof runs show what mainnet would charge. Median fee paid over those runs: an exit 0.0013 XLM, a deposit 0.006 XLM, a withdrawal 0.017 XLM, the crank that collects a settled ticket 0.0011 XLM, and the crank that hands shares to the desk 0.11 XLM, most of it rent for the new ticket on the ledger. Anyone can pay that last one, once per batch. Costs against mainnet's per‑transaction limits are in [`docs/SECURITY.md`](docs/SECURITY.md#costs-on-mainnets-limits).

### The NAV guard

Curb never reads a DEX price. Every exit runs a pre‑flight inside the contract and refuses unless the verdict is `Go`:

| Check | Rule |
|---|---|
| Feed sanity | The feed refuses prints that are zero or negative, from the future, not newer than the last, or more than 10% from it. |
| NAV age | Exits stop if the latest print is older than 26 hours. |
| NAV move | Exits stop if the latest print moved more than 0.50% from the one before, until the admin acknowledges that exact print. |
| Lender fairness | While the pool holds fund shares, deposits and withdrawals need the same trusted NAV, so nobody can enter or leave at a stale price. |
| Pause | The admin can pause exits and deposits. Withdrawals are never paused. |

### The crank and the keeper

`crank()` is permissionless and never needed for an exit to pay. It collects settled tickets (`try_claim`, so one bad ticket cannot block the rest) and, while the desk is open, hands every held share to the desk. The pool authorizes its own transfer with `authorize_as_current_contract`, so the caller signs nothing on the pool's behalf. Open tickets are capped at 16.

[`scripts/keeper.sh`](scripts/keeper.sh) cranks when there is work and publishes the day's NAV from a key that can do nothing else. A GitHub Actions workflow runs it every 10 minutes ([`keeper.yml`](.github/workflows/keeper.yml)), with a cron on our machine as a backup.

GitHub's own cron turned out to drop most runs on this repo: the keeper, set to every 10 minutes, ran once in its first 19 hours. So a small job, [`heartbeat.yml`](.github/workflows/heartbeat.yml), keeps time instead. It wakes once a minute and dispatches `keeper.yml` every 10 minutes and `proof.yml` once an hour, then hands over to its successor before GitHub's 6‑hour job limit. Every dispatched run keeps its own public log.

### Lenders

A deposit mints pool shares (symbol `CURB`, a SEP‑41 token built on OpenZeppelin's Stellar library) at `total assets / supply`. Total assets are free USDC, plus held fund shares at NAV, plus USDC the desk owes on open tickets. Only free USDC can be withdrawn; cash tied up in fund shares comes back at settlement. A lender's risks are the fund's NAV falling while shares are held, and the issuer failing to pay a ticket. The fee is the price of both.

## Real and mock

| | |
|---|---|
| **Real** | The pool contract, its pricing, guard and crank; the NAV feed contract (SEP‑40); Circle's testnet USDC, bought on the Stellar DEX; the fund token's compliance controls (a classic asset with `AUTH_REQUIRED`, revocable and clawback‑enabled, whose Stellar Asset Contract is administered by the desk, so only approved wallets can hold it); every transaction in the app and in the proof runs. |
| **Mock** | The fund itself (TBILL‑D and TBILL‑X, no assets behind them) and the issuer's redemption desk. The desk is our stand‑in for a transfer agent: its faucet approves any wallet and mints demo shares, which no real fund would do. Its on‑chain description says `DEMO ONLY`. |
| **Blend** | Blend v2's pool, pool factory, backstop and emitter are Blend's own published code, deployed unchanged (CI checks the hashes). Ours: the oracle adapter, the backstop's test token (BACKSTOP, in place of BLND) and the pool's liquidity. The pool's USDC rate is set high so that loans go under within minutes. |
| **Demo** | The thin pair and the two lending markets ([`contracts/demo-pair`](contracts/demo-pair), [`contracts/demo-market`](contracts/demo-market)): small on purpose, a stand‑in for a lending protocol such as Blend, labelled DEMO on‑chain. Their liquidity is ours. The pair holds 10 shares and about 10.4 USDC, like the USTRY pair, and the markets hold 1,000 to 1,500 USDC each. The keeper liquidates loans past their limit, covers the pair market's bad debt from its own USDC, and puts the pair back at NAV. |
| **Simulated** | The NAV. [`scripts/publish-nav.sh`](scripts/publish-nav.sh) publishes 1.0412 on 2026‑12‑14, accruing at 4.15% a year, as a T‑bill fund would. The guard drills in the app run in your browser using the contract's own limits; the contract's tests prove the contract refuses in the same cases (`stale_nav_stops_exits`, `a_large_move_waits_for_a_human`, `lenders_cannot_trade_on_a_bad_nav_while_shares_are_held`). |

## Tests

| Layer | What runs | Where |
|---|---|---|
| Contracts | 116 tests: pool 43, lending market 27, issuer desk 12, thin pair 12, NAV feed 10, Blend oracle 10, shared types 2. Every limit is tested at its exact value and one step past it. | `cargo test` |
| Property tests | Random sequences of deposits, exits, withdrawals, donations, NAV prints and cranks. They check that the share price never falls except when the fund's NAV does, that the balance sheet always adds up and matches what the desk owes, that no exit pays more than the shares' NAV value, that a wind‑down lets every lender out, and that lenders lose at most rounding dust. The NAV guard is checked against a three‑line model of its rule over random print histories, and the first‑deposit donation attack never pays the donor. Over random borrows, repayments, waits and liquidations, the Curb‑priced market never books bad debt, every liquidation splits its proceeds exactly, and its cash plus what it is owed never falls below what was supplied. The thin pair's constant product never falls. | [`invariants.rs`](contracts/pool/src/test/invariants.rs), [`hardening.rs`](contracts/pool/src/test/hardening.rs), [`demo-market`](contracts/demo-market/src/test.rs), [`demo-pair`](contracts/demo-pair/src/test.rs) |
| Who signs what | Records who signed every call, then tries every privileged call on the pool, the feed and the desk with a stranger's key (refused) and the right key (accepted), including real upgrades. In both lending markets, `liquidate` needs only the liquidator's signature. | [`hardening.rs`](contracts/pool/src/test/hardening.rs), [`costs.rs`](contracts/pool/src/test/costs.rs) |
| Costs | Every call on the built Wasm against mainnet's per‑transaction limits. The worst case, a crank that settles 16 tickets and opens one, uses 6.7% of the instruction limit and 61.6% of the event limit. A liquidation through Curb uses 1.2% of the instruction limit and 9.9% of the event limit. | [`costs.rs`](contracts/pool/src/test/costs.rs), [market](contracts/demo-market/src/test/costs.rs), [table](docs/SECURITY.md#costs-on-mainnets-limits) |
| Mutation testing | cargo-mutants makes 743 small wrong edits to the seven contract crates, one at a time, and runs every test. Of the 668 that compile, 658 are caught (98.5%). The other 10 cannot change behaviour, and each is explained. Earlier runs found 22 real gaps in the pool and 15 in the lending demo (untested limits, storage lifetimes, transfers of nothing), all now closed. | [`mutants.yml`](.github/workflows/mutants.yml), [results](docs/SECURITY.md#mutation-testing) |
| Deployed = built | Fetches the thirteen live contracts built from this repo from testnet and matches their SHA‑256 to this repo's build. The compiler is pinned so the build reproduces. It also fetches the Blend pool, backstop, factory, emitter and LP and matches them to Blend's published hashes. | [`scripts/verify-deployed.sh`](scripts/verify-deployed.sh) |
| Shared vectors | The pool's tests write and check 553 pricing vectors, the desk's tests 3,624 calendar vectors. `npm test` runs the app's TypeScript ports over the same files, so a port that drifts by one unit, or one second, fails CI. The Collateral page's replay maths is checked against the live testnet run, to the stroop. | [`contracts/pool/testdata/`](contracts/pool/testdata), [`contracts/issuer-desk/testdata/`](contracts/issuer-desk/testdata), [`web/test/`](web/test) |
| End to end | A first‑time visitor's whole flow in a real browser against the live contracts: activate, trustline, DEX swap, lend, trustline, demo shares, exit, withdraw. `FLOW=collateral` runs the Collateral page's liquidation the same way. | [`web/e2e/flight.mjs`](web/e2e/flight.mjs) |
| Hourly proof | The proof run above, every hour, against production, including a liquidation on Blend's own pool contract. | [`proof.yml`](.github/workflows/proof.yml), [proof log](https://github.com/0xdopewilly/curb/tree/proof) |
| CI | `cargo fmt --check`, `cargo clippy -D warnings`, the Wasm build, `cargo test` with the cost tests on that Wasm, the deployed‑code check, `npm test`, type‑check and build, on every commit. | [`ci.yml`](.github/workflows/ci.yml) |

## Run it yourself

No secrets and no environment variables needed. The app reads the live testnet contracts from `deployments/*.json`.

```bash
git clone https://github.com/0xdopewilly/curb && cd curb

# the app, against the live testnet contracts
cd web && npm ci && npm run dev          # http://localhost:5173
npm test                                 # the app's maths against the contracts' vectors

# second terminal: a first-time visitor's whole flow, real transactions
CHROME=/path/to/chrome npm run e2e

# the hourly proof run, by hand
FLOW=proof PROOF_OUT=run.json CHROME=/path/to/chrome npm run e2e
PROOF_OUT=run.json node e2e/cycle.mjs    # follows the exit until the USDC is back (up to 25 min)

# the lending demo: the YieldBlox replay and the same loan liquidated both ways
node e2e/lending.mjs                     # contract calls from a fresh wallet, about 2 min
FLOW=collateral CHROME=/path/to/chrome npm run e2e   # the same, through the Collateral page
node e2e/blend.mjs                       # a liquidation on Blend's pool from two fresh wallets, about 25 min

# the contracts (rust-toolchain.toml pins Rust 1.99.1; rustup fetches it)
cd .. && stellar contract build          # needs stellar-cli
cargo test                               # the cost tests use the Wasm just built
cargo test -p curb-pool costs -- --nocapture   # the cost table
cargo test -p curb-demo-market costs -- --nocapture
scripts/verify-deployed.sh               # the live contracts are this build
```

To deploy a stack of your own (needs [stellar-cli](https://developers.stellar.org/docs/tools/cli) identities funded by Friendbot):

```bash
for id in curb-admin curb-issuer curb-keeper curb-lender-a curb-lender-b curb-holder; do
  stellar keys generate $id --network testnet --fund
done
PUBLISHER=curb-keeper DEPLOYMENT=mine scripts/deploy.sh rapid    # writes deployments/mine.json
DEPLOYMENT=mine scripts/seed.sh                                   # liquidity, reserve, one exit
scripts/deploy-markets.sh mine                                    # the thin pair and the two lending markets
DEPLOYMENT=mine scripts/blend-deploy.sh target/wasm32v1-none/release/curb_blend_oracle.wasm   # a Blend pool priced by Curb
scripts/keeper.sh mine                                            # NAV when due, crank when there is work
cd web && VITE_DEPLOYMENT=mine npm run dev
```

## Code map

```
contracts/
  interfaces/   shared types: SEP-40 PriceFeed client, Desk client, Ticket, checked mul-div
  nav-feed/     SEP-40 feed with publish guards
  issuer-desk/  MOCK transfer agent: weekly or rapid schedule, tickets, faucet
  pool/         Curb: exit, deposit, withdraw, crank, preflight, quote, state
  demo-pair/    DEMO thin constant-product pair, the way the USTRY pair was
  demo-market/  DEMO lending market, priced by the pair or by Curb: borrow, liquidate, cover
  blend-oracle/ Curb's NAV feed in the shape Blend's pool reads (SEP-40 lastprice; USDC at one)
web/
  src/pages/    Home, Exit, Lend, Queue, Collateral, Blend, Docs
  src/lib/      pricing.ts, calendar.ts and replay.ts (ports of the contracts), Stellar clients, wallets
  e2e/          flight.mjs (browser), cycle.mjs (on-chain follow-through), lending.mjs, blend.mjs, proof-report.mjs
  test/         the shared-vector tests
scripts/        deploy.sh, seed.sh, deploy-markets.sh, blend-deploy.sh, publish-nav.sh, keeper.sh, blend.py, heartbeat-watch.sh, verify-deployed.sh
deployments/    live contract addresses
docs/           SECURITY.md (risks, costs, mutation testing, deployed = built), screens
.github/        ci.yml, heartbeat.yml (the clock), keeper.yml (every 10 min), proof.yml (hourly), mutants.yml
```

- soroban-sdk 28, OpenZeppelin `stellar-tokens` 0.8 for the pool share, `overflow-checks` on in release.
- The app: Vite, React 19, TypeScript, @stellar/stellar-sdk, Stellar Wallets Kit. Contract clients are generated from the wasm.
- [`AGENTS.md`](AGENTS.md) lists the commands and the rules the code keeps.

## Glossary

| Term | Meaning |
|---|---|
| **NAV** | Net asset value: what one fund share is worth, published by the fund once a day. |
| **Redemption window** | The hours in which the issuer accepts redemptions. Outside them a holder must wait. |
| **T+1** | Cash arrives one business day after the redemption is struck. |
| **Ticket** | The issuer desk's record of a redemption: shares, the NAV it was struck at, the USDC owed, and when it settles. |
| **Crank** | A public function anyone may call to move the queue forward: hand shares to the desk, collect settled tickets. |
| **Collateral factor** | The share of the collateral's value a market will lend: 90% in the demo markets. |
| **Liquidation** | Selling a borrower's collateral to repay a loan that has grown past its limit. Anyone may do it, for a bonus. |
| **Bad debt** | What a liquidation fails to repay. The market's lenders carry it. |
| **Utilization** | How much of the pool's value is tied up in fund shares and open tickets rather than free USDC. |
| **bps** | Basis points. 1 bp is 0.01%, so 4 bps on 100 USDC is 0.04 USDC. |
| **SEP‑40** | Stellar's standard interface for price feeds. Curb's NAV feed implements it. |
| **SEP‑41** | Stellar's standard token interface. The `CURB` pool share implements it. |
| **SAC** | Stellar Asset Contract: the contract face of a classic Stellar asset such as USDC. |
| **Trustline** | A Stellar account's opt‑in to hold an asset. |
| **Friendbot** | The testnet faucet that funds new accounts with test XLM. |

## Status and roadmap

Done:
- Contracts on testnet with real USDC and two live deployments.
- Full exit, hand‑off and settlement cycles on‑chain, proved every hour.
- Web app with its own pages for Exit, Lend and Queue, a test wallet and Stellar Wallets Kit.
- Keeper every 10 minutes and the hourly proof run, both on GitHub Actions, kept on time by a heartbeat job.
- The lending demo: two markets, one priced by a thin pair and one by Curb, the YieldBlox trade replayed and the same loan liquidated both ways, every hour on‑chain and from any visitor's wallet.
- Blend: Blend v2's own pool contract lending against the fund at Curb's NAV, with liquidations filled before the debt shrinks and sold to Curb, every hour on‑chain.

Next:
- Port to Stellar mainnet with tiny balances, behind the same declared mock fund.
- A liquidator contract that fills a Blend auction and sells to Curb in one transaction (today the keeper sends the two calls back to back).

Known limits, stated plainly:
- The admin is one key. A production pool would put it behind a multisig and a timelock.
- The keeper runs on GitHub Actions, plus a backup cron. If both stop for more than 26 hours, the guard halts exits until the next NAV print, which is the guard doing its job.
- A real fund would publish NAV from its administrator. Here our script stands in for it.
- The lending markets are demos, built to compare price sources: one collateral, one rate, no lender shares.

## License

MIT
