// End-to-end: a first-time visitor, no wallet extension, against the live testnet contracts.
//
//   npm run dev                                # or: npm run build && npm run preview
//   CHROME=/path/to/chrome npm run e2e         # BASE defaults to http://localhost:5173
//
// Uses the in-browser test wallet, so every step is a real signed transaction.
//
// FLOW=visitor (default), on the 10-minute demo clock: activate (Friendbot), USDC
// trustline, DEX swap, lend, fund-token trustline, demo shares, exit at NAV, withdraw.
//
// FLOW=proof, the hourly proof run (.github/workflows/proof.yml): a holder's path that
// needs no DEX, so it can run every hour without draining testnet liquidity. Exit SIZE
// shares on the demo clock, lend the proceeds, withdraw them, then switch the clock in
// place and exit SIZE shares on the Fund hours pool too. e2e/cycle.mjs then follows
// the demo exit through hand-off and settlement.
//
// PROOF_OUT=<file> writes every step and its transaction hash as JSON.
// Both flows move between pages through the nav, the way a visitor would.
import { writeFileSync } from "node:fs";
import puppeteer from "puppeteer-core";

const BASE = process.env.BASE ?? "http://localhost:5173";
const CHROME = process.env.CHROME ?? "/usr/bin/google-chrome";
const FLOW = process.env.FLOW ?? "visitor";
const SIZE = process.env.SIZE ?? (FLOW === "proof" ? "10" : "100");
const PROOF_OUT = process.env.PROOF_OUT;

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ["--no-sandbox"] });
const page = await browser.newPage();
const pageErrors = [];
page.on("pageerror", (e) => pageErrors.push(e.message));
await page.setViewport({ width: 1440, height: 900 });
const start = FLOW === "proof" ? "/exit?clock=rapid" : "/lend?clock=rapid";
await page.goto(`${BASE}${start}`, { waitUntil: "networkidle0", timeout: 60_000 }).catch(() => {});

