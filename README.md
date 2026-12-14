# Curb

**Exit tokenized funds at NAV, any hour.** A USDC pool on Stellar that buys tokenized fund shares at the fund's published net asset value whenever a holder wants out, then redeems them with the issuer at the next window. Lenders earn the spread.

- **Live app:** https://curb-exit.vercel.app
- **10‑minute demo clock** (same contracts, a fast desk): https://curb-exit.vercel.app/exit?clock=rapid
- **Docs:** https://curb-exit.vercel.app/docs
- Built for Stellar Hacks: Full Orbit. Runs on Stellar testnet (protocol 30). Mainnet port planned; see [Status](#status).

![Curb](docs/screens/hero.png)

## The problem

A tokenized money‑market fund redeems inside a window, typically business days 09:00 to 16:00 US Eastern, and pays the next business day. That is about 35 of the week's 168 hours. A holder who needs cash on a Saturday, or at 18:00 on a Tuesday, can wait until the window, or sell into a thin DEX book at whatever the bid happens to be.

Thin books are also why lending against these tokens is dangerous. In February 2026 one trade in a thin market moved a Stellar lending oracle and about $10M left YieldBlox's pool. A fund share has one honest price a day, its NAV, and almost nobody in DeFi prices from it.

## What Curb does

| Stage | What happens | Contract call |
|---|---|---|
| 01 Ignition, T+0 | The holder sells fund shares to the pool at NAV minus a fee and is paid USDC in the same ledger, about five seconds. | `pool.exit(holder, shares, min_out)` |
| 02 Orbit | The pool holds the shares. Their value follows the NAV, so lenders carry the fund's yield. | `pool.state()` |
| 03 Re‑entry | While the issuer's window is open, anyone cranks: the pool hands every held share to the redemption desk, which strikes them at NAV and opens a ticket. | `pool.crank()` → `desk.request_redemption` |
| 04 Splashdown, T+1 | Once the ticket settles, the next crank collects the USDC back into the pool. | `pool.crank()` → `desk.claim` |

Who it is for:

- **Holders** of tokenized treasury and money‑market funds (treasurers, DAOs, market makers, wallets) who need cash outside fund hours.
- **Lenders** who want a short, fee‑paying USDC position backed by fund shares valued at NAV.
- **Lending protocols** that need somewhere to liquidate fund collateral at NAV at any hour. That is what makes lending against these tokens safe.

On Ethereum, Circle built a contract that swaps BlackRock's BUIDL for USDC, and Ondo offers instant redemptions for its funds. We found nothing like it on Stellar.

## Try it (about five minutes)

![The launch window dial and the flight plan](docs/screens/home.png)

1. Open https://curb-exit.vercel.app/exit?clock=rapid. The **10‑min demo** clock opens a 3‑minute issuer window every 10 minutes and settles 5 minutes later, so you can watch a whole cycle.
2. Press **Connect wallet** and pick **Test wallet in this browser**: no extension needed, the app makes a testnet key and keeps it in your browser. Or pick **Stellar wallet** to use Varial (formerly Freighter), xBull, Lobstr, Albedo, Hana and others via Stellar Wallets Kit, set to **Testnet**.
3. The **Flight plan** button walks you through it, one transaction per step:
   - **Activate your testnet account** (Friendbot)
   - **Add TBILL‑X and USDC to your wallet** (trustlines)
   - **Get 1,000 demo fund shares** (the mock desk's faucet approves your wallet and mints them)
   - **Escape now**: you are paid USDC at NAV minus the fee, with `min_out` 5 bps under the quote.
4. Open **Queue** to watch the exit fly. Your shares sit in orbit until the next window. Press **Crank** yourself (anyone may), or let the keeper do it. About five minutes later the ticket settles and the next crank brings the USDC home.
5. Try the **Go / no‑go** drills: a thin‑market price spike is ignored; a stale NAV or a 3% NAV jump halts exits.
6. Open **Lend** to fuel the pool. If you have no USDC yet, a **Swap 500 test XLM for USDC** step buys Circle's testnet USDC on the Stellar DEX. Withdraw any time from free USDC.

The **Fund hours** clock (the default) is the same app on a desk that keeps US fund hours.

With the test wallet, a first‑time visitor goes from nothing to an exit paid in USDC in about a minute. We run exactly this flow headless against the live contracts: activate, USDC trustline, DEX swap, lend, fund‑token trustline, demo shares, exit, withdraw.

## Run it yourself

No secrets and no environment variables needed. The app reads the live testnet contracts from `deployments/*.json`.

```bash
git clone https://github.com/0xdopewilly/curb && cd curb

# the app, against the live testnet contracts
cd web && npm ci && npm run dev          # http://localhost:5173
CHROME=/path/to/chrome npm run e2e       # second terminal: a first-time visitor's whole flow, real txs

npm test                                 # the app's maths against the contracts' vectors

# the contracts: 51 tests, including property tests
cd .. && cargo test
stellar contract build                   # needs stellar-cli and the wasm32v1-none target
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

## Real and mock

| | |
|---|---|
| **Real** | The pool contract, its pricing, guard and crank; the NAV feed contract (SEP‑40); Circle's testnet USDC, bought on the Stellar DEX; the fund token's compliance controls (a classic asset with `AUTH_REQUIRED`, revocable and clawback‑enabled, whose Stellar Asset Contract is administered by the desk, so only approved wallets can hold it); every transaction in the app. |
| **Mock** | The fund itself (TBILL‑D and TBILL‑X, no assets behind them) and the issuer's redemption desk. The desk is our stand‑in for a transfer agent: its faucet approves any wallet and mints demo shares, which no real fund would do. Its on‑chain description says `DEMO ONLY`. |
| **Simulated** | The NAV. `scripts/publish-nav.sh` publishes 1.0412 on 2026‑12‑14, accruing at 4.15% a year, as a T‑bill fund would. The guard drills in the app run in your browser using the contract's own limits; the contract's tests prove the contract refuses in the same cases (`stale_nav_stops_exits`, `a_large_move_waits_for_a_human`, `lenders_cannot_trade_on_a_bad_nav_while_shares_are_held`). |

## Contracts

Stellar testnet. Full addresses are in [`deployments/`](deployments).

| | Fund hours (`testnet.json`) | 10‑min demo (`testnet-rapid.json`) |
|---|---|---|
| Pool | [`CBN2HDCG…3EUUYU`](https://stellar.expert/explorer/testnet/contract/CBN2HDCGGLZV32HDBTHPWU6UPXKTX6BEONDK7S27Q3RAVXQUB63EUUYU) | [`CDCH42YZ…XQGKKRG`](https://stellar.expert/explorer/testnet/contract/CDCH42YZNNWCNIFA5F2BAH27FQ4VZ7MTGJZKDFOGIE6PJM7NSXQGKKRG) |
| NAV feed (SEP‑40) | [`CAP6L2AT…242FMG`](https://stellar.expert/explorer/testnet/contract/CAP6L2ATMQFPKGJ43AEUGKMYDC4P54S4VZD3BWEEJEQGQ64KOH242FMG) | [`CD5CY3U6…SQQ5EI3`](https://stellar.expert/explorer/testnet/contract/CD5CY3U6UENCQ4LNY5HZ5AJ4SXSGM46RU3GBPXZVMKGJWGGZ3SQQ5EI3) |
| Issuer desk (mock) | [`CAMJOUOX…GTKBTH`](https://stellar.expert/explorer/testnet/contract/CAMJOUOXT6XHCXLYJBJ7FLQHR46HWMI6HZLB55ZWXMO66SMJ6ZGTKBTH) | [`CCRZ4QV7…RM565B`](https://stellar.expert/explorer/testnet/contract/CCRZ4QV7L2P35MO3EEOWA2X3QO322IWRE5UALCOGWL754MHSS4RM565B) |
| Fund token (SAC) | [`CD3DC6ST…VD6W6N2`](https://stellar.expert/explorer/testnet/contract/CD3DC6ST2MQVAGWALHRH4SXKAV5Q6UU3HRO6KWNAY4ZNIW3BNVD6W6N2) TBILLD | [`CCDY4MDD…SLPBUN`](https://stellar.expert/explorer/testnet/contract/CCDY4MDD7WXFINOA6RBJUXHBXSGMTVAALSLD2SZUDHNTYBHN74SLPBUN) TBILLX |
| USDC (SAC) | [`CBIELTK6…MXQDAMA`](https://stellar.expert/explorer/testnet/contract/CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA), Circle testnet issuer `GBBD47IF…LLFLA5` | same |

### On‑chain evidence

Fund hours:

| What | Transaction |
|---|---|
| Lender A deposits 20,000 USDC | [`54e20c52…`](https://stellar.expert/explorer/testnet/tx/54e20c5297cff1b9308c7729e4dcfcc1f027ec7f761a49bf8924e437acf10762) |
| Lender B deposits 15,000 USDC | [`9c52d67e…`](https://stellar.expert/explorer/testnet/tx/9c52d67e4f49a7df9972a9c02aec07f6aa913ecc903cb15042c2df1dfd8f752b) |
| Holder exits 400 TBILL‑D for 416.34 USDC (Monday, window open) | [`1cece4a0…`](https://stellar.expert/explorer/testnet/tx/1cece4a064155b1ad42c18c90c3ece319b524b0f8f07f47d043e584e5cf78709) |
| A wallet with no special rights cranks: ticket #1, 400 shares struck at NAV 1.041279, settles Tue 09:00 ET | [`1a30d83a…`](https://stellar.expert/explorer/testnet/tx/1a30d83af0bec8aaf0656f08ee175e8805aa135908006e12157813bd9cde8b09) |

10‑min demo:

| What | Transaction |
|---|---|
| Lender C deposits 20,000 USDC | [`cafba1f7…`](https://stellar.expert/explorer/testnet/tx/cafba1f7c8ee8f16c6421b002fb4645794f8247f72d062e60cee35173f2493e9) |
| Holder exits 250 TBILL‑X for 260.22 USDC | [`fc07246e…`](https://stellar.expert/explorer/testnet/tx/fc07246e03f3ceac1e333da3e9ebfa3c59bfaea194b99578eba3a208971c3e98) |
| Keeper cranks in the window: ticket #1 | [`baa23ed8…`](https://stellar.expert/explorer/testnet/tx/baa23ed8b5fa43220d76a1d14d57a90d85a33596cb3de2b5e7a7065cfabd8339) |
| Five minutes later the ticket settles; the next crank collects 260.32 USDC into the pool (lenders keep the 0.10 USDC fee) | [`e94b9f46…`](https://stellar.expert/explorer/testnet/tx/e94b9f46ce0ba139454acc07882f47765d1f1ad4f83e59c4f9d684382f243e9e) |

## How it works

### Pricing

```
gross   = shares × NAV                      (rounded down)
u_after = (held value + in flight + gross) / total assets
fee_bps = base_bps + slope_bps × u_after²   (4 + 30·u² here)
out     = gross − gross × fee_bps / 10,000  (fee rounded up)
```

Every rounding favours the pool, so no exit can make lenders poorer. The fee is quadratic in utilization: cheap while the pool is liquid and dear for the last dollars, which is when lenders carry the most risk and when new lenders should be paid to arrive. The app quotes with a line‑for‑line BigInt port of the contract's pricing module ([`web/src/lib/pricing.ts`](web/src/lib/pricing.ts)), so the number on screen is the number the contract computes. Shared test vectors check that on every commit (see [Code](#code)).

### The NAV guard

Curb never reads a DEX price. Every exit runs a pre‑flight inside the contract and refuses unless the verdict is `Go`:

| Check | Rule |
|---|---|
| Feed sanity | The feed refuses prints that are zero or negative, from the future, not newer than the last, or more than 10% from it. |
| NAV age | Exits stop if the latest print is older than 26 hours. |
| NAV move | Exits stop if the latest print moved more than 0.50% from the one before, until the admin acknowledges that exact print. |
| Lender fairness | While the pool holds fund shares, deposits and withdrawals need the same trusted NAV, so nobody can enter or leave at a stale price. |
| Pause | The admin can pause exits and deposits. Withdrawals are never paused. |

### The crank

`crank()` is permissionless and never needed for an exit to pay. It collects settled tickets (`try_claim`, so one bad ticket cannot block the rest) and, while the desk is open, hands every held share to the desk. The pool authorizes its own transfer with `authorize_as_current_contract`, so the caller signs nothing on the pool's behalf. Open tickets are capped at 16. [`scripts/keeper.sh`](scripts/keeper.sh) runs it when there is work, and publishes the day's NAV from a key that can do nothing else.

### Lenders

A deposit mints pool shares (symbol `CURB`, a SEP‑41 token built on OpenZeppelin's Stellar library) at `total assets / supply`, where total assets are free USDC, plus held fund shares at NAV, plus USDC the desk owes on open tickets. Only free USDC can be withdrawn. Cash tied up in fund shares comes back at settlement. A lender's risks are the fund's NAV falling while shares are held, and the issuer failing to pay a ticket; the fee is the price of both.

## Code

```
contracts/
  interfaces/   shared types: SEP-40 PriceFeed client, Desk client, Ticket, checked mul-div
  nav-feed/     SEP-40 feed with publish guards (8 tests)
  issuer-desk/  mock transfer agent: weekly or rapid schedule, tickets, faucet (12 tests)
  pool/         Curb: exit, deposit, withdraw, crank, preflight, quote (29 tests incl. property tests)
web/            Vite + React + TypeScript app; contract clients generated from the wasm
scripts/        deploy.sh, seed.sh, publish-nav.sh, keeper.sh
deployments/    live contract addresses
```

- soroban-sdk 28, OpenZeppelin `stellar-tokens` 0.8 for the pool share, `overflow-checks` on in release.
- Property tests (`contracts/pool/src/test/invariants.rs`) run random sequences of deposits, exits, withdrawals, NAV prints and cranks, and check that the share price never falls while the NAV holds, that the balance sheet always adds up, that no exit pays more than the shares' NAV value, that a wind‑down settles everything, and that lenders lose at most rounding dust.
- Shared vectors pin the app to the contracts. The pool's tests generate and check 553 pricing vectors (`contracts/pool/testdata/`), the desk's tests 3,624 calendar vectors (`contracts/issuer-desk/testdata/`), and `npm test` runs the app's TypeScript ports over the same files. A port that drifts by one unit, or one second, fails CI.
- `cargo clippy --all-targets` is clean. `npm run build` type‑checks the app.

## Status

Done:
- Contracts on testnet with real USDC and two live deployments.
- Full exit, hand‑off and settlement cycles on‑chain.
- Web app with wallet connect.
- Keeper script, run every 10 minutes by a GitHub Actions workflow ([`.github/workflows/keeper.yml`](.github/workflows/keeper.yml)).

Next:
- Port to Stellar mainnet with tiny balances, behind the same declared mock fund.
- Lending against fund shares, with Curb as the liquidation venue (Blend).

Known limits, stated plainly:
- The admin is one key. A production pool would put it behind a multisig and a timelock.
- The keeper is a scheduled GitHub Actions job, plus a backup cron. If both stop for more than 26 hours, the guard halts exits until the next NAV print, which is the guard doing its job.
- A real fund would publish NAV from its administrator. Here our script stands in for it.

## License

MIT
