// The lending demo, on-chain, from a brand-new wallet: the two markets that
// differ only in their price source (scripts/deploy-markets.sh), side by side.
//
//   1. The YieldBlox trade, replayed. Buy fund shares on the thin pair with
//      95 USDC: its price jumps about a hundredfold. Post the shares bought in
//      the market priced by the pair and borrow against them: it lends
//      hundreds. Post the same shares in the market priced by Curb and ask for
//      the same loan: it refuses (simulated against the live ledger, so the
//      refusal costs nothing). Then unwind: sell back, let the pair-priced
//      market liquidate the loan into the pair (it books the loss as bad
//      debt), cover that bad debt with the borrowed USDC, put the pair back.
//
//   2. The same loan in both markets. Post 100 shares, borrow the limit, wait
//      for interest to take it past the line, liquidate. Curb's market sells
//      just enough shares to Curb at NAV and repays in full. The pair's
//      market sells every share into the pair and books most of the loan as
//      bad debt.
//
// Leftover USDC goes back to the issuer's desk, which funds the redemptions
// these runs cause. No secrets: the wallet is new each run, funded by
// Friendbot; every call here is open to anyone.
//
//   node e2e/lending.mjs
//
// Environment: DEPLOYMENT (default testnet), RPC_URL, HORIZON_URL,
// PROOF_OUT (adds the result to a proof run's JSON as `lending`).
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { Asset, contract, Horizon, Keypair, Networks, Operation, rpc, TransactionBuilder } from "@stellar/stellar-sdk";

const RPC = process.env.RPC_URL ?? "https://soroban-testnet.stellar.org";
const HORIZON = process.env.HORIZON_URL ?? "https://horizon-testnet.stellar.org";
const DEPLOYMENT = process.env.DEPLOYMENT ?? "testnet";
const OUT = process.env.PROOF_OUT;
const UNIT = 10_000_000n;

