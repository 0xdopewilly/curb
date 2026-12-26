// A Blend liquidation, start to finish, on Blend's own pool contract
// (scripts/blend-deploy.sh): the pool prices the fund from Curb's NAV feed,
// and the liquidator sells what it takes to Curb.
//
//   1. A borrower (a fresh wallet) posts 100 fund shares and borrows right up
//      to Blend's limit. The pool's steep USDC rate takes the loan under that
//      limit within minutes.
//   2. A liquidator (another fresh wallet) asks Blend, every 15 seconds, to
//      start a liquidation auction. Blend refuses until the loan is under.
//   3. The liquidator fills the auction at block 195 of 200: it repays the
//      auctioned debt in full and takes the collateral, which Blend has grown
//      to the debt plus its bonus. It sells those shares to Curb at once.
//   4. For contrast, the pair's live quote for the same shares: a liquidator
//      who could only sell there fills when the debt has shrunk to that quote,
//      and the rest of the auctioned debt is left unpaid.
//   5. The borrower repays what is left of the loan and takes its remaining
//      shares back, so the pool ends the run as it started.
//
// No secrets: both wallets are new each run, funded by Friendbot; every call
// is open to anyone. Takes about 25 minutes, most of it Blend's auction.
//
//   node e2e/blend.mjs
//
// Environment: DEPLOYMENT (default testnet), RPC_URL, HORIZON_URL, FILL_AT
// (default 195), PROOF_OUT (writes the result there as `blend`).
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { Asset, contract, Horizon, Keypair, Networks, Operation, rpc, TransactionBuilder } from "@stellar/stellar-sdk";

const RPC = process.env.RPC_URL ?? "https://soroban-testnet.stellar.org";
const HORIZON = process.env.HORIZON_URL ?? "https://horizon-testnet.stellar.org";
const DEPLOYMENT = process.env.DEPLOYMENT ?? "testnet";
const OUT = process.env.PROOF_OUT;
const FILL_AT = Number(process.env.FILL_AT ?? 192); // sent then, it lands 2 or 3 blocks later
const UNIT = 10_000_000n;
const SHARES = 100n * UNIT;
const RATE = 10n ** 12n;

const dep = JSON.parse(readFileSync(new URL(`../../deployments/${DEPLOYMENT}.json`, import.meta.url), "utf8"));
if (!dep.blend) throw new Error(`deployments/${DEPLOYMENT}.json has no Blend pool: run scripts/blend-deploy.sh`);
const B = dep.blend;
const USDC = dep.usdc.contract;
const FUND = dep.fund.contract;
const t0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1).padStart(7)}s]`, ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const usd = (x) => (Number(x) / 1e7).toFixed(2);
// The SDK hands Soroban maps back as arrays of [key, value] pairs.
const get = (m, k) => {
  if (m instanceof Map) return m.get(k);
  if (Array.isArray(m)) return m.find(([key]) => String(key) === String(k))?.[1];
  return m?.[k];
};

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
    proof.blend = result;
    writeFileSync(OUT, JSON.stringify(proof, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2));
  }
  log(result.ok ? "Blend liquidation proved" : `Blend liquidation FAILED: ${result.error}`);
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

const server = new rpc.Server(RPC);
const horizon = new Horizon.Server(HORIZON);
const latest = () => retry(async () => (await server.getLatestLedger()).sequence, "latest ledger");

/** A fresh wallet with trustlines for USDC and the fund, and contract clients signing as it. */
async function wallet(role) {
  const kp = Keypair.random();
  const me = kp.publicKey();
  await retry(async () => {
    const r = await fetch(`https://friendbot.stellar.org/?addr=${me}`);
    if (!r.ok) throw new Error(`friendbot ${r.status}`);
  }, "friendbot");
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
  const [blend, desk, curb, usdc, fund] = await Promise.all([
    client(B.pool, "Blend pool"),
    client(dep.desk, "desk"),
    client(dep.pool, "Curb"),
    client(USDC, "USDC"),
    client(FUND, "fund"),
  ]);
  log(`${role}: ${me}`);
  result[role] = me;
  return { me, blend, desk, curb, usdc, fund };
}

