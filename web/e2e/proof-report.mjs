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
// Runs from before the lending demo (15 Dec 2026) have no `lending` or `page`
// part, and runs from before 26 Dec no `blend` part.
const passed = (r) => r.ok && r.cycle?.ok && (!r.lending || r.lending.ok) && (!r.page || r.page.ok) && (!r.blend || r.blend.ok);

function hashes(r) {
  const set = new Set((r.steps ?? []).filter((s) => s.ok && s.tx).map((s) => s.tx));
  for (const k of ["handoff", "collect"]) if (r.cycle?.[k]?.by === "this proof run") set.add(r.cycle[k].tx);
  for (const s of r.lending?.steps ?? []) if (s.ok && s.tx) set.add(s.tx);
  for (const s of r.page?.steps ?? []) if (s.ok && s.tx) set.add(s.tx);
  for (const s of r.blend?.steps ?? []) if (s.ok && s.tx) set.add(s.tx);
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
const lent = runs.filter((r) => r.lending?.ok);
const usd = (x) => (x == null ? "–" : (Number(x) / 1e7).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const px = (x) => (Number(x) / 1e14).toFixed(2);
const curbLiquidations = lent.length;
const curbBadDebt = lent.reduce((n, r) => n + Number(r.lending.loan?.curb?.bad_debt ?? 0), 0);
const ltx = (r, re) => r.lending?.steps?.find((s) => re.test(s.label))?.tx;
// The lending demo's outage, 16 to 21 Dec 2026 (see Incidents below).
const outage = runs.filter((r) => !passed(r) && r.started >= "2026-12-16" && r.started < "2026-12-21T11:00");
const outageLending = outage.filter((r) => r.lending?.ok === false || r.page?.ok === false).length;

// Pass rates over a window.
const since = (iso) => runs.filter((r) => r.started >= iso);
const rate = (list) =>
  list.length ? `${list.filter(passed).length} of ${list.length} (${((100 * list.filter(passed).length) / list.length).toFixed(1)}%)` : "–";
const ago = (h) => new Date(Date.now() - h * 3_600_000).toISOString();
const FIXED = "2026-12-21T11:00";

// Blend: Blend's own pool, liquidated through Curb (web/e2e/blend.mjs).
const blended = runs.filter((r) => r.blend?.ok && r.blend.liquidation);
const btx = (r, re) => r.blend?.steps?.find((s) => re.test(s.label))?.tx;
const blendRepaid = blended.reduce((n, r) => n + Number(r.blend.liquidation.repaid ?? 0), 0);
const blendLostIfPair = blended.reduce((n, r) => n + Number(r.blend.liquidation.pair?.lost ?? 0), 0);
const blendRows = blended.slice(0, 240).map((r) => {
  const l = r.blend.liquidation;
  const cells = [
    r.actions ? `[${when(r.started)}](${r.actions})` : when(r.started),
    `${r.blend.percent ?? "–"}% of the loan ${tx(btx(r, /start Blend's auction/))}`,
    `block ${l.fillBlock ?? "–"} ${tx(btx(r, /fill the auction/))}`,
    `${usd(l.repaid)}, all of it`,
    `${usd(l.seized)} shares → ${usd(l.soldFor)} ${tx(btx(r, /to Curb$/))}`,
    l.pair ? `pays ${usd(l.pair.pays)}: fills at block ${l.pair.block}, ${usd(l.pair.lost)} left unpaid` : "–",
  ];
  return `| ${cells.join(" | ")} |`;
});

function result(r) {
  if (passed(r)) return "pass";
  const bad = (r.steps ?? []).find((s) => !s.ok);
  const why = bad
    ? `${bad.label}: ${bad.msg}`
    : r.error ??
      r.cycle?.error ??
      (r.lending && !r.lending.ok
        ? `lending: ${r.lending.error}`
        : r.page && !r.page.ok
          ? "the Collateral page's lab failed"
          : r.blend && !r.blend.ok
            ? `Blend: ${r.blend.error}`
            : "incomplete");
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

const lendingRows = lent.slice(0, 240).map((r) => {
  const { replay: p, loan } = r.lending;
  const cells = [
    r.actions ? `[${when(r.started)}](${r.actions})` : when(r.started),
    `${px(p.spotBefore)} → ${px(p.spotAfter)} (${Math.round(Number(p.spotAfter) / Number(p.spotBefore))}×) ${tx(ltx(r, /^Replay: buy/))}`,
    `${usd(p.lent)} ${tx(ltx(r, /^Replay: borrow/))}`,
    `limit ${usd(p.curbLimit)}, refused`,
    `${usd(loan.curb.repaid)} of ${usd(loan.curb.borrowed)}, bad debt ${usd(loan.curb.bad_debt)} ${tx(ltx(r, /^Liquidate through Curb/))}`,
    `${usd(loan.dex.repaid)} of ${usd(loan.dex.borrowed)}, bad debt ${usd(loan.dex.bad_debt)} ${tx(ltx(r, /^Liquidate into/))}`,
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
6. Runs the **lending demo** from another fresh wallet ([\`web/e2e/lending.mjs\`](${REPO}/blob/main/web/e2e/lending.mjs)): two lending markets with the same code and parameters, one priced by a thin trading pair and one priced by Curb. It **replays the YieldBlox trade** (95 USDC moves the pair about a hundredfold; the pair‑priced market lends against it, the Curb‑priced market refuses), unwinds it, then opens **the same loan in both markets** and liquidates both once interest takes them past their limit.
7. Opens the live app's **Collateral page** in a headless browser with one more fresh wallet and presses **Liquidate it yourself** ([\`FLOW=collateral\`](${REPO}/blob/main/web/e2e/flight.mjs)): the same loan in both markets on the 10‑minute demo clock, both liquidated, then tidied up. It passes only when Curb's side repays in full and the pair's side books bad debt, as the page says it will.
8. Runs a **liquidation on Blend's own pool contract** ([\`web/e2e/blend.mjs\`](${REPO}/blob/main/web/e2e/blend.mjs)), alongside the rest. The pool is Blend's published Wasm, deployed through Blend's factory, and prices the fund from Curb's NAV feed. A fresh borrower borrows at its limit, and Blend's interest takes the loan under within minutes. A fresh liquidator starts Blend's auction, **fills it at block 195 of 200 so the debt is repaid in full**, and **sells the shares it took to Curb**. The borrower then repays the rest, so the pool ends the run as it started. The row also prices the same shares in the thin pair, and shows when a liquidator with only that buyer would fill and how much debt that leaves unpaid.

The fund and its issuer desk are declared mocks (see [Real and mock](${REPO}#real-and-mock)). The pool, the NAV feed, USDC and every transaction are real.

Job: [\`.github/workflows/proof.yml\`](${REPO}/blob/main/.github/workflows/proof.yml) · scripts: [\`web/e2e/flight.mjs\`](${REPO}/blob/main/web/e2e/flight.mjs), [\`web/e2e/cycle.mjs\`](${REPO}/blob/main/web/e2e/cycle.mjs), [\`web/e2e/lending.mjs\`](${REPO}/blob/main/web/e2e/lending.mjs) · raw log: [\`runs.jsonl\`](runs.jsonl)

## Totals

Updated ${when(updated)} UTC.

| Runs | Passed | Full cycles proved | Exits paid | Transactions | Exit → USDC back in the pool (median) |
|---|---|---|---|---|---|
| ${total} | ${good} | ${cycles.length} | ${exits} | ${txCount} | ${median != null ? `${median} min` : "–"} |

| Passed, last 24 hours | Last 7 days | Since the 21 Dec fixes | All time |
|---|---|---|---|
| ${rate(since(ago(24)))} | ${rate(since(ago(24 * 7)))} | ${rate(since(FIXED))} | ${rate(runs)} |

| Liquidations through Curb | Bad debt they left | Pair‑priced liquidations of the same loans | Bad debt those left |
|---|---|---|---|
| ${curbLiquidations} | ${usd(curbBadDebt)} USDC | ${lent.length} | ${usd(lent.reduce((n, r) => n + Number(r.lending.loan?.dex?.bad_debt ?? 0), 0))} USDC |

| Blend liquidations through Curb | Debt repaid | Written off | Left unpaid if the liquidator could only sell into the pair |
|---|---|---|---|
| ${blended.length} | ${usd(blendRepaid)} USDC | 0.00 USDC | ${usd(blendLostIfPair)} USDC |

## Incidents

**16 to 21 Dec 2026: the lending demo broke, and the proof caught it.** ${outage.length} runs in those days failed: ${outageLending} in the lending demo or the Collateral page's lab${outage.length > outageLending ? `, and ${outage.length - outageLending} on the Lend step, from the first bug below` : ""}. Two bugs, both fixed on 21 Dec:

1. Now and then the RPC answered a successful transaction without its return value, and the SDK failed reading it. The run stopped there, its loan still open. The app and the script now look the transaction up again ([\`96bf141\`](${REPO}/commit/96bf141)).
2. The keeper, which closes loans left open like that, read the markets' events from their first ledger, but the RPC searches at most 10,000 ledgers (about 14 hours) per query. After the first day it saw no loans at all. Open loans and their bad debt piled up until the markets had no USDC left to lend, and from 19 Dec every lending run failed. The keeper now reads the last three days in 10,000‑ledger windows, covers any bad debt on the books, and leaves loans younger than 15 minutes to whoever opened them ([\`d9c2599\`](${REPO}/commit/d9c2599)). It then closed the stuck loans: the 15 in the Curb‑priced market were all repaid in full.

The failed runs stay in the log as they happened.

## Runs, newest first

| Run (UTC) | Result | Demo exit | Lend | Withdraw | Ticket | Hand‑off to desk | Settled and collected | Exit → home | Fund hours exit |
|---|---|---|---|---|---|---|---|---|---|
${rows.join("\n")}
${runs.length > 240 ? `\nOlder runs are in [\`runs.jsonl\`](runs.jsonl).\n` : ""}
## Lending demo, newest first

Amounts in USDC. Both markets lend at 90% of collateral value, pay a 1% liquidation bonus and charge 8% a year; only the price source differs.

| Run (UTC) | Replay: pair price | Pair‑priced market lent | Curb‑priced market | Same loan, liquidated through Curb | Same loan, liquidated into the pair |
|---|---|---|---|---|---|
${lendingRows.join("\n") || "| – | no lending runs yet | | | | |"}

## Blend liquidations, newest first

Blend's pool contract, unchanged, priced by Curb's NAV feed through [\`blend-oracle\`](${REPO}/tree/main/contracts/blend-oracle). Amounts in USDC. Blend grows the collateral on offer 0.5% a block to block 200, then shrinks the debt the filler takes; whatever it has shrunk by is left unpaid, with the collateral behind it gone.

| Run (UTC) | Auction | Filled at | Debt repaid | Shares taken → sold to Curb for | The thin pair for the same shares |
|---|---|---|---|---|---|
${blendRows.join("\n") || "| – | no Blend runs yet | | | | |"}
`;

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
      rates: {
        day: { runs: since(ago(24)).length, passed: since(ago(24)).filter(passed).length },
        week: { runs: since(ago(24 * 7)).length, passed: since(ago(24 * 7)).filter(passed).length },
        sinceFixes: { runs: since(FIXED).length, passed: since(FIXED).filter(passed).length },
      },
      blend: blended[0] && {
        started: blended[0].started,
        actions: blended[0].actions ?? null,
        liquidation: blended[0].blend.liquidation,
        percent: blended[0].blend.percent,
        steps: blended[0].blend.steps,
        runs: blended.length,
        repaid: blendRepaid,
      },
      lending: lent[0] && {
        started: lent[0].started,
        actions: lent[0].actions ?? null,
        replay: lent[0].lending.replay,
        loan: lent[0].lending.loan,
        steps: lent[0].lending.steps,
        runs: lent.length,
      },
    },
    null,
    2,
  ) + "\n",
);
console.log(`${total} runs, ${good} passed, ${cycles.length} cycles, ${txCount} transactions`);
