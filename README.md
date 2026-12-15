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

Updated 2026-12-15 18:35 UTC.

| Runs | Passed | Full cycles proved | Exits paid | Transactions | Exit → USDC back in the pool (median) |
|---|---|---|---|---|---|
| 5 | 5 | 5 | 10 | 50 | 11.4 min |

## Runs, newest first

| Run (UTC) | Result | Demo exit | Lend | Withdraw | Ticket | Hand‑off to desk | Settled and collected | Exit → home | Fund hours exit |
|---|---|---|---|---|---|---|---|---|---|
| [2026-12-15 18:23](https://github.com/0xdopewilly/curb/actions/runs/49614162955) | pass | [`08efcbd4`](https://stellar.expert/explorer/testnet/tx/08efcbd407fbae326990be11a1d52d727380e63dfe3c8759fa13f33b0d7875ac) | [`b9ad43b9`](https://stellar.expert/explorer/testnet/tx/b9ad43b983de8a08016e148f35fa9c947e2ebb7d84ba301a3628c360b0d618eb) | [`2b2eda29`](https://stellar.expert/explorer/testnet/tx/2b2eda29a6964f946e0e31777b51aab0334a3047ef81f47b377bc3de6af27c18) | #12 | [`29cf5390`](https://stellar.expert/explorer/testnet/tx/29cf5390aa87f5460412ffaa7fb587473cb2380f320faa412eebb69aee77fe12) | [`b7553039`](https://stellar.expert/explorer/testnet/tx/b75530395afa9268b44e7539df6d54874988401def2793192fd004a99eb79fd3) 10.41 USDC | 11.4 min | [`1b0d48f6`](https://stellar.expert/explorer/testnet/tx/1b0d48f63c8fae696f704dfcab7ffea50d882509a7291e245a1ab0cd2acb4624) |
| [2026-12-15 17:23](https://github.com/0xdopewilly/curb/actions/runs/49601599182) | pass | [`41e0bba9`](https://stellar.expert/explorer/testnet/tx/41e0bba977881a5ba79705c9bbf32c5baa6581a6b4da8db8937def849fafd397) | [`ea4e8a44`](https://stellar.expert/explorer/testnet/tx/ea4e8a445d3b3368eb5ff39d3623fcf3b520b96e2e2c34cdb3c9c31806e73314) | [`fca352d8`](https://stellar.expert/explorer/testnet/tx/fca352d897a6f4e225932ee0785b633673927b89888d2a2a8384fd3fedbcccdf) | #11 | [`9359160d`](https://stellar.expert/explorer/testnet/tx/9359160d1f6846ca2b73c3723c259c09e855936a40dd8aa60bfde0438b96feb0) | [`0cbb40b6`](https://stellar.expert/explorer/testnet/tx/0cbb40b6bf1cde4e2b72b64f006ab449303be132e34a49b530c78b187345c04f) 10.41 USDC | 11.8 min | [`ade0c0b8`](https://stellar.expert/explorer/testnet/tx/ade0c0b8217a611a079c7aed6efbae8f2b732e7b194f9d7fd67008d2774a694c) |
| [2026-12-15 16:03](https://github.com/0xdopewilly/curb/actions/runs/49583933260) | pass | [`086c265c`](https://stellar.expert/explorer/testnet/tx/086c265c7bbd610e9a51718c1bc5c0bfe5e07e02ae6ad6bdffb556ae3953d74c) | [`fb24d878`](https://stellar.expert/explorer/testnet/tx/fb24d878199d7ac498701c4b9790c610d10a2428ee0951b0c6d3f592fd133cb1) | [`c0870640`](https://stellar.expert/explorer/testnet/tx/c08706404b97c53a148b0c7771bc045b20f53b88b995b1268a5d32f4a263b22f) | #10 | [`dbea787d`](https://stellar.expert/explorer/testnet/tx/dbea787dcbd4b57bffcce1763c7b2ff14e34b129db5a14878be00d31beeaa67d) | [`95fdf51f`](https://stellar.expert/explorer/testnet/tx/95fdf51fd3de86c97d2257973f3a71334cb52d1f67a9016bd7223f10c8534b61) 10.41 USDC | 12.1 min | [`f4bb5a1a`](https://stellar.expert/explorer/testnet/tx/f4bb5a1aae404b8fd2b964abb73968377a3f35491c969f0b4310e2ec91c94ddc) |
| [2026-12-14 23:36](https://github.com/0xdopewilly/curb/actions/runs/49421000451) | pass | [`78bb9a4f`](https://stellar.expert/explorer/testnet/tx/78bb9a4fb086a69fa8a18b649d2e36c294710a0e10a2b7741afe0c4bdc503e09) | [`95ba6114`](https://stellar.expert/explorer/testnet/tx/95ba61148027733be022d75ea2d820b1963f43f9faa6871bb87f58494902ec20) | [`364caa9c`](https://stellar.expert/explorer/testnet/tx/364caa9c9d9282bf26589c3216572519769639d585595f78c716b83e6e0cc7a4) | #9 | [`23b987b1`](https://stellar.expert/explorer/testnet/tx/23b987b1db9c16899f167ed43db61859ac702ba6fcec5ef08d5f19b7aec16260) | [`207bbd5d`](https://stellar.expert/explorer/testnet/tx/207bbd5db9760c8b3df413419e1b1653066f235784e32c593f44090f8f2b5b45) 10.41 USDC | 7.9 min | [`fec2aae0`](https://stellar.expert/explorer/testnet/tx/fec2aae0e428ef2c8da1409e4a0c15cd9dd4f8d811629f15970f659bcc22da6e) |
| 2026-12-14 23:26 | pass | [`962289df`](https://stellar.expert/explorer/testnet/tx/962289dfc0ad12b8c0e01dc290947fd0e9ceb475d53e02ef5d8799ec7b0094b3) | [`a3eee828`](https://stellar.expert/explorer/testnet/tx/a3eee828acb19342a49c5bd7de3bf8b5c22d9a0ce3d1aae19e58c0059f919edd) | [`46efb8d0`](https://stellar.expert/explorer/testnet/tx/46efb8d0e5880f9315dac105bd1fe763806b873059d66195aec346d79ecfe7be) | #8 | [`427c5b9e`](https://stellar.expert/explorer/testnet/tx/427c5b9e2a4d8aead44167ece7b5ab1f92b6d0d9c97b59d2186caab73f0d226d) | [`f816f9e5`](https://stellar.expert/explorer/testnet/tx/f816f9e5d5abdfa22684f6e5e4e84669c80377f746b00d2c56ef05e2e200de0c) 10.41 USDC | 8.6 min | [`b0492657`](https://stellar.expert/explorer/testnet/tx/b04926574041625d20f1ff1188134f2ee77deb68861af3b78726f6a6cb28be90) |
