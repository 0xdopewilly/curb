import { ClockSwitch } from "../components/ClockSwitch";
import { SegGauge } from "../components/Fuel";
import { Hero } from "../components/Hero";
import { arc, dialFraction, geometry } from "../components/LaunchDial";
import { PageLink, Skel, Ticker } from "../components/motion";
import { Reveal } from "../components/Reveal";
import { fundLabel } from "../config";
import { Verdict } from "../contracts/pool";
import { useCalendar, useNow, usePool, useTickets, type PoolView } from "../hooks/useChain";
import { useLendingProof } from "../hooks/useLending";
import { isOpen, windowAt, type Calendar } from "../lib/calendar";
import { bpsText, clock, compact, duration, money, navText, pct } from "../lib/format";

const RULES = [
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

const countdown = (s: number) => (s >= 3_600 ? clock(s) : duration(s));

/** Live telemetry from the three contracts, docked under the hero. */
function Dock({ pool, cal, now }: { pool: PoolView | undefined; cal: Calendar; now: number }) {
  const s = pool?.state;
  const f = pool?.preflight;
  const open = isOpen(cal, now);
  const w = windowAt(cal, now);
  const go = f?.verdict === Verdict.Go;
  const cells = [
    { k: `NAV · ${fundLabel()}`, v: f ? navText(f.nav) : null, u: f ? `printed ${duration(now - Number(f.nav_timestamp))} ago` : "" },
    { k: "POOL FUEL", v: s ? money(s.free_usdc, 0) : null, u: "USDC free to pay exits", tone: "accent" },
    { k: "IN ORBIT", v: s ? compact(s.held_shares) : null, u: "shares awaiting the window", tone: "lilac" },
    { k: "EXIT FEE NOW", v: s ? bpsText(s.fee_ppm_now) : null, u: s ? `pool ${pct(s.utilization_bps)} used` : "" },
    { k: open ? "WINDOW CLOSES IN" : "NEXT WINDOW IN", v: countdown(open ? w.closesAt - now : w.opensAt - now), u: open ? "issuer open · curb open" : "curb open now" },
  ];
  return (
    <section className="dock" aria-label="Live telemetry">
      <div className="dock-head">
        <span className="pm">
          <span className={`live-dot${go || !f ? "" : " hold"}`} aria-hidden="true" />
          LIVE TELEMETRY · STELLAR TESTNET · {f ? (go ? "NAV GUARD GO" : "NAV GUARD HOLD") : "READING…"}
        </span>
        <ClockSwitch />
      </div>
      <div className="dock-cells">
        {cells.map((c) => (
          <div className="dock-cell" key={c.k}>
            <span className="k pm">{c.k}</span>
            <span className={`v mi ${c.tone ?? ""}`}>{c.v === null ? <Skel w="6ch" /> : <Ticker value={c.v} />}</span>
            <span className="u pm">{c.u}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

function MiniDial({ cal, now }: { cal: Calendar; now: number }) {
  const geo = geometry(cal);
  const f = dialFraction(cal, now);
  const a = f * 2 * Math.PI;
  return (
    <svg className="mini-dial" viewBox="0 0 440 440" aria-hidden="true">
      <circle className="ring" cx="220" cy="220" r="186" />
      {geo.arcs.map(([x, y], i) => (
        <path key={i} className="arc" d={arc(x, y)} />
      ))}
      <circle className="pip" cx={220 + 186 * Math.sin(a)} cy={220 - 186 * Math.cos(a)} r="12" />
      <circle className="core" cx="220" cy="220" r="120" />
    </svg>
  );
}

const ARC = "M20 170 C 180 10, 420 10, 580 170";
/** Stage points along ARC (at t = 0.13, 0.38, 0.62, 0.87). */
const STOPS = [
  { x: 86, y: 116, l: "T+0", c: "accent" },
  { x: 228, y: 57, l: "ORBIT", c: "lilac", k: "orbit" },
  { x: 372, y: 57, l: "DESK", c: "lilac", k: "desk" },
  { x: 514, y: 116, l: "T+1", c: "accent" },
] as const;

function MiniArc({ inOrbit, tickets }: { inOrbit: boolean; tickets: number }) {
  const on = { orbit: inOrbit, desk: tickets > 0 };
  return (
    <svg className="mini-arc" viewBox="0 0 600 200" aria-hidden="true">
      <path className="track" d={ARC} />
      <path className="lit" d={ARC} pathLength={1} />
      {STOPS.map((p) => (
        <g key={p.l}>
          <circle cx={p.x} cy={p.y} r="11" className={`n ${p.c}${"k" in p && on[p.k] ? " on" : ""}`} />
          <text x={p.x} y={p.y + 38} textAnchor="middle" className="pm">
            {p.l}
          </text>
        </g>
      ))}
    </svg>
  );
}

/** The lending demo's last hourly run: the same loan, liquidated both ways. */
function CollateralModule({ now }: { now: number }) {
  const proof = useLendingProof();
  const p = proof.data;
  const side = (k: "curb" | "dex") => {
    if (!p) return null;
    const l = p.loan[k];
    const repaid = BigInt(l.repaid);
    const debt = repaid + BigInt(l.bad_debt);
    return { pct: debt > 0n ? Number((repaid * 10_000n) / debt) / 100 : 0, bad: BigInt(l.bad_debt) };
  };
  const rows = [
    { k: "curb" as const, label: "LIQUIDATED THROUGH CURB, AT NAV", v: side("curb") },
    { k: "dex" as const, label: "LIQUIDATED INTO A THIN PAIR", v: side("dex") },
  ];
  return (
    <PageLink to="/collateral" className="module module-wide">
      <span className="m-index mi" aria-hidden="true">04</span>
      <div className="m-copy">
        <span className="m-kicker pm">CONSOLE 04 · COLLATERAL</span>
        <span className="m-title mi">Collateral at NAV</span>
        <span className="body">
          Lending markets need to price {fundLabel()} and sell it when a loan goes bad. One trade moves a thin pair a hundredfold;
          it does not move Curb. Open the same loan in two markets and liquidate both yourself.
        </span>
      </div>
      <div className="m-duel">
        {rows.map((r) => (
          <div key={r.k} className={`m-duel-row ${r.k}`}>
            <span className="pm k">{r.label}</span>
            <span className="m-duel-bar" aria-hidden="true">
              <i style={{ ["--f" as string]: r.v ? (r.v.pct / 100).toFixed(4) : 0 }} />
            </span>
            <span className="pm v">
              {r.v ? (
                <>
                  <b className="mi">
                    <Ticker value={r.v.pct === 100 ? "100" : r.v.pct.toFixed(1)} />
                    <span className="unit pm">%</span>
                  </b>{" "}
                  repaid{r.v.bad > 0n ? ` · ${money(r.v.bad)} USDC bad debt` : " · no bad debt"}
                </>
              ) : (
                <Skel w="12ch" />
              )}
            </span>
          </div>
        ))}
      </div>
      <span className="m-foot pm">
        <span>{p ? `the same 100‑share loan · hourly proof · ${duration(now - Date.parse(p.started) / 1000)} ago` : "hourly proof on testnet"}</span>
        <span className="m-go">Open the console →</span>
      </span>
    </PageLink>
  );
}

export function Home() {
  const pool = usePool();
  const cal = useCalendar();
  const tickets = useTickets();
  const now = useNow();
  const p = pool.data;
  const s = p?.state;
  const open = isOpen(cal, now);
  const w = windowAt(cal, now);
  const flying = (tickets.data ?? []).filter((t) => !t.claimed).length;

  return (
    <main>
      <Hero />
      <Reveal>
        <Dock pool={p} cal={cal} now={now} />
      </Reveal>

      <section className="modules" aria-label="Consoles">
        <Reveal>
          <PageLink to="/exit" className="module">
            <span className="m-index mi" aria-hidden="true">01</span>
            <div className="m-visual">
              <MiniDial cal={cal} now={now} />
              <span className="m-center pm">
                <b>{countdown(open ? w.closesAt - now : w.opensAt - now)}</b>
                {open ? "window open" : "to the window"}
              </span>
            </div>
            <div className="m-copy">
              <span className="m-kicker pm">CONSOLE 01 · EXIT</span>
              <span className="m-title mi">Exit at NAV</span>
              <span className="body">Sell {fundLabel()} for USDC in one ledger, any hour, priced by the fund’s own NAV.</span>
            </div>
            <span className="m-foot pm">
              <span>{s ? `fee now ${bpsText(s.fee_ppm_now)}` : "…"}</span>
              <span className="m-go">Open the console →</span>
            </span>
          </PageLink>
        </Reveal>
        <Reveal i={1}>
          <PageLink to="/lend" className="module">
            <span className="m-index mi" aria-hidden="true">02</span>
            <div className="m-visual m-tank">
              <span className="m-big mi">{s ? <Ticker value={compact(s.free_usdc)} /> : <Skel w="5ch" />}</span>
              <span className="pm muted">USDC FREE FUEL</span>
              <SegGauge value={1 - (s?.utilization_bps ?? 0) / 10_000} segments={28} label="Free fuel" />
            </div>
            <div className="m-copy">
              <span className="m-kicker pm">CONSOLE 02 · LEND</span>
              <span className="m-title mi">Fuel the pool</span>
              <span className="body">Lend USDC, earn every exit fee and the fund’s carry while shares wait for their window.</span>
            </div>
            <span className="m-foot pm">
              <span>{s ? `${pct(s.utilization_bps)} in orbit` : "…"}</span>
              <span className="m-go">Open the console →</span>
            </span>
          </PageLink>
        </Reveal>
        <Reveal i={2}>
          <PageLink to="/queue" className="module">
            <span className="m-index mi" aria-hidden="true">03</span>
            <div className="m-visual m-queue">
              <MiniArc inOrbit={!!s && s.held_shares > 0n} tickets={flying} />
              <span className="pm muted">
                {s ? `${compact(s.held_shares)} sh in orbit · ${flying} ticket${flying === 1 ? "" : "s"} at the desk` : "reading the queue…"}
              </span>
            </div>
            <div className="m-copy">
              <span className="m-kicker pm">CONSOLE 03 · QUEUE</span>
              <span className="m-title mi">Mission control</span>
              <span className="body">Watch each exit fly from ignition to splashdown, and crank the queue yourself.</span>
            </div>
            <span className="m-foot pm">
              <span>permissionless crank</span>
              <span className="m-go">Open the console →</span>
            </span>
          </PageLink>
        </Reveal>
      </section>

      <section className="modules modules-one" aria-label="Collateral">
        <Reveal>
          <CollateralModule now={now} />
        </Reveal>
      </section>

      <section className="rules" aria-label={`How Curb treats ${fundLabel()}`}>
        <div className="rules-head">
          <span className="pm muted">FLIGHT RULES</span>
          <h2 className="mi">Three rules the contract keeps</h2>
        </div>
        <div className="rules-list">
          {RULES.map((x, i) => (
            <Reveal key={x.t} i={i}>
              <div className="rule">
                <span className="r-n mi" aria-hidden="true">0{i + 1}</span>
                <span className="t mi">{x.t}</span>
                <span className="body">{x.d}</span>
              </div>
            </Reveal>
          ))}
        </div>
      </section>
    </main>
  );
}
