// Follows one exit through the queue on-chain, after e2e/flight.mjs (FLOW=proof):
//
//   1. hand-off: a crank, while the desk's window is open, hands the pool's shares
//      to the issuer desk, which strikes them at NAV and opens a ticket;
//   2. splashdown: once the ticket settles, a crank collects the USDC into the pool.
//
// It cranks itself whenever there is work (the crank is permissionless), from a
// fresh Friendbot account, and accepts a crank by the keeper or anyone else too.
// Reads the flight's JSON from PROOF_OUT and writes the result back as `cycle`.
//
//   PROOF_OUT=run.json node e2e/cycle.mjs
//
// Environment: DEPLOYMENT (default testnet-rapid), RPC_URL, CYCLE_MINUTES (default 25).
import { readFileSync, writeFileSync } from "node:fs";
import { contract, Keypair, Networks, rpc, scValToNative } from "@stellar/stellar-sdk";

const RPC = process.env.RPC_URL ?? "https://soroban-testnet.stellar.org";
const DEPLOYMENT = process.env.DEPLOYMENT ?? "testnet-rapid";
const OUT = process.env.PROOF_OUT;
const LIMIT = Number(process.env.CYCLE_MINUTES ?? 25) * 60_000;
if (!OUT) throw new Error("PROOF_OUT is required");

const dep = JSON.parse(readFileSync(new URL(`../../deployments/${DEPLOYMENT}.json`, import.meta.url), "utf8"));
const proof = JSON.parse(readFileSync(OUT, "utf8"));
const t0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1).padStart(6)}s]`, ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const units = (x) => (Number(x) / 1e7).toFixed(2);

function finish(cycle, code) {
  proof.cycle = { deployment: DEPLOYMENT, ...cycle };
  writeFileSync(OUT, JSON.stringify(proof, null, 2));
  log(cycle.ok ? "cycle proved" : `cycle FAILED: ${cycle.error}`);
  process.exit(code);
}

const exitStep = proof.steps.find((s) => s.ok && s.clock === "rapid" && /^Escape/.test(s.label) && s.tx);
if (!exitStep) finish({ ok: false, error: "the flight made no demo-clock exit to follow" }, 1);

const server = new rpc.Server(RPC);
async function retry(fn, what, tries = 8) {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (i >= tries) throw new Error(`${what}: ${e.message}`);
      await sleep(3_000 * i);
    }
  }
}

// Where the exit landed.
const exitTx = await retry(async () => {
  const r = await server.getTransaction(exitStep.tx);
  if (r.status !== "SUCCESS") throw new Error(r.status);
  return r;
}, "exit transaction");
log(`exit ${exitStep.tx.slice(0, 8)} in ledger ${exitTx.ledger}`);

/** The pool's events since the exit, oldest first, decoded. */
async function events() {
  const out = [];
  let cursor;
  for (let page = 0; page < 10; page++) {
    const r = await server.getEvents(
      cursor
        ? { cursor, filters: [{ type: "contract", contractIds: [dep.pool] }], limit: 200 }
        : { startLedger: exitTx.ledger, filters: [{ type: "contract", contractIds: [dep.pool] }], limit: 200 },
    );
    for (const e of r.events) {
      const topic = e.topic.map((t) => scValToNative(t));
      if (topic[0] !== "curb") continue;
      out.push({ id: e.id, kind: topic[1], key: topic[2], data: scValToNative(e.value), tx: e.txHash, ledger: e.ledger, at: e.ledgerClosedAt });
    }
    if (r.events.length < 200) break;
    cursor = r.cursor;
  }
  return out;
}

// A throwaway account to crank from: the crank needs no rights.
const kp = Keypair.random();
await retry(async () => {
  const r = await fetch(`https://friendbot.stellar.org/?addr=${kp.publicKey()}`);
  if (!r.ok) throw new Error(`friendbot ${r.status}`);
}, "friendbot");
const opts = {
  rpcUrl: RPC,
  networkPassphrase: Networks.TESTNET,
  publicKey: kp.publicKey(),
  ...contract.basicNodeSigner(kp, Networks.TESTNET),
};
const pool = await retry(() => contract.Client.from({ ...opts, contractId: dep.pool }), "pool client");
const desk = await retry(() => contract.Client.from({ ...opts, contractId: dep.desk }), "desk client");
log(`cranking from ${kp.publicKey().slice(0, 4)}…${kp.publicKey().slice(-4)} when there is work`);

const mine = new Set();
const by = (tx) => (mine.has(tx) ? "this proof run" : "the keeper or a visitor");
let exitEvent;
let submitted;
let collected;
let lastNote = "";
while (Date.now() - t0 < LIMIT) {
  try {
    const evs = await events();
    exitEvent ??= evs.find((e) => e.kind === "exit" && e.tx === exitStep.tx);
    if (exitEvent) {
      // The pool hands over everything it holds, so the first hand-off after this exit carries it.
      submitted ??= evs.find((e) => e.kind === "submitted" && e.id > exitEvent.id);
      if (submitted) collected ??= evs.find((e) => e.kind === "collected" && e.key === submitted.key && e.id > submitted.id);
    }
    if (collected) break;

    const now = Math.floor(Date.now() / 1000);
    const [state, tickets, open] = await Promise.all([
      pool.state().then((t) => t.result),
      pool.tickets().then((t) => t.result),
      desk.is_open({ at: BigInt(now) }).then((t) => t.result),
    ]);
    const due = tickets.filter((t) => !t.claimed && Number(t.settles_at) <= now);
    const work = (state.held_shares > 0n && open) || due.length > 0;
    const note = submitted
      ? `ticket #${submitted.key} settles ${new Date(Number(submitted.data.settles_at) * 1000).toISOString().slice(11, 19)} UTC`
      : open
        ? "desk open, shares in orbit"
        : "waiting for the desk's window";
    if (note !== lastNote) log(note);
    lastNote = note;
    if (work) {
      const tx = await pool.crank();
      const sent = await tx.signAndSend();
      const hash = sent.sendTransactionResponse?.hash ?? sent.getTransactionResponse?.txHash;
      if (hash) mine.add(hash);
      const r = sent.result;
      log(`crank ${hash?.slice(0, 8)}: collected ${r.settled} ticket(s), opened ticket ${r.submitted_ticket || "none"}`);
      continue;
    }
  } catch (e) {
    log(`retrying: ${String(e.message ?? e).split("\n")[0].slice(0, 160)}`);
  }
  await sleep(20_000);
}

if (!collected) {
  finish(
    {
      ok: false,
      error: submitted ? `ticket #${submitted.key} not collected in time` : "no hand-off in time",
      exit: exitEvent && { tx: exitEvent.tx, shares: units(exitEvent.data.shares), out: units(exitEvent.data.out) },
      ticket: submitted && Number(submitted.key),
      handoff: submitted && { tx: submitted.tx, by: by(submitted.tx), at: submitted.at },
    },
    1,
  );
}

const minutes = (new Date(collected.at) - new Date(exitEvent.at)) / 60_000;
finish(
  {
    ok: true,
    exit: { tx: exitEvent.tx, shares: units(exitEvent.data.shares), out: units(exitEvent.data.out), at: exitEvent.at },
    ticket: Number(submitted.key),
    ticketShares: units(submitted.data.shares),
    payout: units(submitted.data.payout),
    handoff: { tx: submitted.tx, by: by(submitted.tx), at: submitted.at },
    collect: { tx: collected.tx, by: by(collected.tx), at: collected.at, usdc: units(collected.data.payout) },
    minutes: Math.round(minutes * 10) / 10,
  },
  0,
);
