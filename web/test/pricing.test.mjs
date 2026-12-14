// The app's quote must equal what the contract pays, to the last unit.
// Runs web/src/lib/pricing.ts over the vectors the pool's own tests produce
// and check (contracts/pool/testdata/pricing-vectors.txt).
//
//   npm test        (Node 24 runs the .ts file directly)

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { assetsForShares, exitMath, sharesForDeposit } from "../src/lib/pricing.ts";

const file = new URL("../../contracts/pool/testdata/pricing-vectors.txt", import.meta.url);
const lines = readFileSync(file, "utf8")
  .split("\n")
  .filter((l) => l && !l.startsWith("#"));

const big = (s) => s.split(" ").filter(Boolean).map(BigInt);

test("vectors file is present and non-trivial", () => {
  assert.ok(lines.length > 500, `only ${lines.length} vectors`);
});

test("exit quotes match the contract", () => {
  let n = 0;
  for (const line of lines.filter((l) => l.startsWith("exit "))) {
    const [lhs, rhs] = line.slice(5).split(" -> ");
    const [shares, nav, scale, illiquid, total, base, slope] = big(lhs);
    const [gross, feePpm, fee, out, util] = big(rhs);
    const m = exitMath(shares, nav, scale, illiquid, total, { base_bps: Number(base), slope_bps: Number(slope) });
    assert.deepEqual(
      [m.gross, m.feePpm, m.fee, m.out, m.utilizationAfterBps],
      [gross, feePpm, fee, out, util],
      `exit vector: ${line}`,
    );
    n++;
  }
  assert.ok(n > 400);
});

test("lender share maths match the contract", () => {
  let n = 0;
  for (const line of lines.filter((l) => l.startsWith("lend "))) {
    const [lhs, rhs] = line.slice(5).split(" -> ");
    const [amount, supply, total] = big(lhs);
    const [minted, paid] = big(rhs);
    assert.equal(sharesForDeposit(amount, supply, total), minted, `deposit vector: ${line}`);
    assert.equal(assetsForShares(amount, supply, total), paid, `withdraw vector: ${line}`);
    n++;
  }
  assert.ok(n > 100);
});
