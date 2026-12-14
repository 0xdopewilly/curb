// End-to-end: a first-time visitor, no wallet extension, against the live testnet contracts.
//
//   npm run dev                                # or: npm run build && npm run preview
//   CHROME=/path/to/chrome npm run e2e         # BASE defaults to http://localhost:5173
//
// Uses the in-browser test wallet, so every step is a real signed transaction:
// activate (Friendbot), USDC trustline, DEX swap, lend, fund-token trustline,
// demo shares, exit at NAV, withdraw. Runs on the 10-minute demo clock, and moves
// between the Lend and Exit pages through the nav, the way a visitor would.
import puppeteer from "puppeteer-core";

const BASE = process.env.BASE ?? "http://localhost:5173";
const CHROME = process.env.CHROME ?? "/usr/bin/google-chrome";

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ["--no-sandbox"] });
const page = await browser.newPage();
const pageErrors = [];
page.on("pageerror", (e) => pageErrors.push(e.message));
await page.setViewport({ width: 1440, height: 900 });
await page.goto(`${BASE}/lend?clock=rapid`, { waitUntil: "networkidle0", timeout: 60_000 }).catch(() => {});

const t0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1).padStart(5)}s]`, ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const text = (sel) => page.$eval(sel, (e) => e.textContent.trim()).catch(() => null);
const seen = new Set();
async function freshToasts() {
  const all = await page.$$eval(".toasts > *", (els) => els.map((e) => [e.className, e.textContent.trim()]));
  const fresh = all.filter(([, t]) => !seen.has(t));
  for (const [, t] of fresh) seen.add(t);
  return fresh;
}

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
    failures++;
    return;
  }
  await page.click(sel);
  const end = Date.now() + ms;
  while (Date.now() < end) {
    for (const [cls, msg] of await freshToasts()) {
      const error = /err/.test(cls);
      log(`${error ? "FAIL" : "ok  "} ${label} -> ${msg}`);
      if (error) {
        failures++;
        return;
      }
      if (ok.test(msg)) return;
    }
    await sleep(700);
  }
  log(`FAIL no result for "${label}"`);
  failures++;
}

await page.click(".wallet-btn");
await page.waitForSelector(".chooser");
await (await page.$$(".chooser-opt"))[1].click();
await sleep(600);
log("test wallet", await text(".wallet-btn"));

/** Opens a page from the nav, in the app, so the wallet session carries over. */
async function go(label, path) {
  await page.evaluate((l) => [...document.querySelectorAll(".nav a")].find((a) => a.textContent.trim() === l).click(), label);
  await page.waitForFunction((p) => location.pathname === p, { timeout: 10_000 }, path);
  await sleep(1_200);
  log("page", path);
}

const FUEL = "#fuel .go-btn";
const EXIT = "#window .go-btn:not(a)";
await step(FUEL, /^Activate/, /account is live/);
await step(FUEL, /^Add USDC/, /now trusts/);
await step(FUEL, /^Swap/, /Swapped/);
await page.evaluate(() => {
  const input = document.querySelector("#fuel input");
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "100");
  input.dispatchEvent(new Event("input", { bubbles: true }));
});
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

if (pageErrors.length) {
  log("page errors:", pageErrors.join(" | "));
  failures += pageErrors.length;
}
log(failures ? `${failures} failure(s)` : "all steps passed");
await browser.close();
process.exit(failures ? 1 : 0);
