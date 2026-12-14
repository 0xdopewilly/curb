# Curb · hourly on‑chain proof

Every hour a scheduled job opens the live app, [curb-exit.vercel.app](https://curb-exit.vercel.app), in a headless browser as a brand‑new visitor and uses it for real on Stellar testnet. Every row below is a set of real, signed transactions you can open on stellar.expert.

**What one run does**

1. Makes a fresh wallet in the browser and activates it with Friendbot.
2. On the **10‑min demo** clock: adds the TBILL‑X and USDC trustlines, gets demo fund shares, and **exits 10 shares at NAV**, paid in USDC in the same ledger.
3. **Lends** that USDC to the pool, then **withdraws** it.
4. Switches to the **Fund hours** clock in place and **exits 10 TBILL‑D** there too. Those shares wait in the pool for the next weekly window.
5. Follows the demo exit on‑chain until it is home: the pool **hands the shares to the issuer desk**, which strikes a ticket at NAV; five minutes later the ticket **settles** and a crank **collects the USDC** back into the pool. The job cranks itself when there is work (anyone may). When the keeper got there first, the row says so.

The fund and its issuer desk are declared mocks (see [Real and mock](https://github.com/0xdopewilly/curb#real-and-mock)). The pool, the NAV feed, USDC and every transaction are real.

Job: [`.github/workflows/proof.yml`](https://github.com/0xdopewilly/curb/blob/main/.github/workflows/proof.yml) · scripts: [`web/e2e/flight.mjs`](https://github.com/0xdopewilly/curb/blob/main/web/e2e/flight.mjs), [`web/e2e/cycle.mjs`](https://github.com/0xdopewilly/curb/blob/main/web/e2e/cycle.mjs) · raw log: [`runs.jsonl`](runs.jsonl)

## Totals

Updated 2026-12-14 23:36 UTC.

| Runs | Passed | Full cycles proved | Exits paid | Transactions | Exit → USDC back in the pool (median) |
|---|---|---|---|---|---|
| 1 | 1 | 1 | 2 | 10 | 8.6 min |

## Runs, newest first

| Run (UTC) | Result | Demo exit | Lend | Withdraw | Ticket | Hand‑off to desk | Settled and collected | Exit → home | Fund hours exit |
|---|---|---|---|---|---|---|---|---|---|
| 2026-12-14 23:26 | pass | [`962289df`](https://stellar.expert/explorer/testnet/tx/962289dfc0ad12b8c0e01dc290947fd0e9ceb475d53e02ef5d8799ec7b0094b3) | [`a3eee828`](https://stellar.expert/explorer/testnet/tx/a3eee828acb19342a49c5bd7de3bf8b5c22d9a0ce3d1aae19e58c0059f919edd) | [`46efb8d0`](https://stellar.expert/explorer/testnet/tx/46efb8d0e5880f9315dac105bd1fe763806b873059d66195aec346d79ecfe7be) | #8 | [`427c5b9e`](https://stellar.expert/explorer/testnet/tx/427c5b9e2a4d8aead44167ece7b5ab1f92b6d0d9c97b59d2186caab73f0d226d) | [`f816f9e5`](https://stellar.expert/explorer/testnet/tx/f816f9e5d5abdfa22684f6e5e4e84669c80377f746b00d2c56ef05e2e200de0c) 10.41 USDC | 8.6 min | [`b0492657`](https://stellar.expert/explorer/testnet/tx/b04926574041625d20f1ff1188134f2ee77deb68861af3b78726f6a6cb28be90) |