/**
 * Simulates, signs and sends one call; records it as a step. A call that
 * simulated cleanly and then failed on chain nearly always ran short of rent,
 * so simulate again (as e2e/lending.mjs does).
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
  const ledger = (await server.getTransaction(hash).catch(() => null))?.ledger;
  const msg = note(value, ledger);
  result.steps.push({ label, ok: true, tx: hash, ledger, msg });
  log(`${label}${msg ? `: ${msg}` : ""}  ${hash?.slice(0, 8)}${ledger ? ` @${ledger}` : ""}`);
  return { value, ledger, hash };
}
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
const view = async (build) => (await retry(build, "read")).result;

try {
  const [borrower, liquidator] = [await wallet("borrower"), await wallet("liquidator")];
  const oracle = await retry(() => contract.Client.from({ rpcUrl: RPC, networkPassphrase: Networks.TESTNET, contractId: B.blendOracle }), "oracle client");

  // ------------------------------------------------------------ the loan
  await step("Borrower: get 1,000 demo fund shares", () => borrower.desk.faucet({ holder: borrower.me }));
  const nav = (await view(() => oracle.lastprice({ asset: { tag: "Stellar", values: [FUND] } }))).price;
  const res = await view(() => borrower.blend.get_reserve({ asset: FUND }));
  const cFactor = BigInt(res.config.c_factor);
  // Blend lends up to collateral x NAV x c_factor and wants health of at least
  // 1.00001 after the borrow; stay a hair inside that.
  const limit = (((SHARES * nav) / 10n ** 14n) * cFactor) / 10_000_000n;
  const borrow = (limit * 1_000_000n) / 1_000_012n;
  result.nav = nav;
  await step(
    `Borrower: post 100 shares on Blend, borrow ${usd(borrow)} USDC (the limit)`,
    () =>
      borrower.blend.submit({
        from: borrower.me,
        spender: borrower.me,
        to: borrower.me,
        requests: [
          { address: FUND, amount: SHARES, request_type: 2 },
          { address: USDC, amount: borrow, request_type: 4 },
        ],
      }),
    () => `at NAV ${(Number(nav) / 1e14).toFixed(4)} from Curb's feed`,
  );

  // The liquidator's working capital: USDC from selling faucet shares to Curb.
  await step("Liquidator: get 1,000 demo fund shares", () => liquidator.desk.faucet({ holder: liquidator.me }));
  const q = await view(() => liquidator.curb.quote({ shares: SHARES }));
  await step("Liquidator: sell 100 to Curb for working USDC", () => liquidator.curb.exit({ holder: liquidator.me, shares: SHARES, min_out: q.out }), (o) => `${usd(o)} USDC`);
  const fundBefore = await view(() => liquidator.fund.balance({ id: liquidator.me }));

  // ------------------------------------------------------------ the auction
  // The keeper may start it first; either way, wait for one to exist.
  let auction = null;
  let startedBy = "the keeper";
  for (let i = 0; i < 120 && !auction; i++) {
    const existing = await retry(() => liquidator.blend.get_auction({ auction_type: 0, user: borrower.me }), "read auction");
    if (!rpc.Api.isSimulationError(existing.simulation)) {
      auction = existing.result;
      break;
    }
    for (const percent of [60, 50, 70, 40]) {
      const sim = await retry(
        () => liquidator.blend.new_auction({ auction_type: 0, user: borrower.me, bid: [USDC], lot: [FUND], percent }),
        "simulate auction",
      );
      if (rpc.Api.isSimulationError(sim.simulation)) continue;
      const { value } = await step(
        `Liquidator: the loan is under its limit, start Blend's auction for ${percent}% of it`,
        () => liquidator.blend.new_auction({ auction_type: 0, user: borrower.me, bid: [USDC], lot: [FUND], percent }),
      );
      auction = value;
      startedBy = "this run";
      result.percent = percent;
      break;
    }
    if (!auction) await sleep(15_000);
  }
  if (!auction) throw new Error("the loan never went under its limit");
  const start = Number(auction.block);
  const bidD = BigInt(get(auction.bid, USDC) ?? 0n);
  const lotB = BigInt(get(auction.lot, FUND) ?? 0n);
  if (!bidD || !lotB) throw new Error(`could not read the auction: ${JSON.stringify(auction, (_, v) => (typeof v === "bigint" ? v.toString() : v))}`);
  log(`auction from block ${start} (started by ${startedBy}): bid ${bidD} dTokens of USDC, lot ${lotB} bTokens of the fund`);
  result.auction = { start, startedBy, bid: bidD, lot: lotB };

  // Wait for block FILL_AT. Blend grows the lot 0.5% a block; at block 200 it
  // is the debt plus Blend's bonus, so a buyer at NAV fills just before.
  for (;;) {
    const now = await latest();
    if (now - start >= FILL_AT) break;
    await sleep(Math.min(30_000, Math.max(2_000, (start + FILL_AT - now) * 5_000 - 3_000)));
  }
  const dRate = BigInt((await view(() => liquidator.blend.get_reserve({ asset: USDC }))).data.d_rate);
  const owed = (bidD * dRate + RATE - 1n) / RATE;
  const repay = owed + owed / 100n + 1n; // Blend refunds whatever is over
  const fill = await step(
    "Liquidator: fill the auction before block 200, repay the debt, take the shares",
    () =>
      liquidator.blend.submit({
        from: liquidator.me,
        spender: liquidator.me,
        to: liquidator.me,
        requests: [
          { address: borrower.me, amount: 100n, request_type: 6 },
          { address: USDC, amount: repay, request_type: 5 },
          { address: FUND, amount: 10n ** 17n, request_type: 3 },
        ],
      }),
    (_, ledger) => (ledger ? `landed at block ${ledger - start} of 200` : ""),
  );
  const fillBlock = fill.ledger ? fill.ledger - start : null;
  if (fillBlock !== null && fillBlock > 200) throw new Error(`filled at block ${fillBlock}: past 200, part of the debt was written off`);
  const seized = (await view(() => liquidator.fund.balance({ id: liquidator.me }))) - fundBefore;
  const sale = await step(
    `Liquidator: sell the ${usd(seized)} shares it took to Curb`,
    async () => {
      const qq = await view(() => liquidator.curb.quote({ shares: seized }));
      return liquidator.curb.exit({ holder: liquidator.me, shares: seized, min_out: qq.out });
    },
    (o) => `${usd(o)} USDC at NAV`,
  );

  // What the same lot would have fetched in the thin pair, and when a
  // liquidator with only that buyer would fill.
  let pair = null;
  if (dep.lending) {
    const p = await retry(() => contract.Client.from({ rpcUrl: RPC, networkPassphrase: Networks.TESTNET, contractId: dep.lending.pair }), "pair client");
    const pays = await view(() => p.quote_sell({ shares_in: seized }));
    const f = Number(pays) / Number(owed);
    pair = f >= 1 ? { pays, block: Math.ceil(200 / f), lost: 0n } : { pays, block: Math.min(400, Math.ceil(200 + (1 - f) / 0.005)), lost: owed - pays };
    log(`the pair would pay ${usd(pays)} USDC for those shares: a pair-only liquidator fills at block ${pair.block}, ${usd(pair.lost)} USDC left unpaid`);
  }
  result.liquidation = { fillBlock, repaid: owed, seized, soldFor: sale.value, pair };

  // ------------------------------------------------------------ tidy up
  const left = await view(() => borrower.blend.get_positions({ address: borrower.me }));
  const usdcReserve = await view(() => borrower.blend.get_reserve({ asset: USDC }));
  const leftD = BigInt(get(left.liabilities, usdcReserve.config.index) ?? 0n);
  const dRate2 = BigInt(usdcReserve.data.d_rate);
  const rest = (BigInt(leftD) * dRate2 + RATE - 1n) / RATE;
  await step(
    "Borrower: repay the rest of the loan and take its shares back",
    () =>
      borrower.blend.submit({
        from: borrower.me,
        spender: borrower.me,
        to: borrower.me,
        requests: [
          { address: USDC, amount: rest + rest / 100n + 1n, request_type: 5 },
          { address: FUND, amount: 10n ** 17n, request_type: 3 },
        ],
      }),
    () => `${usd(rest)} USDC`,
  );

  // Leftover USDC back to the desk that pays for the redemptions these runs cause.
  for (const w of [borrower, liquidator]) {
    const cash = await view(() => w.usdc.balance({ id: w.me }));
    if (cash > 0n) await step("Return leftover USDC to the issuer's desk", () => w.usdc.transfer({ from: w.me, to: dep.desk, amount: cash }), () => `${usd(cash)} USDC`);
  }

  result.ok = true;
  finish(0);
} catch (e) {
  result.error = String(e.message ?? e).slice(0, 600);
  console.error(e);
  finish(1);
}
