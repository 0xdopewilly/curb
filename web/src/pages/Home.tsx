import { useState } from "react";
import { FlightPlan } from "../components/FlightPlan";
import { Fuel } from "../components/Fuel";
import { GoNoGo } from "../components/GoNoGo";
import { Hero } from "../components/Hero";
import { LaunchDial } from "../components/LaunchDial";
import { Mission } from "../components/Mission";
import { Skel, Ticker } from "../components/motion";
import { Reveal } from "../components/Reveal";
import { FUND_LABEL } from "../config";
import { useCalendar, useNow, usePool } from "../hooks/useChain";
import { compact, money, parseUnits } from "../lib/format";
import { exitMath } from "../lib/pricing";

const PRINCIPLES = [
  {
    t: "NAV, not the order book",
    d: "Exits are priced from the fund’s published NAV through a SEP‑40 feed. A stale or jumping NAV halts exits instead of mispricing them.",
  },
  {
    t: "Queue, then redeem",
    d: "Bought shares wait in the pool until the issuer’s window. Then anyone can crank them back to USDC at the redemption desk.",
  },
  {
    t: "Lenders keep the spread",
    d: "Exit fees go to USDC lenders, priced by how full the pool is: 4 bps when it is empty, up to 34 bps when it is full.",
  },
];

export function Home() {
  const pool = usePool();
  const cal = useCalendar();
  const now = useNow();
  const [sharesText, setSharesText] = useState("100");

  const p = pool.data;
  const shares = parseUnits(sharesText);
  const after =
    p && shares && p.preflight.nav > 0n
      ? Number(
          exitMath(shares, p.preflight.nav, p.scale, p.state.held_value + p.state.in_flight, p.state.total_assets, p.fee)
            .utilizationAfterBps,
        )
      : null;

  return (
    <main>
      <Hero />

      <section id="window" className="split" style={{ padding: "40px 0", borderTop: "1px solid var(--line)", scrollMarginTop: 12 }}>
        <Reveal>
          <LaunchDial cal={cal} now={now} />
        </Reveal>
        <Reveal i={1}>
          <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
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

      <section className="principles" aria-label={`How Curb treats ${FUND_LABEL}`}>
        {PRINCIPLES.map((x, i) => (
          <Reveal key={x.t} i={i}>
            <div className="principle">
              <span className="t mi">{x.t}</span>
              <span className="body">{x.d}</span>
            </div>
          </Reveal>
        ))}
      </section>

      <Mission pool={p} cal={cal} now={now} />

      <section className="sec split">
        <Reveal>
          <GoNoGo pool={p} now={now} />
        </Reveal>
        <Reveal i={1}>
          <Fuel pool={p} afterBps={after} />
        </Reveal>
      </section>
    </main>
  );
}
