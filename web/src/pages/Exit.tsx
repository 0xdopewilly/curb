import { useState } from "react";
import { ClockSwitch } from "../components/ClockSwitch";
import { FlightPlan } from "../components/FlightPlan";
import { GoNoGo } from "../components/GoNoGo";
import { LaunchDial } from "../components/LaunchDial";
import { RecentFlights } from "../components/Mission";
import { Flap, Skel, Ticker } from "../components/motion";
import { PageHead } from "../components/PageHead";
import { Reveal } from "../components/Reveal";
import { Verdict } from "../contracts/pool";
import { useCalendar, useNow, usePool } from "../hooks/useChain";
import { compact, money } from "../lib/format";

export function ExitPage() {
  const pool = usePool();
  const cal = useCalendar();
  const now = useNow();
  const [sharesText, setSharesText] = useState("100");
  const p = pool.data;
  const weekly = cal.kind === "weekly";
  const status = !p ? "READING THE POOL…" : p.preflight.verdict === Verdict.Go ? "EXITS OPEN · NAV GUARD GO" : "HOLD · NAV GUARD NO‑GO";

  return (
    <main className="page">
      <PageHead
        index="01"
        kicker={<Flap text={status} />}
        title="Exit at NAV"
        lede={
          weekly
            ? "Sell fund shares to the pool at the fund’s published NAV, minus a small fee, and get USDC in about five seconds. Any hour, including the 133 a week the issuer is closed."
            : `On the demo clock the issuer opens ${cal.open / 60} minutes in every ${cal.period / 60}. Exit any time: the pool pays NAV in USDC now and waits for the window.`
        }
      >
        <ClockSwitch note />
      </PageHead>

      <section id="window" className="console-grid exit-grid">
        <Reveal>
          <div className="card dial-card">
            <LaunchDial cal={cal} now={now} />
          </div>
        </Reveal>
        <Reveal i={1}>
          <div className="stack">
            <FlightPlan
              pool={p}
              scale={p?.scale ?? 10n ** 14n}
              cal={cal}
              now={now}
              sharesText={sharesText}
              setSharesText={setSharesText}
            />
            <div className="stats">
              <div className="stat">
                <span className="k pm">IN ORBIT · AWAITING WINDOW</span>
                <span className="v pm">{p ? <Ticker value={`${compact(p.state.held_shares)} sh`} /> : <Skel w="7ch" />}</span>
              </div>
              <div className="stat">
                <span className="k pm">POOL FUEL · USDC FREE</span>
                <span className="v pm">{p ? <Ticker value={money(p.state.free_usdc, 0)} /> : <Skel w="7ch" />}</span>
              </div>
            </div>
            {pool.isError && <p className="note err">Could not reach the Stellar RPC. Retrying…</p>}
          </div>
        </Reveal>
      </section>

      <section className="console-grid">
        <Reveal>
          <GoNoGo pool={p} now={now} />
        </Reveal>
        <Reveal i={1}>
          <RecentFlights now={now} title="Recent exits" kinds={["exit"]} limit={8} empty="No exits on this clock yet. Be the first." />
        </Reveal>
      </section>
    </main>
  );
}
