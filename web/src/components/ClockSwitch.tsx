import { clocks, setClock, useDeployment, type Clock } from "../config";
import { useIndicator, viewTransition } from "./motion";

const LABEL: Record<Clock, string> = { weekly: "Fund hours", rapid: "10‑min demo" };

/**
 * Which desk the app is flying against: real US fund hours, or the same
 * contracts on a ten-minute clock. Switches in place: the pill slides, the
 * numbers roll over to the other deployment, nothing reloads.
 */
export function ClockSwitch({ note = false }: { note?: boolean }) {
  const d = useDeployment();
  const seg = useIndicator<HTMLDivElement>(d.schedule);
  if (clocks.length < 2) return null;
  return (
    <div className="clock-switch">
      <div className="tabs seg" role="radiogroup" aria-label="Demo clock" ref={seg}>
        {clocks.map((c) => (
          <button
            key={c}
            role="radio"
            aria-checked={d.schedule === c}
            className={`pill${d.schedule === c ? " on" : ""}`}
            onClick={() => d.schedule !== c && viewTransition("clock", () => setClock(c))}
          >
            {LABEL[c]}
          </button>
        ))}
      </div>
      {note && (
        <span className="note">
          {d.schedule === "weekly"
            ? "Real US fund hours: a full cycle takes a business day."
            : "Same contracts on a fast clock: exit, hand off and settle in ten minutes."}
        </span>
      )}
    </div>
  );
}
