import { useEffect, useState } from "react";
import { useCalendar, useNow } from "../hooks/useChain";
import { isOpen, windowAt } from "../lib/calendar";
import { etLabel } from "../lib/format";
import { Flap, PageLink } from "./motion";

const TITLE = "Exit velocity for tokenized funds".split(" ");

/** Fired after a successful exit: the hero coin leaves orbit. */
export const LAUNCH_EVENT = "curb:launch";

export function Hero() {
  const cal = useCalendar();
  const now = useNow(15_000);
  const open = isOpen(cal, now);
  const w = windowAt(cal, now);
  const [launch, setLaunch] = useState(0);
  const weekly = cal.kind === "weekly";
  const offset = weekly ? cal.offset : undefined;
  const clockTag = weekly ? "" : "10‑MIN DEMO CLOCK · ";

  useEffect(() => {
    const go = () => setLaunch((n) => n + 1);
    window.addEventListener(LAUNCH_EVENT, go);
    return () => window.removeEventListener(LAUNCH_EVENT, go);
  }, []);

  return (
    <section className="hero">
      <img
        className="hero-art"
        src="/img/orbit-2200.webp"
        srcSet="/img/orbit-1100.webp 1100w, /img/orbit-2200.webp 2200w"
        sizes="(max-width: 760px) 128vw, 980px"
        width={2200}
        height={1800}
        alt="A dark planet with a gold orbit; one gold token leaves the orbit on a tangent"
      />
      <span key={launch} className={`hero-coin${launch ? " go" : ""}`} aria-hidden="true" />
      <div className="hero-copy">
        <span className="eyebrow pm">
          <Flap
            text={
              clockTag +
              (open
                ? `ISSUER WINDOW OPEN · CLOSES ${etLabel(w.closesAt, offset)}`
                : `ISSUER CLOSED UNTIL ${etLabel(w.opensAt, offset)} · CURB OPEN`)
            }
          />
        </span>
        <h1 className="mi" aria-label={TITLE.join(" ")}>
          {TITLE.map((word, k) => (
            <span key={k}>
              <span className="w" aria-hidden="true">
                <span style={{ ["--k" as string]: k }}>{word}</span>
              </span>{" "}
            </span>
          ))}
        </h1>
        <p className="lede">
          {weekly
            ? "A demo fund’s issuer redeems about 35 hours a week. Curb pays its NAV in USDC during the other 133, to holders and to lending markets liquidating it as collateral, then waits for the window."
            : `On this demo clock the issuer’s desk opens for ${cal.open / 60} minutes in every ${cal.period / 60}. Curb pays NAV in USDC at any moment, to holders and to lending markets liquidating it as collateral, then waits for the window.`}
        </p>
        <div className="cta-row">
          <PageLink to="/exit" className="btn-accent">
            Exit at NAV
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
              <path d="M3 13L13 3M6 3h7v7" stroke="currentColor" strokeWidth="1.8" fill="none" />
            </svg>
          </PageLink>
          <PageLink to="/collateral" className="btn-link">
            Liquidate at NAV
          </PageLink>
          <PageLink to="/docs" className="btn-link">
            How it works
          </PageLink>
        </div>
      </div>
    </section>
  );
}