const dep = JSON.parse(readFileSync(new URL(`../../deployments/${DEPLOYMENT}.json`, import.meta.url), "utf8"));
if (!dep.lending) throw new Error(`deployments/${DEPLOYMENT}.json has no lending demo: run scripts/deploy-markets.sh`);
const L = dep.lending;
const t0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1).padStart(6)}s]`, ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const usd = (x) => (Number(x) / 1e7).toFixed(2);
const price = (x) => (Number(x) / 1e14).toFixed(4);

const result = { deployment: DEPLOYMENT, started: new Date().toISOString(), ok: false, steps: [] };
class FailedOnChain extends Error {
  constructor(label, hash) {
    super(`${label}: failed on chain (${hash})`);
  }
}
function finish(code) {
  result.finished = new Date().toISOString();
  result.seconds = Math.round((Date.now() - t0) / 1000);
  if (OUT) {
    const proof = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : {};
    proof.lending = result;
    writeFileSync(OUT, JSON.stringify(proof, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2));
  }
  log(result.ok ? "lending demo proved" : `lending demo FAILED: ${result.error}`);
  process.exit(code);
}

async function retry(fn, what, tries = 6) {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (i >= tries) throw new Error(`${what}: ${e.message ?? e}`);
      await sleep(2_500 * i);
    }
  }
}

try {
  const server = new rpc.Server(RPC);
  const horizon = new Horizon.Server(HORIZON);
  // WALLET_SECRET reuses a wallet (to finish an interrupted run); SAVE_KEY
  // writes a new one's secret to that file, never to the log.
  const kp = process.env.WALLET_SECRET ? Keypair.fromSecret(process.env.WALLET_SECRET) : Keypair.random();
  if (process.env.SAVE_KEY) writeFileSync(process.env.SAVE_KEY, kp.secret() + "\n", { mode: 0o600 });
  const me = kp.publicKey();
  result.wallet = me;
  await retry(async () => {
    const r = await fetch(`https://friendbot.stellar.org/?addr=${me}`);
    if (!r.ok) throw new Error(`friendbot ${r.status}`);
  }, "friendbot");
  log(`wallet ${me}`);

  // Trustlines for USDC and the fund token: one classic transaction.
  await retry(async () => {
    const acct = await horizon.loadAccount(me);
    const tx = new TransactionBuilder(acct, { fee: "10000", networkPassphrase: Networks.TESTNET })
      .addOperation(Operation.changeTrust({ asset: new Asset("USDC", dep.usdc.issuer) }))
      .addOperation(Operation.changeTrust({ asset: new Asset(dep.fund.code, dep.fund.issuer) }))
      .setTimeout(120)
      .build();
    tx.sign(kp);
    await horizon.submitTransaction(tx);
  }, "trustlines");

  const opts = { rpcUrl: RPC, networkPassphrase: Networks.TESTNET, publicKey: me, ...contract.basicNodeSigner(kp, Networks.TESTNET) };
  const client = (id, name) => retry(() => contract.Client.from({ ...opts, contractId: id }), `${name} client`);
  const [desk, pool, pair, dex, curb, usdc] = await Promise.all([
    client(dep.desk, "desk"),
    client(dep.pool, "pool"),
    client(L.pair, "pair"),
    client(L.dex, "pair-priced market"),
    client(L.curb, "Curb-priced market"),
    client(dep.usdc.contract, "USDC"),
  ]);

  /**
   * Simulates, signs and sends one call; records it as a step. A call that
   * simulated cleanly and then failed on chain nearly always ran short of
   * rent: a contract's lifetime crossed its extension threshold between
   * simulating and applying. Nothing changed but the fee, so simulate again.
   */
  async function step(label, build, note = () => "") {
    let sent, hash, value;
    for (let attempt = 1; ; attempt++) {
      sent = await retry(async () => (await build()).signAndSend(), label, 4);
      hash = sent.sendTransactionResponse?.hash ?? sent.getTransactionResponse?.txHash;
      try {
        if (sent.getTransactionResponse?.status === "FAILED") throw new FailedOnChain(label, hash);
        value = await resultOf(sent, hash, label);
        break;
      } catch (e) {
        if (!(e instanceof FailedOnChain) || attempt === 3) throw e;
        log(`${label}: failed on chain (${hash?.slice(0, 8)}), simulating again`);
      }
    }
    const msg = note(value);
    result.steps.push({ label, ok: true, tx: hash, msg });
    log(`${label}${msg ? `: ${msg}` : ""}  ${hash?.slice(0, 8)}`);
    return value;
  }
  /**
   * The call's return value. Some RPC answers leave it out of a successful
   * transaction's meta, and the SDK then fails reading it; the transaction
   * has landed, so ask again instead of stopping halfway through a run.
   */
  async function resultOf(sent, hash, label) {
    try {
      return sent.result;
    } catch (e) {
      for (let i = 1; hash && i <= 6; i++) {
        await sleep(2_000 * i);
        const r = await server.getTransaction(hash).catch(() => null);
        if (r?.status === "FAILED") throw new FailedOnChain(label, hash);
        if (r?.status === "SUCCESS" && r.returnValue) return sent.assembled.options.parseResultXdr(r.returnValue);
      }
      throw new Error(`${label}: landed (${hash}) but its result could not be read: ${e.message ?? e}`);
    }
  }
  /** A read: simulated, nothing signed. */
  const view = async (build) => (await retry(build, "read")).result;

  await step("Get 1,000 demo fund shares", () => desk.faucet({ holder: me }));
  const q = await view(() => pool.quote({ shares: 100n * UNIT }));
  await step("Exit 100 shares to Curb for USDC", () => pool.exit({ holder: me, shares: 100n * UNIT, min_out: q.out }), (out) => `${usd(out)} USDC`);

  // ---------------------------------------------------------------- replay
  const nav = (await view(() => curb.price())).price;
  const start = await view(() => pair.reserves());
  const spot0 = await view(() => pair.spot());
  const dexReserve0 = (await view(() => dex.state())).reserve;
  const pump = 95n * UNIT;
  const bought = await step("Replay: buy on the thin pair with 95 USDC", () => pair.buy({ trader: me, usdc_in: pump, min_shares: 0n }), (s) => `${usd(s)} shares`);
  const spot1 = await view(() => pair.spot());
  log(`pair price ${price(spot0)} -> ${price(spot1)} (${(Number(spot1) / Number(spot0)).toFixed(0)}x); NAV ${price(nav)}`);

  await step("Replay: post them in the market priced by the pair", () => dex.deposit({ borrower: me, shares: bought }));
  const dexLoan = await view(() => dex.loan({ borrower: me }));
  const ask = dexLoan.limit < dexReserve0 ? dexLoan.limit : dexReserve0;
  await step("Replay: borrow against the pair's price", () => dex.borrow({ borrower: me, amount: ask }), () => `${usd(ask)} USDC lent`);

  await step("Replay: post the same shares in the market priced by Curb", () => curb.deposit({ borrower: me, shares: bought }));
  const curbLoan = await view(() => curb.loan({ borrower: me }));
  // Simulated only: the market's answer, against the live ledger, for free.
  const attempt = await retry(() => curb.borrow({ borrower: me, amount: ask }), "simulate the same loan");
  const simError = rpc.Api.isSimulationError(attempt.simulation) ? String(attempt.simulation.error) : "";
  if (!/Error\(Contract, #2\)/.test(simError)) throw new Error(`the Curb-priced market did not refuse: ${simError || "it would have lent"}`);
  const refusal = "OverLimit";
  result.steps.push({ label: "Replay: ask the Curb-priced market for the same loan", ok: true, msg: `refused (OverLimit): its limit is ${usd(curbLoan.limit)} USDC` });
  log(`Curb-priced market refuses ${usd(ask)} USDC; limit ${usd(curbLoan.limit)}`);

  // Unwind: the price comes back, the pair-priced market liquidates the loan
  // into the pair and books the loss, the borrowed USDC covers it.
  await step("Unwind: sell the shares back to the pair", () => pair.sell({ trader: me, shares_in: bought, min_usdc: 0n }), (u) => `${usd(u)} USDC`);
  const replayLiq = await step("Unwind: the pair-priced market liquidates into the pair", () => dex.liquidate({ liquidator: me, borrower: me }), (l) => `raised ${usd(l.proceeds)}, bad debt ${usd(l.bad_debt)}`);
  if (replayLiq.bad_debt > 0n)
    await step("Unwind: cover that bad debt with the borrowed USDC", () => dex.cover({ from: me, amount: replayLiq.bad_debt }));
  await step("Unwind: take the shares out of the Curb-priced market", () => curb.withdraw({ borrower: me, shares: bought }));

  /** Buys back what a liquidation sold into the pair, so its reserves return to where they started. */
  async function restorePair(label) {
    const r = await view(() => pair.reserves());
    if (r.fund <= start.fund) return;
    const out = r.fund - start.fund;
    const fee = BigInt(await view(() => pair.fee_bps()));
    const net = (r.usdc * out + start.fund - 1n) / start.fund;
    const amountIn = (net * 10_000n + (10_000n - fee) - 1n) / (10_000n - fee) + 1n;
    await step(label, () => pair.buy({ trader: me, usdc_in: amountIn, min_shares: 0n }), () => `${usd(amountIn)} USDC`);
  }
  await restorePair("Unwind: put the pair back");

  result.replay = {
    nav,
    spotBefore: spot0,
    spotAfter: spot1,
    pump,
    bought,
    dexLimit: dexLoan.limit,
    lent: ask,
    curbLimit: curbLoan.limit,
    curbRefused: refusal,
    badDebt: replayLiq.bad_debt,
  };

  // -------------------------------------------------- the same loan, twice
  const SHARES = 100n * UNIT;
  async function openAtLimit(m, name) {
    await step(`Loan: post 100 shares in the market priced by ${name}`, () => m.deposit({ borrower: me, shares: SHARES }));
    const limit = (await view(() => m.loan({ borrower: me }))).limit;
    await step(`Loan: borrow the limit from the market priced by ${name}`, () => m.borrow({ borrower: me, amount: limit }), () => `${usd(limit)} USDC`);
    return limit;
  }
  const curbBorrowed = await openAtLimit(curb, "Curb");
  const dexBorrowed = await openAtLimit(dex, "the pair");
  // A few seconds of 8% interest takes a loan at its limit past it.
  for (let i = 0; i < 12; i++) {
    const [a, b] = await Promise.all([view(() => curb.loan({ borrower: me })), view(() => dex.loan({ borrower: me }))]);
    if (a.liquidatable && b.liquidatable) break;
    await sleep(3_000);
  }
  const curbLiq = await step("Liquidate through Curb at NAV", () => curb.liquidate({ liquidator: me, borrower: me }), (l) => `sold ${usd(l.shares_sold)} shares, repaid ${usd(l.repaid)}, bad debt ${usd(l.bad_debt)}`);
  const dexLiq = await step("Liquidate into the thin pair", () => dex.liquidate({ liquidator: me, borrower: me }), (l) => `sold ${usd(l.shares_sold)} shares, repaid ${usd(l.repaid)}, bad debt ${usd(l.bad_debt)}`);
  if (dexLiq.bad_debt > 0n) await step("Cover the pair-priced market's bad debt", () => dex.cover({ from: me, amount: dexLiq.bad_debt }));
  await restorePair("Put the pair back");
  const left = (await view(() => curb.loan({ borrower: me }))).collateral;
  if (left > 0n) await step("Take back the shares Curb did not need", () => curb.withdraw({ borrower: me, shares: left }));

  result.loan = {
    shares: SHARES,
    curb: { borrowed: curbBorrowed, ...curbLiq },
    dex: { borrowed: dexBorrowed, ...dexLiq },
  };
  if (curbLiq.bad_debt !== 0n) throw new Error(`Curb's market booked bad debt: ${usd(curbLiq.bad_debt)}`);
  if (curbLiq.repaid < curbBorrowed) throw new Error("Curb's market did not repay the loan in full");

  // Leftover USDC back to the desk that pays this run's redemptions.
  const cash = await view(() => usdc.balance({ id: me }));
  if (cash > 0n) await step("Return leftover USDC to the issuer's desk", () => usdc.transfer({ from: me, to: dep.desk, amount: cash }), () => `${usd(cash)} USDC`);

  result.ok = true;
  finish(0);
} catch (e) {
  result.error = String(e?.message ?? e).slice(0, 400);
  finish(1);
}
