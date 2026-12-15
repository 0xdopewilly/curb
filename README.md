# Curb

**Exit tokenized funds at NAV, any hour.**

Curb is a USDC pool on Stellar. It buys tokenized fund shares at the fund's published price (its NAV) whenever a holder wants out, pays in the same ledger, and redeems the shares with the issuer at the next window. Lenders supply the USDC and earn the exit fees.

[![ci](https://github.com/0xdopewilly/curb/actions/workflows/ci.yml/badge.svg)](https://github.com/0xdopewilly/curb/actions/workflows/ci.yml)
[![hourly proof](https://github.com/0xdopewilly/curb/actions/workflows/proof.yml/badge.svg)](https://github.com/0xdopewilly/curb/tree/proof)
[![keeper](https://github.com/0xdopewilly/curb/actions/workflows/keeper.yml/badge.svg)](https://github.com/0xdopewilly/curb/actions/workflows/keeper.yml)

| | |
|---|---|
| **Live app** | https://curb-exit.vercel.app |
| **10‑minute demo clock** (same contracts, a fast desk) | https://curb-exit.vercel.app/exit?clock=rapid |
| **Hourly on‑chain proof** (every run, every transaction) | https://github.com/0xdopewilly/curb/tree/proof |
| **Docs** | https://curb-exit.vercel.app/docs |
| **Network** | Stellar testnet, protocol 30. Mainnet port with tiny balances planned, see [Status](#status-and-roadmap). |

Built for **Stellar Hacks: Full Orbit**.

![Curb](docs/screens/hero.png)

## Curb in one minute

- **The problem.** A tokenized money‑market fund only redeems inside its issuer's window: business days, roughly 09:00 to 16:00 New York time, with cash the next business day. That is about 35 of the week's 168 hours. Outside it, a holder either waits or sells into a thin DEX order book at whatever price is there.
- **What Curb does.** It buys the shares at any hour at the fund's own NAV, minus a small fee, and pays USDC in about five seconds. It then hands the shares to the issuer in the next window and collects the USDC back.
- **Who pays for it.** Lenders fund the pool and earn every exit fee. The fee rises as the pool fills, so the last dollar of liquidity is the best paid.
- **Why it is safe to price this way.** Curb never reads a DEX price. Every exit is priced from the NAV feed and checked by a guard inside the contract: a stale NAV or a sudden jump stops exits until a human looks.

## Contents

- [For judges: where to look](#for-judges-where-to-look)
- [Try it in two minutes](#try-it-in-two-minutes)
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

| Criterion | What to look at |
|---|---|
| **Working product** (30) | The [live app](https://curb-exit.vercel.app), with a built‑in test wallet so no extension is needed. The [hourly proof log](https://github.com/0xdopewilly/curb/tree/proof): a headless browser uses the live app every hour and records every transaction. A [keeper](.github/workflows/keeper.yml) keeps both deployments running every 10 minutes. |
| **Innovation** (25) | Pricing from a SEP‑40 NAV feed, never a DEX. A pre‑flight guard inside the contract. A permissionless crank that hands shares to the issuer and collects settlement. A pool share whose value counts shares in orbit and USDC owed on tickets. See [How it works](#how-it-works). |
| **Market fit** (25) | $4.92B of real‑world assets already live on Stellar, and the funds among them redeem on business days, by hand, or from a thin DEX. Instant exits at NAV are proven on other chains (Circle for BUIDL, Superstate, Upshift). Stellar's own $10.97M YieldBlox loss came from pricing a tokenized Treasury off a thin DEX. See [The market](#the-market). |
| **Code quality** (20) | 67 contract tests, including property tests over random sequences and a model of the NAV guard. Every privileged call is tried with a stranger's key. Mutation testing scores 99.5%: of 416 deliberate bugs, the tests catch all but 2, and those 2 cannot change behaviour. Costs measured on the real Wasm against mainnet's limits. The six live contracts are byte for byte this repo's build, checked in CI. 4,177 shared vectors pin the app's TypeScript maths to the contracts. See [Tests](#tests), [risks](docs/SECURITY.md) and [`AGENTS.md`](AGENTS.md). |

## Try it in two minutes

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

## On‑chain proof

### Every hour, a fresh visitor uses the live app

A job, [`.github/workflows/proof.yml`](.github/workflows/proof.yml), runs every hour from :23 UTC. It opens https://curb-exit.vercel.app in a headless browser as a brand‑new visitor and:

1. makes a fresh wallet and activates it with Friendbot;
2. on the **10‑min demo** clock, adds trustlines, gets demo shares and **exits 10 shares at NAV**;
3. **lends** the USDC it was paid, then **withdraws** it;
4. switches to the **Fund hours** clock in place and **exits 10 TBILL‑D** there too;
5. follows the demo exit on‑chain until the pool has **handed the shares to the issuer desk**, the ticket has **settled**, and a crank has **collected the USDC** back into the pool.

Each run appends its transaction hashes to [`runs.jsonl`](https://github.com/0xdopewilly/curb/blob/proof/runs.jsonl) on the `proof` branch and rewrites the [proof page](https://github.com/0xdopewilly/curb/tree/proof): totals, then a row per run linking every transaction on stellar.expert. The job needs no secrets: each run makes its own wallet, and the crank needs no rights. The scripts are [`web/e2e/flight.mjs`](web/e2e/flight.mjs) and [`web/e2e/cycle.mjs`](web/e2e/cycle.mjs), and you can run them yourself.

Hourly runs use no DEX liquidity: a run's USDC comes from its own exit. Each exit is 10 shares, so a month of runs uses a small part of the mock desk's cash reserve.

### Live contracts

Stellar testnet. Full addresses are in [`deployments/`](deployments).

| | Fund hours (`testnet.json`) | 10‑min demo (`testnet-rapid.json`) |
|---|---|---|
| Pool | [`CBN2HDCG…3EUUYU`](https://stellar.expert/explorer/testnet/contract/CBN2HDCGGLZV32HDBTHPWU6UPXKTX6BEONDK7S27Q3RAVXQUB63EUUYU) | [`CDCH42YZ…XQGKKRG`](https://stellar.expert/explorer/testnet/contract/CDCH42YZNNWCNIFA5F2BAH27FQ4VZ7MTGJZKDFOGIE6PJM7NSXQGKKRG) |
| NAV feed (SEP‑40) | [`CAP6L2AT…242FMG`](https://stellar.expert/explorer/testnet/contract/CAP6L2ATMQFPKGJ43AEUGKMYDC4P54S4VZD3BWEEJEQGQ64KOH242FMG) | [`CD5CY3U6…SQQ5EI3`](https://stellar.expert/explorer/testnet/contract/CD5CY3U6UENCQ4LNY5HZ5AJ4SXSGM46RU3GBPXZVMKGJWGGZ3SQQ5EI3) |
| Issuer desk (mock) | [`CAMJOUOX…GTKBTH`](https://stellar.expert/explorer/testnet/contract/CAMJOUOXT6XHCXLYJBJ7FLQHR46HWMI6HZLB55ZWXMO66SMJ6ZGTKBTH) | [`CCRZ4QV7…RM565B`](https://stellar.expert/explorer/testnet/contract/CCRZ4QV7L2P35MO3EEOWA2X3QO322IWRE5UALCOGWL754MHSS4RM565B) |
| Fund token (SAC) | [`CD3DC6ST…VD6W6N2`](https://stellar.expert/explorer/testnet/contract/CD3DC6ST2MQVAGWALHRH4SXKAV5Q6UU3HRO6KWNAY4ZNIW3BNVD6W6N2) TBILLD | [`CCDY4MDD…SLPBUN`](https://stellar.expert/explorer/testnet/contract/CCDY4MDD7WXFINOA6RBJUXHBXSGMTVAALSLD2SZUDHNTYBHN74SLPBUN) TBILLX |
| USDC (SAC) | [`CBIELTK6…MXQDAMA`](https://stellar.expert/explorer/testnet/contract/CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA), Circle's testnet issuer `GBBD47IF…LLFLA5` | same |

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

- **Holders** of tokenized treasury and money‑market funds (treasurers, DAOs, market makers, wallets) who need cash outside fund hours.
- **Lenders** who want a short, fee‑paying USDC position backed by fund shares valued at NAV.
- **Lending protocols** that need somewhere to liquidate fund collateral at NAV at any hour. That is what makes lending against these tokens safe, and it is the part of the YieldBlox story Curb fixes: liquidations at NAV, never at whatever a thin book prints.
- **Issuers**, whose funds become usable as collateral and cash at any hour without changing their own redemption process.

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
| **Simulated** | The NAV. [`scripts/publish-nav.sh`](scripts/publish-nav.sh) publishes 1.0412 on 2026‑12‑14, accruing at 4.15% a year, as a T‑bill fund would. The guard drills in the app run in your browser using the contract's own limits; the contract's tests prove the contract refuses in the same cases (`stale_nav_stops_exits`, `a_large_move_waits_for_a_human`, `lenders_cannot_trade_on_a_bad_nav_while_shares_are_held`). |

## Tests

| Layer | What runs | Where |
|---|---|---|
| Contracts | 67 tests: pool 43, issuer desk 12, NAV feed 10, shared types 2. Every limit is tested at its exact value and one step past it. | `cargo test` |
| Property tests | Random sequences of deposits, exits, withdrawals, donations, NAV prints and cranks. They check that the share price never falls except when the fund's NAV does, that the balance sheet always adds up and matches what the desk owes, that no exit pays more than the shares' NAV value, that a wind‑down lets every lender out, and that lenders lose at most rounding dust. The NAV guard is checked against a three‑line model of its rule over random print histories, and the first‑deposit donation attack never pays the donor. | [`invariants.rs`](contracts/pool/src/test/invariants.rs), [`hardening.rs`](contracts/pool/src/test/hardening.rs) |
| Who signs what | Records who signed every call, then tries every privileged call on the pool, the feed and the desk with a stranger's key (refused) and the right key (accepted), including real upgrades. | [`hardening.rs`](contracts/pool/src/test/hardening.rs), [`costs.rs`](contracts/pool/src/test/costs.rs) |
| Costs | Every call on the built Wasm against mainnet's per‑transaction limits. The worst case, a crank that settles 16 tickets and opens one, uses 6.7% of the instruction limit and 61.6% of the event limit. | [`costs.rs`](contracts/pool/src/test/costs.rs), [table](docs/SECURITY.md#costs-on-mainnets-limits) |
| Mutation testing | cargo-mutants makes 461 small wrong edits to the contracts, one at a time, and runs every test. 99.5% of the 416 that compile are caught. The first run found 22 real gaps (untested limits and storage lifetimes), now closed; the 2 left cannot change behaviour and are explained. | [`mutants.yml`](.github/workflows/mutants.yml), [results](docs/SECURITY.md#mutation-testing) |
| Deployed = built | Fetches the six live contracts from testnet and matches their SHA‑256 to this repo's build. The compiler is pinned so the build reproduces. | [`scripts/verify-deployed.sh`](scripts/verify-deployed.sh) |
| Shared vectors | The pool's tests write and check 553 pricing vectors, the desk's tests 3,624 calendar vectors. `npm test` runs the app's TypeScript ports over the same files, so a port that drifts by one unit, or one second, fails CI. | [`contracts/pool/testdata/`](contracts/pool/testdata), [`contracts/issuer-desk/testdata/`](contracts/issuer-desk/testdata), [`web/test/`](web/test) |
| End to end | A first‑time visitor's whole flow in a real browser against the live contracts: activate, trustline, DEX swap, lend, trustline, demo shares, exit, withdraw. | [`web/e2e/flight.mjs`](web/e2e/flight.mjs) |
| Hourly proof | The proof run above, every hour, against production. | [`proof.yml`](.github/workflows/proof.yml), [proof log](https://github.com/0xdopewilly/curb/tree/proof) |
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

# the contracts (rust-toolchain.toml pins Rust 1.99.1; rustup fetches it)
cd .. && stellar contract build          # needs stellar-cli
cargo test                               # the cost tests use the Wasm just built
cargo test -p curb-pool costs -- --nocapture   # the cost table
scripts/verify-deployed.sh               # the live contracts are this build
```

To deploy a stack of your own (needs [stellar-cli](https://developers.stellar.org/docs/tools/cli) identities funded by Friendbot):

```bash
for id in curb-admin curb-issuer curb-keeper curb-lender-a curb-lender-b curb-holder; do
  stellar keys generate $id --network testnet --fund
done
PUBLISHER=curb-keeper DEPLOYMENT=mine scripts/deploy.sh rapid    # writes deployments/mine.json
DEPLOYMENT=mine scripts/seed.sh                                   # liquidity, reserve, one exit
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
web/
  src/pages/    Home, Exit, Lend, Queue, Docs
  src/lib/      pricing.ts and calendar.ts (ports of the contracts), Stellar clients, wallets
  e2e/          flight.mjs (browser), cycle.mjs (on-chain follow-through), proof-report.mjs
  test/         the shared-vector tests
scripts/        deploy.sh, seed.sh, publish-nav.sh, keeper.sh, heartbeat-watch.sh, verify-deployed.sh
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

Next:
- Port to Stellar mainnet with tiny balances, behind the same declared mock fund.
- Lending against fund shares, with Curb as the liquidation venue (Blend).

Known limits, stated plainly:
- The admin is one key. A production pool would put it behind a multisig and a timelock.
- The keeper runs on GitHub Actions, plus a backup cron. If both stop for more than 26 hours, the guard halts exits until the next NAV print, which is the guard doing its job.
- A real fund would publish NAV from its administrator. Here our script stands in for it.

## License

MIT
