import { fundLabel } from "../config";
import { useActions } from "../hooks/useActions";
import { useActivity, useTickets, type Activity, type ActivityRow, type PoolView } from "../hooks/useChain";
import { isOpen, windowAt, type Calendar } from "../lib/calendar";
import { compact, duration, etLabel, money, navText, short } from "../lib/format";
import { explorer } from "../lib/stellar";
import { Flap, Swap, useInView } from "./motion";
import { Reveal } from "./Reveal";

/** Where each stage sits along the trajectory, as a share of its length: the comet lights them as it passes. */
const NODES = [
  { x: 150, y: 164, f: 0.131, c: "var(--accent)" },
  { x: 450, y: 70, f: 0.382, c: "var(--lilac)" },
  { x: 750, y: 70, f: 0.618, c: "var(--lilac)" },
  { x: 1050, y: 164, f: 0.869, c: "var(--accent)" },
];

const PATH =
  "M0 230 L40 212 L80 194 L120 177 L160 160 L200 144 L240 129 L280 115 L320 102 L360 91 L400 81 L440 72 L480 66 L520 61 L560 58 L600 57 L640 58 L680 61 L720 66 L760 72 L800 81 L840 91 L880 102 L920 115 L960 129 L1000 144 L1040 160 L1080 177 L1120 194 L1160 212 L1200 230";

const STAGES = [
  { n: "01 · T+0", t: "Ignition", c: "var(--accent-ink)", d: "You sell fund shares at NAV minus the fee. USDC lands in one ledger, about five seconds." },
  { n: "02 · Until the window", t: "Orbit", c: "var(--lilac)", d: "The pool holds your shares. Their value still follows the fund’s NAV, for lenders." },
  { n: "03 · Window opens", t: "Re‑entry", c: "var(--lilac)", d: "Anyone can crank the queue. Shares go back to the issuer’s redemption desk at NAV." },
  { n: "04 · T+1", t: "Splashdown", c: "var(--accent-ink)", d: "The desk settles in USDC to the pool. Lenders keep the fee and the carry." },
];

/** The arc an exit flies, from ignition to splashdown, with live counts at each stage. */
export function Trajectory({ pool }: { pool: PoolView | undefined }) {
  const tickets = useTickets();
  const traj = useInView<SVGSVGElement>();
  const list = tickets.data ?? [];
  const held = pool?.state.held_shares ?? 0n;
  const counts = [
    null,
    held > 0n ? `${compact(held)} sh` : "empty",
    `${list.filter((t) => !t.claimed).length} ticket${list.filter((t) => !t.claimed).length === 1 ? "" : "s"}`,
    null,
  ];
  return (
    <div className="card traj-card">
      <svg className="trajectory" viewBox="0 0 1200 250" width="100%" aria-hidden="true" ref={traj}>
        <defs>
          <linearGradient id="traj-glow" x1="0" x2="1">
            <stop offset="0" stopColor="var(--accent)" />
            <stop offset="0.5" stopColor="var(--lilac)" />
            <stop offset="1" stopColor="var(--accent)" />
          </linearGradient>
        </defs>
        <path className="path-glow" d={PATH} stroke="url(#traj-glow)" />
        <path className="path" d={PATH} />
        <path className="comet" pathLength={1000} d={PATH} />
        {NODES.map((n, k) => (
          <g key={n.x} style={{ ["--k" as string]: k, ["--t" as string]: `${((n.f - 0.04) * 7).toFixed(2)}s` }}>
            <circle className="ping" cx={n.x} cy={n.y} r="7" fill="none" stroke={n.c} strokeWidth="1.5" />
            <circle className="halo" cx={n.x} cy={n.y} r="18" fill={n.c} />
            <circle className="node" cx={n.x} cy={n.y} r="7" fill={n.c} />
            {counts[k] && (
              <text className="count pm" x={n.x} y={n.y - 26} textAnchor="middle">
                {counts[k]}
              </text>
            )}
          </g>
        ))}
      </svg>
      <div className="stages">
        {STAGES.map((s, i) => (
          <Reveal key={s.t} i={i}>
            <div className="stage">
              <span className="n pm" style={{ color: s.c }}>
                {s.n}
              </span>
              <span className="t mi">{s.t}</span>
              <span className="body">{s.d}</span>
            </div>
          </Reveal>
        ))}
      </div>
    </div>
  );
}

