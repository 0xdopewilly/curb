import { useEffect, useState } from "react";
import { useIndicator } from "../components/motion";
import { fundLabel, links, useDeployment } from "../config";
import { explorer } from "../lib/stellar";

const SECTIONS = [
  ["what", "What Curb does"],
  ["flight", "How an exit flies"],
  ["pricing", "Pricing"],
  ["guard", "The NAV guard"],
  ["lenders", "Lenders"],
  ["contracts", "Contracts"],
  ["proof", "Hourly proof"],
  ["mocks", "Real and mock"],
  ["run", "Run it yourself"],
  ["errors", "Errors"],
] as const;

function Id({ id, kind = "contract" }: { id: string; kind?: "contract" | "account" }) {
  return (
    <a href={kind === "contract" ? explorer.contract(id) : explorer.account(id)} target="_blank" rel="noreferrer">
      <code>{id}</code>
    </a>
  );
}

/** The section being read: the last heading above the upper third of the screen. */
function useReading(): string {
  const [id, setId] = useState<string>(SECTIONS[0][0]);
  useEffect(() => {
    let raf = 0;
    const pick = () => {
      raf = 0;
      let cur: string = SECTIONS[0][0];
      for (const [s] of SECTIONS) {
        const el = document.getElementById(s);
        if (el && el.getBoundingClientRect().top < innerHeight * 0.33) cur = s;
      }
      setId(cur);
    };
    const onScroll = () => (raf ||= requestAnimationFrame(pick));
    pick();
    addEventListener("scroll", onScroll, { passive: true });
    return () => {
      removeEventListener("scroll", onScroll);
      cancelAnimationFrame(raf);
    };
  }, []);
  return id;
}

