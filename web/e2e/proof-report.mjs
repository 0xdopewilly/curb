// Turns the hourly proof log into a readable page.
//
//   node e2e/proof-report.mjs <dir>     reads <dir>/runs.jsonl, writes <dir>/README.md and <dir>/status.json
//
// The proof branch of the repository holds the three files; GitHub shows README.md on the branch page.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = process.argv[2] ?? ".";
const REPO = "https://github.com/0xdopewilly/curb";
const EXPLORER = "https://stellar.expert/explorer/testnet";

const runs = readFileSync(join(dir, "runs.jsonl"), "utf8")
  .split("\n")
  .filter(Boolean)
  .map((l) => JSON.parse(l))
  .sort((a, b) => (a.started < b.started ? 1 : -1));

const tx = (hash) => (hash ? `[\`${hash.slice(0, 8)}\`](${EXPLORER}/tx/${hash})` : "–");
const when = (iso) => (iso ? iso.slice(0, 16).replace("T", " ") : "–");
const step = (r, clock, re) => r.steps?.find((s) => s.clock === clock && re.test(s.label));
const passed = (r) => r.ok && r.cycle?.ok;

function hashes(r) {
  const set = new Set((r.steps ?? []).filter((s) => s.ok && s.tx).map((s) => s.tx));
  for (const k of ["handoff", "collect"]) if (r.cycle?.[k]?.by === "this proof run") set.add(r.cycle[k].tx);
  return set;
}

const total = runs.length;
const good = runs.filter(passed).length;
const cycles = runs.filter((r) => r.cycle?.ok);
const txCount = runs.reduce((n, r) => n + hashes(r).size, 0);
const exits = runs.reduce((n, r) => n + (r.steps ?? []).filter((s) => s.ok && /^Escape/.test(s.label)).length, 0);
const mins = cycles.map((r) => r.cycle.minutes).sort((a, b) => a - b);
const median = mins.length ? mins[Math.floor(mins.length / 2)] : null;
const updated = new Date().toISOString();

function result(r) {
  if (passed(r)) return "pass";
  const bad = (r.steps ?? []).find((s) => !s.ok);
  const why = bad ? `${bad.label}: ${bad.msg}` : r.error ?? r.cycle?.error ?? "incomplete";
  return `FAIL · ${why.replace(/\|/g, "/").slice(0, 70)}`;
}

const rows = runs.slice(0, 240).map((r) => {
  const c = r.cycle ?? {};
  const cells = [
    r.actions ? `[${when(r.started)}](${r.actions})` : when(r.started),
    result(r),
    tx(step(r, "rapid", /^Escape/)?.tx),
    tx(step(r, "rapid", /^Lend/)?.tx),
    tx(step(r, "rapid", /^Withdraw/)?.tx),
    c.ticket ? `#${c.ticket}` : "–",
    c.handoff ? `${tx(c.handoff.tx)}${c.handoff.by === "this proof run" ? "" : " (keeper)"}` : "–",
    c.collect ? `${tx(c.collect.tx)} ${c.collect.usdc} USDC${c.collect.by === "this proof run" ? "" : " (keeper)"}` : "–",
    c.minutes != null ? `${c.minutes} min` : "–",
    tx(step(r, "weekly", /^Escape/)?.tx),
  ];
  return `| ${cells.join(" | ")} |`;
});

const md = `# Curb · hourly on‑chain proof

Every hour a scheduled job opens the live app, [curb-exit.vercel.app](https://curb-exit.vercel.app), in a headless browser as a brand‑new visitor and uses it for real on Stellar testnet. Every row below is a set of real, signed transactions you can open on stellar.expert.

**What one run does**

1. Makes a fresh wallet in the browser and activates it with Friendbot.
2. On the **10‑min demo** clock: adds the TBILL‑X and USDC trustlines, gets demo fund shares, and **exits 10 shares at NAV**, paid in USDC in the same ledger.
3. **Lends** that USDC to the pool, then **withdraws** it.
4. Switches to the **Fund hours** clock in place and **exits 10 TBILL‑D** there too. Those shares wait in the pool for the next weekly window.
5. Follows the demo exit on‑chain until it is home: the pool **hands the shares to the issuer desk**, which strikes a ticket at NAV; five minutes later the ticket **settles** and a crank **collects the USDC** back into the pool. The job cranks itself when there is work (anyone may). When the keeper got there first, the row says so.

The fund and its issuer desk are declared mocks (see [Real and mock](${REPO}#real-and-mock)). The pool, the NAV feed, USDC and every transaction are real.

Job: [\`.github/workflows/proof.yml\`](${REPO}/blob/main/.github/workflows/proof.yml) · scripts: [\`web/e2e/flight.mjs\`](${REPO}/blob/main/web/e2e/flight.mjs), [\`web/e2e/cycle.mjs\`](${REPO}/blob/main/web/e2e/cycle.mjs) · raw log: [\`runs.jsonl\`](runs.jsonl)

## Totals

Updated ${when(updated)} UTC.

| Runs | Passed | Full cycles proved | Exits paid | Transactions | Exit → USDC back in the pool (median) |
|---|---|---|---|---|---|
| ${total} | ${good} | ${cycles.length} | ${exits} | ${txCount} | ${median != null ? `${median} min` : "–"} |

## Runs, newest first

| Run (UTC) | Result | Demo exit | Lend | Withdraw | Ticket | Hand‑off to desk | Settled and collected | Exit → home | Fund hours exit |
|---|---|---|---|---|---|---|---|---|---|
${rows.join("\n")}
${runs.length > 240 ? `\nOlder runs are in [\`runs.jsonl\`](runs.jsonl).\n` : ""}`;

writeFileSync(join(dir, "README.md"), md);
writeFileSync(
  join(dir, "status.json"),
  JSON.stringify(
    {
      updated,
      runs: total,
      passed: good,
      cycles: cycles.length,
      exits,
      transactions: txCount,
      medianMinutes: median,
      last: runs[0] && { started: runs[0].started, ok: passed(runs[0]), actions: runs[0].actions ?? null },
    },
    null,
    2,
  ) + "\n",
);
console.log(`${total} runs, ${good} passed, ${cycles.length} cycles, ${txCount} transactions`);
