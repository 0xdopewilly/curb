import { ClockSwitch } from "../components/ClockSwitch";
import { Crank, FlightBoard, RecentFlights, Trajectory } from "../components/Mission";
import { Flap } from "../components/motion";
import { PageHead } from "../components/PageHead";
import { Reveal } from "../components/Reveal";
import { useCalendar, useNow, usePool } from "../hooks/useChain";
import { isOpen, windowAt } from "../lib/calendar";
import { etLabel } from "../lib/format";

export function QueuePage() {
  const pool = usePool();
  const cal = useCalendar();
  const now = useNow();
  const p = pool.data;
  const open = isOpen(cal, now);
  const w = windowAt(cal, now);
  const offset = cal.kind === "weekly" ? cal.offset : undefined;
  return (
    <main className="page">
      <PageHead
        index="03"
        kicker={<Flap text={open ? `ISSUER WINDOW OPEN · CLOSES ${etLabel(w.closesAt, offset)}` : `ISSUER CLOSED · OPENS ${etLabel(w.opensAt, offset)}`} />}
        title="Mission control"
        lede="How one exit flies, live from the contracts: bought shares wait in orbit for the issuer’s window, re‑enter at the redemption desk, and splash down as USDC for the lenders."
      >
        <ClockSwitch note />
      </PageHead>

      <section id="mission">
        <Reveal>
          <Trajectory pool={p} />
        </Reveal>
      </section>

      <section className="console-grid">
        <Reveal>
          <div className="stack">
            <FlightBoard pool={p} cal={cal} now={now} />
            <Crank pool={p} cal={cal} now={now} />
          </div>
        </Reveal>
        <Reveal i={1}>
          <RecentFlights now={now} limit={12} />
        </Reveal>
      </section>
    </main>
  );
}