export function Docs() {
  const deployment = useDeployment();
  const reading = useReading();
  const toc = useIndicator<HTMLElement>(reading);
  return (
    <main className="docs">
      <nav className="toc seg" aria-label="Docs sections" ref={toc}>
        {SECTIONS.map(([id, label]) => (
          <a key={id} href={`#${id}`} className={reading === id ? "on" : undefined} aria-current={reading === id ? "location" : undefined}>
            {label}
          </a>
        ))}
      </nav>
      <article className="prose">
        <h1 className="mi">Curb docs</h1>
        <p>
          Curb lets the holder of a tokenized fund share sell it at the fund’s net asset value, in USDC, at any hour.
          It runs on Stellar: three Soroban contracts, a Stellar Asset Contract for the fund share, and Circle’s USDC.
        </p>

        <h2 id="what" className="mi">What Curb does</h2>
        <p>
          A tokenized money‑market fund redeems once a business day, inside a window (here 09:00 to 16:00 US Eastern,
          Monday to Friday) and pays the next business day. That is about 35 hours a week. A holder who needs cash on a
          Saturday has two choices today: wait until Tuesday, or sell into a thin DEX book at whatever the bid says.
        </p>
        <p>
          Curb is a third choice. Lenders deposit USDC into a pool. A holder sells fund shares to the pool at NAV minus a
          small fee and is paid in the same ledger, about five seconds. The pool hands those shares to the fund’s
          redemption desk at the next window and collects the cash at settlement. Lenders earn the fees.
        </p>
        <p>
          <strong>Who it is for:</strong> holders of tokenized treasury and money‑market funds (treasurers, DAOs,
          market makers, wallets) who need cash outside fund hours; lenders who want a short, fee‑paying USDC position
          backed by fund shares at NAV; and lending protocols, which need a venue that pays NAV to liquidate fund
          collateral at any hour.
        </p>

        <h2 id="flight" className="mi">How an exit flies</h2>
        <table>
          <thead>
            <tr>
              <th>STAGE</th>
              <th>WHAT HAPPENS</th>
              <th>CONTRACT CALL</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>01 Ignition · T+0</td>
              <td>The holder sells {fundLabel()} to the pool at NAV minus the fee and gets USDC at once.</td>
              <td><code>pool.exit(holder, shares, min_out)</code></td>
            </tr>
            <tr>
              <td>02 Orbit</td>
              <td>The pool holds the shares. Their value follows the NAV, so lenders carry the fund’s yield.</td>
              <td><code>pool.state()</code></td>
            </tr>
            <tr>
              <td>03 Re‑entry</td>
              <td>While the desk’s window is open, anyone cranks: the pool hands every held share to the desk, which strikes them at NAV and opens a ticket.</td>
              <td><code>pool.crank()</code> → <code>desk.request_redemption</code></td>
            </tr>
            <tr>
              <td>04 Splashdown · T+1</td>
              <td>Once the ticket settles, the next crank collects the USDC back into the pool.</td>
              <td><code>pool.crank()</code> → <code>desk.claim</code></td>
            </tr>
          </tbody>
        </table>
        <p>
          The crank is permissionless and never needed for an exit to pay. The pool authorizes its own transfer to the
          desk with <code>authorize_as_current_contract</code>, so the caller signs nothing on its behalf.
        </p>

        <h2 id="pricing" className="mi">Pricing</h2>
        <pre>
          <code>{`gross   = shares × NAV                      (rounded down)
u_after = (held value + in flight + gross) / total assets
fee_bps = base_bps + slope_bps × u_after²   (4 + 30·u² on testnet)
out     = gross − gross × fee_bps / 10,000  (fee rounded up)`}</code>
        </pre>
        <p>
          Every rounding lands in the pool’s favour, so no exit can make lenders poorer. The fee is quadratic in
          utilization: cheap while the pool is liquid, expensive for the last dollars, which is when lenders take the
          most risk and when new lenders should be paid to arrive. Every exit carries a <code>min_out</code>; the app
          sets it 5 bps under its quote, so a fee that moves while you sign can only cancel the exit, never short you.
        </p>
        <p>
          The app quotes with a line‑for‑line BigInt port of the contract’s pricing module (
          <code>web/src/lib/pricing.ts</code>), so the number you see is the number the contract computes. The contract’s
          tests generate 553 pricing vectors and the app’s tests replay them, so a one‑unit drift fails the build.
        </p>

        <h2 id="guard" className="mi">The NAV guard</h2>
        <p>
          Curb never reads the DEX price. In February one thin trade moved a Stellar lending oracle and about $10M
          walked out. A fund share has one honest price a day, its NAV, and Curb reads only that, through a SEP‑40
          feed.
        </p>
        <table className="guard-table">
          <thead>
            <tr>
              <th>CHECK</th>
              <th>RULE</th>
              <th>WHERE</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Feed sanity</td>
              <td>Refuses prints that are zero or negative, dated in the future, not newer than the last, or more than 10% from it.</td>
              <td>NAV feed, on publish</td>
            </tr>
            <tr>
              <td>NAV age</td>
              <td>Exits stop if the latest print is older than 26 hours.</td>
              <td>Pool pre‑flight</td>
            </tr>
            <tr>
              <td>NAV move</td>
              <td>Exits stop if the latest print moved more than 0.50% from the one before, until the admin acknowledges that exact print.</td>
              <td>Pool pre‑flight</td>
            </tr>
            <tr>
              <td>Lender fairness</td>
              <td>While the pool holds fund shares, deposits and withdrawals need the same trusted NAV, so nobody can enter or leave at a stale price.</td>
              <td>Pool</td>
            </tr>
            <tr>
              <td>Pause</td>
              <td>The admin can pause exits and deposits. Withdrawals are never paused.</td>
              <td>Pool</td>
            </tr>
          </tbody>
        </table>
        <p>
          The guard drills on the home page run in your browser with the contract’s own limits. The same refusals are
          proven in the contract tests: <code>stale_nav_stops_exits</code>, <code>a_large_move_waits_for_a_human</code>,{" "}
          <code>lenders_cannot_trade_on_a_bad_nav_while_shares_are_held</code>.
        </p>

        <h2 id="lenders" className="mi">Lenders</h2>
        <p>
          A deposit mints pool shares (symbol <code>CURB</code>, a SEP‑41 token built on OpenZeppelin’s Stellar library)
          at the current share price, <code>total assets / supply</code>. Total assets are free USDC, plus held fund
          shares at NAV, plus USDC the desk owes on open tickets. Fees raise the share price; a property test runs random
          sequences of deposits, exits, withdrawals and cranks and checks it never falls while the NAV holds.
        </p>
        <p>
          Only free USDC can be withdrawn. Cash tied up in fund shares comes back at settlement, usually the next
          business day. The risks a lender takes: the fund’s NAV falling while shares are held, and the issuer failing
          to pay a ticket. The fee is the price of both.
        </p>

        <h2 id="contracts" className="mi">Contracts</h2>
        <p>
          Curb runs twice on Stellar testnet (protocol 30), with the same contract code. <strong>Fund hours</strong>{" "}
          keeps a desk on US fund hours (T+1); the <strong>10‑min demo</strong> desk opens 3 minutes in every 10 and
          settles 5 minutes later, so a whole cycle fits in a coffee break. Switch with the clock control on the Exit,
          Lend and Queue pages, or the <code>?clock=rapid</code> link. This page shows the{" "}
          {deployment.schedule === "weekly" ? "Fund hours" : "10‑min demo"} deployment, made{" "}
          {deployment.deployedAt.slice(0, 10)}:
        </p>
        <table>
          <tbody>
            <tr>
              <th>POOL</th>
              <td><Id id={deployment.pool} /></td>
            </tr>
            <tr>
              <th>NAV FEED (SEP‑40)</th>
              <td><Id id={deployment.feed} /></td>
            </tr>
            <tr>
              <th>ISSUER DESK (MOCK)</th>
              <td><Id id={deployment.desk} /></td>
            </tr>
            <tr>
              <th>{fundLabel()} (SAC)</th>
              <td>
                <Id id={deployment.fund.contract} />
                <br />
                issuer <Id id={deployment.fund.issuer} kind="account" />
              </td>
            </tr>
            <tr>
              <th>USDC (SAC)</th>
              <td>
                <Id id={deployment.usdc.contract} />
                <br />
                Circle testnet issuer <Id id={deployment.usdc.issuer} kind="account" />
              </td>
            </tr>
          </tbody>
        </table>
        <p>
          Source, tests and deploy scripts: <a href={links.repo}>{links.repo.replace("https://", "")}</a>.
        </p>

        <h2 id="proof" className="mi">Hourly proof</h2>
        <p>
          Every hour a scheduled job opens this app in a headless browser as a brand‑new visitor and uses it for real:
          a fresh wallet exits 10 shares at NAV on the 10‑min demo clock, lends the USDC and withdraws it, switches to
          Fund hours in place and exits there too. It then follows the demo exit on‑chain until the pool has handed
          the shares to the desk and collected the USDC back, cranking itself when there is work.
        </p>
        <p>
          Every run and every transaction is logged on the <a href={links.proof}>proof branch</a>, with a link to each
          transaction on stellar.expert. The job needs no secrets: each run makes its own wallet, and the crank needs
          no rights.
        </p>

        <h2 id="mocks" className="mi">Real and mock</h2>
        <div className="callout">
          <p style={{ margin: 0 }}>
            <strong>Mocks:</strong> the fund ({fundLabel()}, asset code <code>{deployment.fund.code}</code>) and its
            issuer redemption desk. No real fund stands behind them. The desk’s faucet hands out demo shares and
            approves any wallet on the spot, which a real transfer agent would never do. Its NAV is published by our
            script: 1.0412 on 2026‑12‑14, accruing at 4.15% a year.
          </p>
        </div>
        <p>
          <strong>Real:</strong> the pool, its pricing and guard; the NAV feed contract; Circle’s testnet USDC, bought
          on the Stellar DEX with test XLM; the fund token’s compliance controls (an <code>AUTH_REQUIRED</code>,
          revocable, clawback‑enabled classic asset whose admin is the desk, so only approved wallets can hold it);
          every transaction you see in the app.
        </p>

        <h2 id="run" className="mi">Run it yourself</h2>
        <p>
          The quickest way in is the app itself: press <strong>Connect wallet</strong>, pick{" "}
          <strong>Test wallet in this browser</strong>, and the <a href="/exit?clock=rapid">flight plan</a> walks you
          from an empty account to an exit in about a minute. To run everything locally:
        </p>
        <pre>
          <code>{`git clone ${links.repo}
cd curb

# contracts: build and test (51 tests, including property tests)
stellar contract build
cargo test

# the app, against the live testnet contracts
cd web && npm install && npm run dev

# a fresh deployment of your own (needs stellar-cli identities)
scripts/deploy.sh rapid      # 3-minute window every 10 minutes
DEPLOYMENT=testnet-rapid scripts/seed.sh`}</code>
        </pre>

        <h2 id="errors" className="mi">Errors</h2>
        <table>
          <thead>
            <tr>
              <th>POOL ERROR</th>
              <th>MEANING</th>
            </tr>
          </thead>
          <tbody>
            {[
              [1, "NotPositive", "Amount is zero, or the payout rounds to nothing."],
              [2, "NoNav", "The feed has no print for the fund."],
              [3, "NavStale", "The latest print is older than the guard allows."],
              [4, "NavMoved", "The latest print moved further than the guard allows and nobody acknowledged it."],
              [5, "Paused", "The admin paused exits and deposits."],
              [6, "Slippage", "The payout fell below your minimum."],
              [7, "InsufficientLiquidity", "Not enough free USDC in the pool."],
              [8, "ZeroShares", "The deposit is too small to mint a share."],
            ].map(([code, name, what]) => (
              <tr key={code}>
                <td>
                  <code>
                    #{code} {name}
                  </code>
                </td>
                <td>{what}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </article>
    </main>
  );
}
