import assert from "node:assert/strict";
import { test } from "node:test";
import { limitOf, pairOut, replay, spotOf, usdcToBuy } from "../src/lib/replay.ts";

const UNIT = 10_000_000n;
const NAV = 104_120_000_000_000n; // 1.0412
const seeded = { fund: 10n * UNIT, usdc: 104_120_000n }; // 10 shares, 10.412 USDC

// The same numbers the contract tests and the live run produce.
test("95 USDC moves the seeded pair about a hundredfold", () => {
  const r = replay(seeded, 30n, NAV, 95n * UNIT, 9_000n);
  assert.ok(r);
  assert.equal(r.spotBefore, NAV);
  assert.ok(r.multiple > 100 && r.multiple < 105, String(r.multiple));
  assert.ok(r.bought > 9n * UNIT && r.bought < 10n * UNIT);
  assert.ok(r.pairLimit > 800n * UNIT);
  assert.equal(r.curbLimit, (((r.bought * NAV) / 10n ** 14n) * 9_000n) / 10_000n);
  assert.ok(r.curbLimit < 9n * UNIT);
});

test("live run, 15 Dec 2026: 9.0094158 shares bought, 862.87 lent, limit 8.44 at NAV", () => {
  const live = { fund: 100_000_000n, usdc: 104_139_026n };
  const nav = 104_139_026_653_035n;
  const r = replay(live, 30n, nav, 950_000_000n, 9_000n);
  assert.equal(r.bought, 90_094_158n);
  assert.equal(r.spotAfter, 10_641_589_336_878_177n);
  assert.equal(r.pairLimit, 8_628_705_279n);
  assert.equal(r.curbLimit, 84_440_861n);
});

test("a trade too large for the pair gives nothing", () => {
  assert.equal(pairOut(0n, 1n, 1n, 30n), 0n);
  assert.equal(replay({ fund: 1n, usdc: 1n }, 30n, NAV, 10n * UNIT, 9_000n), null);
});

test("buying back restores the pair's shares", () => {
  const after = { fund: 19n * UNIT, usdc: 5n * UNIT };
  const pay = usdcToBuy(after, 9n * UNIT, 30n);
  const got = pairOut(pay, after.usdc, after.fund, 30n);
  assert.ok(got >= 9n * UNIT && got < 9n * UNIT + 10n, String(got));
  assert.equal(spotOf({ fund: 0n, usdc: 1n }), 0n);
  assert.equal(limitOf(10n * UNIT, NAV, 9_000n), 93_708_000n);
});
