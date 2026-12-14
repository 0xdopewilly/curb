import { useState } from "react";
import { ClockSwitch } from "../components/ClockSwitch";
import { FuelForm, FuelTank } from "../components/Fuel";
import { RecentFlights } from "../components/Mission";
import { PageHead } from "../components/PageHead";
import { Reveal } from "../components/Reveal";
import { useNow, usePool } from "../hooks/useChain";
import { pct } from "../lib/format";

const HOW = [
  { t: "The fee", d: "Every exit pays 4 bps when the pool is empty, rising with the square of utilization to 34 bps when it is full. All of it goes to lenders." },
  { t: "The carry", d: "Shares in orbit are fund shares. Until the desk redeems them, their NAV accrues for lenders, like holding the fund." },
  { t: "The exit door", d: "Withdraw free USDC at the pool share price, even while the pool is paused. While shares are in orbit it needs a fresh NAV, so nobody leaves at a stale price." },
];

export function LendPage() {
  const pool = usePool();
  const now = useNow();
  const [after, setAfter] = useState<number | null>(null);
  const p = pool.data;
  return (
    <main className="page">
      <PageHead
        index="02"
        kicker={p ? `${pct(10_000 - p.state.utilization_bps)} FREE · LENDERS EARN EVERY EXIT FEE` : "READING THE POOL…"}
        title="Fuel the pool"
        lede="Your USDC fronts the exits. The fee climbs as the pool fills, so the last dollar of fuel is the best paid, and the fund shares waiting for their window keep earning NAV for you."
      >
        <ClockSwitch note />
      </PageHead>

      <section className="console-grid lend-grid">
        <Reveal>
          <FuelTank pool={p} afterBps={after} afterLabel="AFTER YOUR MOVE" />
        </Reveal>
        <Reveal i={1}>
          <div className="stack">
            <FuelForm pool={p} onAfter={setAfter} />
            {pool.isError && <p className="note err">Could not reach the Stellar RPC. Retrying…</p>}
          </div>
        </Reveal>
      </section>

      <section className="console-grid">
        <Reveal>
          <div className="card how-card">
            <div className="card-head">
              <span className="mi card-title">How lenders earn</span>
            </div>
            <ol className="how">
              {HOW.map((h, i) => (
                <li key={h.t}>
                  <span className="n mi">0{i + 1}</span>
                  <span className="t mi">{h.t}</span>
                  <span className="body">{h.d}</span>
                </li>
              ))}
            </ol>
          </div>
        </Reveal>
        <Reveal i={1}>
          <RecentFlights now={now} title="Lender activity" kinds={["deposit", "withdraw"]} limit={8} empty="No lenders on this clock yet." />
        </Reveal>
      </section>
    </main>
  );
}
