import { useMemo, useState } from "react";
import { atHourOfWeek, hourOfWeek, isOpen, windowAt, type Calendar } from "../lib/calendar";
import { clocks, deployment, FUND_LABEL, setClock } from "../config";
import { clock, duration, etLabel } from "../lib/format";
import { useIndicator } from "./motion";

const C = 220;
const R = 186;
const DAYS = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"];

const point = (f: number, r: number) => {
  const a = f * 2 * Math.PI;
  return [C + r * Math.sin(a), C - r * Math.cos(a)] as const;
};

function arc(f0: number, f1: number): string {
  const [x0, y0] = point(f0, R);
  const [x1, y1] = point(f1, R);
  const large = f1 - f0 > 0.5 ? 1 : 0;
  return `M ${x0.toFixed(1)} ${y0.toFixed(1)} A ${R} ${R} 0 ${large} 1 ${x1.toFixed(1)} ${y1.toFixed(1)}`;
}

/** Where on the dial (0 to 1) a moment falls, and the windows to draw. */
function geometry(cal: Calendar) {
  if (cal.kind === "weekly") {
    const arcs = [0, 1, 2, 3, 4].map((d) => [(d * 24 + cal.open / 3_600) / 168, (d * 24 + cal.close / 3_600) / 168] as const);
    return { arcs, ticks: 7, labels: DAYS.map((d, i) => [d, (i + 0.5) / 7] as const) };
  }
  const minutes = cal.period / 60;
  return {
    arcs: [[0, cal.open / cal.period] as const],
    ticks: minutes,
    labels: Array.from({ length: minutes }, (_, i) => [`${i}′`, i / minutes] as const),
  };
}

const PRESETS: [string, number][] = [
  ["Sat 02:15", 122.25],
  ["Mon 11:30", 11.5],
  ["Wed 22:15", 70.25],
  ["Fri 15:45", 111.75],
];

export function LaunchDial({ cal, now }: { cal: Calendar; now: number }) {
  const [preview, setPreview] = useState<number | null>(null);
  const weekly = cal.kind === "weekly";
  const at = preview === null ? now : atHourOfWeek(cal, now, preview);
  const open = isOpen(cal, at);
  const w = windowAt(cal, at);
  const until = open ? w.closesAt - at : w.opensAt - at;
  const how = hourOfWeek(cal, at);
  const fraction = weekly ? how / 168 : (at % cal.period) / cal.period;
  const geo = useMemo(() => geometry(cal), [cal]);
  const openArc = open ? geo.arcs.findIndex(([a, b]) => fraction >= a && fraction < b) : -1;
  const offset = weekly ? cal.offset : undefined;

  const clockSeg = useIndicator<HTMLDivElement>(deployment.schedule);
  const chipSeg = useIndicator<HTMLDivElement>(preview);

  return (
    <div className="dial-col">
      <div className="dial-head">
        <span className="mi card-title">Launch window</span>
        <span className="pm muted" style={{ fontSize: 12 }}>
          {preview === null ? "LIVE · " : "PREVIEW · "}
          {weekly ? `${FUND_LABEL} · one week` : `${FUND_LABEL} · ${cal.period / 60}‑min cycle`}
        </span>
      </div>
      {clocks.length > 1 && (
        <div className="clock-switch">
          <div className="tabs seg" role="radiogroup" aria-label="Demo clock" ref={clockSeg}>
            {clocks.map((c) => (
              <button
                key={c}
                role="radio"
                aria-checked={deployment.schedule === c}
                className={`pill${deployment.schedule === c ? " on" : ""}`}
                onClick={() => deployment.schedule !== c && setClock(c)}
              >
                {c === "weekly" ? "Fund hours" : "10‑min demo"}
              </button>
            ))}
          </div>
          <span className="note">
            {weekly
              ? "Real US fund hours: a full cycle takes a business day."
              : "Same contracts on a fast clock: exit, hand off and settle in ten minutes."}
          </span>
        </div>
      )}
      <svg
        className="dial"
        viewBox="-10 -10 460 460"
        role="img"
        aria-label={`The issuer's redemption windows drawn around a ${weekly ? "week" : "cycle"}. ${open ? "The window is open" : "The window is closed"}; the marker shows ${preview === null ? "now" : "the chosen time"}.`}
      >
        <circle className="ring" cx={C} cy={C} r={R} />
        <circle className="ring-2" cx={C} cy={C} r={150} />
        <g className="ticks">
          {Array.from({ length: geo.ticks }, (_, i) => {
            const [x0, y0] = point(i / geo.ticks, 194);
            const [x1, y1] = point(i / geo.ticks, 174);
            return <line key={i} x1={x0} y1={y0} x2={x1} y2={y1} />;
          })}
        </g>
        {geo.arcs.map(([a, b], i) => (
          <path key={i} className={`arc${i === openArc ? " now" : ""}`} d={arc(a, b)} pathLength={1} style={{ ["--k" as string]: i }} />
        ))}
        <g className="pm" textAnchor="middle">
          {geo.labels.map(([d, f]) => {
            const [x, y] = point(f, 210);
            return (
              <text key={d} className="day" x={x} y={y + 4}>
                {d}
              </text>
            );
          })}
        </g>
        <g className="sweep">
          <circle cx={C} cy={34} r={2.5} />
        </g>
        <g className="marker" style={{ transform: `rotate(${(fraction * 360).toFixed(2)}deg)` }}>
          <line x1={C} y1={C} x2={C} y2={34} stroke={open ? "var(--accent)" : "var(--lilac)"} strokeWidth={1.5} strokeDasharray="3 5" />
          <circle cx={C} cy={34} r={8} fill={open ? "var(--accent)" : "var(--lilac)"} />
        </g>
        <circle className="hole" cx={C} cy={C} r={96} />
        <text x={C} y={196} textAnchor="middle" className="pm" fontSize="12" fill="var(--muted)">
          {open ? "WINDOW CLOSES IN" : "NEXT WINDOW IN"}
        </text>
        <text x={C} y={232} textAnchor="middle" className="pm" fontSize="32" fill="var(--ink)">
          {until >= 3_600 ? clock(until) : duration(until)}
        </text>
        <text x={C} y={258} textAnchor="middle" className="pm" fontSize="12" fill="var(--accent-ink)">
          {open ? "ISSUER OPEN · CURB OPEN" : "CURB OPEN NOW"}
        </text>
        <text x={C} y={280} textAnchor="middle" className="pm" fontSize="11" fill="var(--lilac)">
          {etLabel(at, offset)}
        </text>
      </svg>
      {weekly && (
        <div style={{ alignSelf: "stretch", display: "flex", flexDirection: "column", gap: 8 }}>
          <label style={{ display: "flex", flexDirection: "column", gap: 2 }}>
            <span className="pm muted" style={{ fontSize: 11, letterSpacing: "0.06em" }}>
              DRAG THROUGH THE WEEK
            </span>
            <input
              className="scrub"
              type="range"
              min={0}
              max={167.75}
              step={0.25}
              value={how}
              onChange={(e) => setPreview(Number(e.target.value))}
              aria-label="Time of week"
            />
          </label>
          <div className="chips seg" ref={chipSeg}>
            <button className={`chip pm${preview === null ? " on" : ""}`} onClick={() => setPreview(null)}>
              Now
            </button>
            {PRESETS.map(([label, h]) => (
              <button key={label} className={`chip pm${preview === h ? " on" : ""}`} onClick={() => setPreview(h)}>
                {label}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
