import type { Asset } from "@stellar/stellar-sdk";
import { useState } from "react";
import { fundLabel } from "../config";
import { Verdict } from "../contracts/pool";
import { useActions } from "../hooks/useActions";
import { useAccount, type PoolView } from "../hooks/useChain";
import { isOpen, windowAt, type Calendar } from "../lib/calendar";
import { bpsText, compact, duration, etLabel, money, navText, parseUnits } from "../lib/format";
import { exitMath } from "../lib/pricing";
import { explorer } from "../lib/stellar";
import { useWallet } from "../lib/wallet";
import { LAUNCH_EVENT } from "./Hero";
import { PageLink, Swap, Ticker } from "./motion";

/** Sparks thrown off when an exit lands: angle and reach for each. */
const SPARKS = Array.from({ length: 18 }, (_, i) => ({ a: i * 20 + (i % 3) * 6, d: 70 + ((i * 37) % 70) }));

/** Slippage allowed between the quote and the ledger: 5 bps. */
const TOLERANCE = 2_000n;

interface Props {
  pool: PoolView | undefined;
  scale: bigint;
  cal: Calendar;
  now: number;
  sharesText: string;
  setSharesText: (s: string) => void;
}

interface Landed {
  shares: bigint;
  out: bigint;
  nav: bigint;
  feePpm: bigint;
  hash: string;
}