const t0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1).padStart(5)}s]`, ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const text = (sel) => page.$eval(sel, (e) => e.textContent.trim()).catch(() => null);
/** Toasts not read before, marked in the page so a repeated message still counts as new. */
async function freshToasts() {
  return page.$$eval(".toasts > *:not([data-read])", (els) =>
    els.map((e) => {
      e.dataset.read = "1";
      return [e.className, e.childNodes[0]?.textContent.trim() ?? e.textContent.trim(), e.querySelector("a[href]")?.href ?? null];
    }),
  );
}

const proof = { flow: FLOW, app: BASE, size: SIZE, started: new Date().toISOString(), wallet: null, steps: [], ok: false };
const clock = () => page.evaluate(() => (new URLSearchParams(location.search).get("clock") === "rapid" ? "rapid" : "weekly"));
const txOf = (href) => href?.match(/\/tx\/([0-9a-f]{64})/)?.[1] ?? null;

let failures = 0;
/** Waits for the button to read `expect`, clicks it, and waits for a toast matching `ok`. */
async function step(sel, expect, ok, ms = 90_000) {
  const ready = Date.now() + 30_000;
  let label = await text(sel);
  while (!expect.test(label ?? "") && Date.now() < ready) {
    await sleep(1_000);
    label = await text(sel);
  }
  if (!expect.test(label ?? "")) {
    log(`FAIL wanted ${expect} on ${sel}, saw "${label}"`);
    proof.steps.push({ clock: await clock(), label: String(expect), ok: false, msg: `button read "${label}"` });
    failures++;
    return;
  }
  const where = await clock();
  await page.click(sel);
  const end = Date.now() + ms;
  while (Date.now() < end) {
    for (const [cls, msg, href] of await freshToasts()) {
      const error = /err/.test(cls);
      log(`${error ? "FAIL" : "ok  "} ${label} -> ${msg}`);
      if (error) {
        proof.steps.push({ clock: where, label, ok: false, msg });
        failures++;
        return;
      }
      if (ok.test(msg)) {
        proof.steps.push({ clock: where, label, ok: true, msg, tx: txOf(href) });
        return;
      }
    }
    await sleep(700);
  }
  log(`FAIL no result for "${label}"`);
  proof.steps.push({ clock: where, label, ok: false, msg: "no result" });
  failures++;
}

/** Follows the flight plan's own set-up steps until the button reads `goal`. */
async function setUp(sel, goal) {
  for (let i = 0; i < 8 && !failures; i++) {
    const label = (await text(sel)) ?? "";
    if (goal.test(label)) return;
    if (/^Activate/.test(label)) await step(sel, /^Activate/, /account is live/);
    else if (/^Add /.test(label)) await step(sel, /^Add /, /now trusts/);
    else if (/^Get 1,000/.test(label)) await step(sel, /^Get 1,000/, /approved you/);
    else {
      await sleep(1_500);
      continue;
    }
    // Let the wallet's balances refresh before reading the next step.
    for (let t = 0; t < 20 && (await text(sel)) === label; t++) await sleep(1_000);
  }
}

/** Types into a React-controlled input. */
async function type(sel, value) {
  await page.$eval(
    sel,
    (input, v) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, v);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    },
    value,
  );
  await sleep(400);
}

/** Opens a page from the nav, in the app, so the wallet session carries over. */
async function go(label, path) {
  await page.evaluate((l) => [...document.querySelectorAll(".nav a")].find((a) => a.textContent.trim() === l).click(), label);
  await page.waitForFunction((p) => location.pathname === p, { timeout: 10_000 }, path);
  await sleep(1_200);
  log("page", path);
}

await page.click(".wallet-btn");
await page.waitForSelector(".chooser");
await (await page.$$(".chooser-opt"))[1].click();
await sleep(600);
proof.wallet = await page.evaluate(() => JSON.parse(localStorage.getItem("curb.wallet") ?? "{}").address ?? null);
log("test wallet", proof.wallet);

const FUEL = "#fuel .go-btn";
const EXIT = "#window .go-btn:not(a)";
const EXIT_IN = '#window input[aria-label="Fund shares to exit"]';

if (FLOW === "proof") {
  await setUp(EXIT, /^Escape now|^Enter shares|^You hold/);
  await type(EXIT_IN, SIZE);
  await step(EXIT, /^Escape now/, /Escaped/);
  await go("Lend", "/lend");
  await type("#fuel input", SIZE);
  await step(FUEL, /^Lend USDC/, /fuelling/);
  await (await page.$$("#fuel .tabs .pill"))[1].click();
  await sleep(1_500);
  await step(FUEL, /^Withdraw/, /Withdrawn/);
  await go("Exit", "/exit");
  // The clock switch swaps the deployment in place; the wallet stays connected.
  await page.evaluate(() => [...document.querySelectorAll(".clock-switch [role=radio]")].find((b) => /Fund hours/.test(b.textContent)).click());
  await page.waitForFunction(() => !location.search.includes("clock=rapid"), { timeout: 10_000 });
  await sleep(2_500);
  log("clock", await clock());
  await setUp(EXIT, /^Escape now|^Enter shares|^You hold/);
  await type(EXIT_IN, SIZE);
  await step(EXIT, /^Escape now/, /Escaped/);
} else {
  await step(FUEL, /^Activate/, /account is live/);
  await step(FUEL, /^Add USDC/, /now trusts/);
  await step(FUEL, /^Swap/, /Swapped/);
  await type("#fuel input", SIZE);
  await step(FUEL, /^Lend USDC/, /fuelling/);
  await go("Exit", "/exit");
  await step(EXIT, /^Add TBILL/, /now trusts/);
  await step(EXIT, /^Get 1,000/, /approved you/);
  await step(EXIT, /^Escape now/, /Escaped/);
  if (!(await page.$(".escaped"))) {
    log("FAIL no Escaped card");
    failures++;
  }
  await go("Lend", "/lend");
  await (await page.$$("#fuel .tabs .pill"))[1].click();
  await sleep(1_500);
  await step(FUEL, /^Withdraw/, /Withdrawn/);
}

if (pageErrors.length) {
  log("page errors:", pageErrors.join(" | "));
  failures += pageErrors.length;
}
proof.ok = failures === 0;
proof.finished = new Date().toISOString();
proof.pageErrors = pageErrors;
if (PROOF_OUT) writeFileSync(PROOF_OUT, JSON.stringify(proof, null, 2));
log(failures ? `${failures} failure(s)` : "all steps passed");
await browser.close();
process.exit(failures ? 1 : 0);