/** Every flight in the air: shares held for the window, and tickets at the desk. */
export function FlightBoard({ pool, cal, now }: { pool: PoolView | undefined; cal: Calendar; now: number }) {
  const tickets = useTickets();
  const board = useInView<HTMLDivElement>();
  const offset = cal.kind === "weekly" ? cal.offset : undefined;
  const open = isOpen(cal, now);
  const held = pool?.state.held_shares ?? 0n;
  const list = tickets.data ?? [];
  return (
    <div className="card">
      <div className="card-head">
        <span className="mi card-title">Flight board · live</span>
        <span className="pm muted" style={{ fontSize: 12 }}>
          from the pool and desk contracts
        </span>
      </div>
      <div className="board pm stagger" ref={board}>
        <div className="board-row head">
          <span>FLIGHT</span>
          <span>SHARES</span>
          <span>USDC</span>
          <span>STATUS</span>
        </div>
        <div className="board-row">
          <span>In orbit</span>
          <span>{compact(held)}</span>
          <span>{pool ? money(pool.state.held_value) : "…"}</span>
          <span className="status" style={{ color: held > 0n ? "var(--lilac)" : "var(--muted)" }}>
            <i />
            <Flap text={held === 0n ? "EMPTY" : open ? "WINDOW OPEN" : "AWAITING WINDOW"} />
          </span>
        </div>
        {list.map((t) => {
          const due = Number(t.settles_at) <= now;
          return (
            <div className="board-row" key={String(t.id)}>
              <span>
                Ticket #{String(t.id)}
                <br />
                <span className="muted" style={{ fontSize: 11 }}>
                  struck at {navText(t.nav)}
                </span>
              </span>
              <span>{compact(t.shares)}</span>
              <span>{money(t.payout)}</span>
              <span className="status" style={{ color: due ? "var(--accent-ink)" : "var(--lilac)" }}>
                <i />
                <Flap text={due ? "SPLASHDOWN READY" : `RE‑ENTRY · ${etLabel(Number(t.settles_at), offset)}`} />
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** The permissionless crank, and why it can or cannot run right now. */
export function Crank({ pool, cal, now }: { pool: PoolView | undefined; cal: Calendar; now: number }) {
  const tickets = useTickets();
  const acts = useActions();
  const offset = cal.kind === "weekly" ? cal.offset : undefined;
  const open = isOpen(cal, now);
  const w = windowAt(cal, now);
  const held = pool?.state.held_shares ?? 0n;
  const list = tickets.data ?? [];
  const ready = list.filter((t) => !t.claimed && Number(t.settles_at) <= now);
  const crankable = (held > 0n && open) || ready.length > 0;
  const why = ready.length
    ? `${ready.length} ticket${ready.length > 1 ? "s" : ""} ready to collect`
    : held > 0n && open
      ? `${compact(held)} ${fundLabel()} ready to hand to the desk`
      : held > 0n
        ? `Window opens ${etLabel(w.opensAt, offset)} (in ${duration(w.opensAt - now)})`
        : list.length
          ? `Next splashdown ${etLabel(Number(list[0].settles_at), offset)}`
          : "Nothing in orbit right now";
  return (
    <div className="card crank-card">
      <div className="card-head">
        <span className="mi card-title">The crank</span>
        <span className="pm muted" style={{ fontSize: 12 }}>
          permissionless
        </span>
      </div>
      <p className="note">
        Anyone can push the queue forward: hand held shares to the desk while its window is open, and collect tickets
        that have settled. It is never needed for your exit to pay. A keeper runs it every few minutes too.
      </p>
      <button
        className={`go-btn${acts.busy === "crank" ? " busy" : ""}`}
        disabled={!crankable || !!acts.busy}
        onClick={() => void acts.crank()}
      >
        <Swap text={acts.busy === "crank" ? "Waiting for the ledger…" : crankable ? "Run the crank" : "Nothing to crank yet"} busy={acts.busy === "crank"} />
      </button>
      <span className="pm muted" style={{ fontSize: 12 }}>
        <Flap text={why} />
      </span>
    </div>
  );
}

/** Contract events, newest first; optionally only some kinds. */
export function RecentFlights({
  now,
  title = "Recent flights",
  kinds,
  limit = 9,
  empty = "No activity yet.",
}: {
  now: number;
  title?: string;
  kinds?: Activity["kind"][];
  limit?: number;
  empty?: string;
}) {
  const activity = useActivity();
  const rows = (activity.data ?? []).filter((r) => !kinds || kinds.includes(r.event.kind)).slice(0, limit);
  return (
    <div className="card">
      <div className="card-head">
        <span className="mi card-title">{title}</span>
        <span className="pm muted" style={{ fontSize: 12 }}>
          contract events
        </span>
      </div>
      <div className="feed pm">
        {activity.isLoading && <span className="note">Reading events…</span>}
        {activity.data && rows.length === 0 && <span className="note">{empty}</span>}
        {rows.map((row, k) => (
          <FeedRow key={row.id} row={row} now={now} k={k} />
        ))}
      </div>
    </div>
  );
}

function FeedRow({ row, now, k }: { row: ActivityRow; now: number; k: number }) {
  const e = row.event;
  const fund = fundLabel();
  let text: string;
  let tone = "lilac";
  switch (e.kind) {
    case "exit":
      text = `Exit · ${compact(e.shares)} ${fund} → ${money(e.out)} USDC · ${short(e.who)}`;
      tone = "accent";
      break;
    case "deposit":
      text = `Lend · ${money(e.assets)} USDC · ${short(e.who)}`;
      break;
    case "withdraw":
      text = `Withdraw · ${money(e.assets)} USDC · ${short(e.who)}`;
      tone = "muted";
      break;
    case "submitted":
      text = `Re‑entry · ticket #${e.ticket} · ${compact(e.shares)} ${fund} to the desk`;
      break;
    case "collected":
      text = `Splashdown · ticket #${e.ticket} · ${money(e.payout)} USDC back`;
      tone = "accent";
      break;
    case "drip":
      text = `Demo shares · ${compact(e.amount)} ${fund} · ${short(e.who)}`;
      tone = "muted";
      break;
  }
  return (
    <div className={`feed-row tone-${tone}`} style={{ ["--k" as string]: k }}>
      <span>{text}</span>
      <a href={explorer.tx(row.hash)} target="_blank" rel="noreferrer" title={`Ledger ${row.ledger}`}>
        {duration(now - row.at)} ago ↗
      </a>
    </div>
  );
}
