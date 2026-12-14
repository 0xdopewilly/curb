// The dial and countdowns must show the desk's real windows, to the second.
// Runs web/src/lib/calendar.ts over the vectors the desk contract's own tests
// produce and check (contracts/issuer-desk/testdata/schedule-vectors.txt).

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isOpen, settlesAt, windowAt } from "../src/lib/calendar.ts";

const file = new URL("../../contracts/issuer-desk/testdata/schedule-vectors.txt", import.meta.url);
const lines = readFileSync(file, "utf8")
  .split("\n")
  .filter((l) => l && !l.startsWith("#"));

const calendar = (kind, a, b, c) =>
  kind === "weekly" ? { kind, offset: a, open: b, close: c } : { kind, period: a, open: b, settle: c };

test("windows, open flags and settlement times match the contract", () => {
  assert.ok(lines.length > 3_000, `only ${lines.length} vectors`);
  for (const line of lines) {
    const [lhs, rhs] = line.split(" -> ");
    const [kind, ...nums] = lhs.split(" ");
    const [a, b, c, at] = nums.map(Number);
    const [opensAt, closesAt, open, settles] = rhs.split(" ").map(Number);
    const cal = calendar(kind, a, b, c);
    const w = windowAt(cal, at);
    assert.deepEqual(
      [w.opensAt, w.closesAt, isOpen(cal, at) ? 1 : 0, settlesAt(cal, at)],
      [opensAt, closesAt, open, settles],
      `calendar vector: ${line}`,
    );
  }
});