export function FlightPlan({ pool, scale, cal, now, sharesText, setSharesText }: Props) {
  const { address, connect } = useWallet();
  const account = useAccount(address);
  const acts = useActions();
  const [landed, setLanded] = useState<Landed | null>(null);

  const shares = parseUnits(sharesText);
  const nav = pool?.preflight.nav ?? 0n;
  const m =
    pool && shares && nav > 0n
      ? exitMath(shares, nav, scale, pool.state.held_value + pool.state.in_flight, pool.state.total_assets, pool.fee)
      : null;
  const verdict = pool?.preflight.verdict ?? Verdict.Go;
  const halted = verdict !== Verdict.Go;
  const navAge = pool ? now - Number(pool.preflight.nav_timestamp) : 0;
  const tooOld = pool ? navAge > Number(pool.preflight.guard.max_nav_age_secs) : false;
  const free = pool?.state.free_usdc ?? 0n;
  const acc = account.data;
  const held = acc?.fund?.balance ?? 0n;

  // What the one big button does next.
  let action: { text: string; run?: () => void; busy?: boolean } = { text: "Loading the pool…" };
  const missing: Asset[] = [];
  if (acc && !acc.fund) missing.push(acts.assets.FUND);
  if (acc && !acc.usdc) missing.push(acts.assets.USDC);

  if (!address) action = { text: "Connect wallet to escape", run: () => void connect() };
  else if (account.isLoading || !acc) action = { text: "Checking your wallet…" };
  else if (!acc.exists)
    action = { text: "Activate your testnet account", run: () => void acts.fundAccount(), busy: acts.busy === "fund" };
  else if (missing.length)
    action = {
      text: `Add ${missing.map((a) => (a.code === acts.fundCode ? fundLabel() : a.code)).join(" and ")} to your wallet`,
      run: () => void acts.addTrustlines(missing),
      busy: acts.busy === "trust",
    };
  else if (held === 0n)
    action = { text: "Get 1,000 demo fund shares", run: () => void acts.claimShares(), busy: acts.busy === "faucet" };
  else if (halted) action = { text: "Exits paused · NAV guard says no‑go" };
  else if (!shares) action = { text: "Enter shares to exit" };
  else if (shares > held) action = { text: `You hold ${compact(held)} ${fundLabel()}` };
  else if (m && m.out > free) action = { text: `Not enough fuel · max ${money(free)} USDC` };
  else if (m && m.out <= 0n) action = { text: "Too small to exit" };
  else if (m)
    action = {
      text: "Escape now",
      busy: acts.busy === "exit",
      run: async () => {
        const res = await acts.exit(shares!, m.out - m.out / TOLERANCE);
        if (res) {
          setLanded({ shares: shares!, out: res.result, nav, feePpm: m.feePpm, hash: res.hash });
          window.dispatchEvent(new Event(LAUNCH_EVENT));
        }
      },
    };

  const steps = acc
    ? [
        { label: "Testnet account", done: acc.exists },
        { label: `Trustlines for ${fundLabel()} and USDC`, done: !!acc.fund && !!acc.usdc },
        { label: "Approved by the transfer agent, holding shares", done: !!acc.fund?.authorized && held > 0n },
      ]
    : [];
  const onboarding = address && acc && steps.some((s) => !s.done);
  const nextStep = steps.findIndex((s) => !s.done);

  const w = windowAt(cal, now);
  const reentry = isOpen(cal, now) ? "This window · any crank" : etLabel(w.opensAt, cal.kind === "weekly" ? cal.offset : undefined);

  if (landed)
    return (
      <div className="card escaped landed">
        <div className="card-head">
          <span className="mi card-title" style={{ color: "var(--accent-ink)" }}>
            Escaped
          </span>
          <a className="pm muted" style={{ fontSize: 12, textDecoration: "none" }} href={explorer.tx(landed.hash)} target="_blank" rel="noreferrer">
            tx {landed.hash.slice(0, 8)}… ↗
          </a>
        </div>
        <span className="pm landed-sum" style={{ fontSize: 44, lineHeight: 1.1 }}>
          <span className="burst" aria-hidden="true">
            {SPARKS.map((p, i) => (
              <i key={i} style={{ ["--a" as string]: `${p.a}deg`, ["--d" as string]: `${p.d}px`, ["--k" as string]: i }} />
            ))}
          </span>
          <Ticker value={money(landed.out)} /> <span style={{ fontSize: 18, color: "var(--muted)" }}>USDC</span>
        </span>
        <span className="body">
          In your wallet. Your {compact(landed.shares)} {fundLabel()} are now in orbit, queued for the issuer’s next window.
        </span>
        <div className="facts pm" style={{ borderTop: "1px solid var(--line-2)", paddingTop: 16 }}>
          <div>
            <span className="k">PRICED AT</span>
            <span>NAV {navText(landed.nav)}</span>
          </div>
          <div>
            <span className="k">FEE PAID</span>
            <span>{bpsText(Number(landed.feePpm))}</span>
          </div>
          <div>
            <span className="k">RE‑ENTRY</span>
            <span>{reentry}</span>
          </div>
        </div>
        <div className="cta-row">
          <PageLink to="/queue" className="go-btn" style={{ flex: "1 1 160px", textAlign: "center", textDecoration: "none" }}>
            Track it in orbit
          </PageLink>
          <button className="ghost-btn" style={{ flex: "1 1 160px" }} onClick={() => setLanded(null)}>
            Fly again
          </button>
        </div>
      </div>
    );

  const enabled = !!action.run && !action.busy;
  return (
    <div className="card">
      <div className="card-head">
        <span className="mi card-title">Flight plan</span>
        <span className="pm muted" style={{ fontSize: 12 }}>
          ledger close ~5 s
        </span>
      </div>

      <label className="field-label">
        <span>
          You exit
          {held > 0n && (
            <button className="max pm" type="button" onClick={() => setSharesText(String(Number(held) / 1e7))}>
              MAX {compact(held)}
            </button>
          )}
        </span>
        <span className="field">
          <input
            className="pm"
            value={sharesText}
            onChange={(e) => setSharesText(e.target.value)}
            inputMode="decimal"
            aria-label="Fund shares to exit"
          />
          <span className="token pm">{fundLabel()}</span>
        </span>
      </label>

      <label className="field-label">
        <span>You receive now</span>
        <span className="field">
          <span className="pm big" style={{ color: m && !halted && m.out <= free ? "var(--accent-ink)" : "var(--muted)", transition: "color 0.3s" }}>
            <Ticker value={m ? money(m.out) : "0.00"} />
          </span>
          <span className="token pm">USDC</span>
        </span>
      </label>

      <div className="facts pm">
        <div>
          <span className="k">NAV</span>
          <Ticker value={nav > 0n ? navText(nav) : "…"} />
        </div>
        <div>
          <span className="k">FEE</span>
          <Ticker value={m ? bpsText(Number(m.feePpm)) : pool ? bpsText(pool.state.fee_ppm_now) : "…"} />
        </div>
        <div>
          <span className="k">NAV AGE</span>
          <Ticker value={pool ? duration(navAge) : "…"} style={{ color: tooOld ? "var(--red)" : undefined }} />
        </div>
      </div>

      {onboarding && (
        <div className="checklist" aria-label="Wallet pre-flight">
          {steps.map((s, i) => (
            <div key={s.label} className={`check${s.done ? " done" : i === nextStep ? " next" : ""}`} style={{ ["--k" as string]: i }}>
              <span className="dot" aria-hidden="true">
                {s.done && (
                  <svg width="10" height="10" viewBox="0 0 10 10">
                    <path d="M2 5.2l2 2L8 3" stroke="#0b0b0b" strokeWidth="1.6" fill="none" />
                  </svg>
                )}
              </span>
              <span>{s.label}</span>
            </div>
          ))}
        </div>
      )}

      <button
        className={`go-btn${action.busy ? " busy" : ""}`}
        disabled={!enabled}
        onClick={action.run}
        aria-busy={action.busy}
      >
        <Swap text={action.busy ? "Waiting for the ledger…" : action.text} busy={action.busy} />
      </button>

      <p className="note">
        {m && !halted
          ? `You get at least ${money(m.out - m.out / TOLERANCE)} USDC or the exit does not happen. `
          : ""}
        Priced from the fund’s NAV feed. The DEX price is never read.
      </p>
    </div>
  );
}
