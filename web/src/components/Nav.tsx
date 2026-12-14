import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { network } from "../config";
import { useLedger } from "../hooks/useChain";
import { short } from "../lib/format";
import { explorer } from "../lib/stellar";
import { useTheme } from "../lib/theme";
import { useWallet } from "../lib/wallet";
import { PageLink, Ticker, useIndicator } from "./motion";
import { useToast } from "./Toasts";

const SECTIONS = [
  { id: "window", label: "Exit" },
  { id: "fuel", label: "Lend" },
  { id: "mission", label: "Queue" },
] as const;

/** Which home section is on screen, for the pill highlight. */
function useActiveSection(enabled: boolean): string {
  const [active, setActive] = useState("window");
  useEffect(() => {
    if (!enabled) return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) if (e.isIntersecting) setActive(e.target.id);
      },
      { rootMargin: "-45% 0px -50% 0px" },
    );
    for (const s of SECTIONS) {
      const el = document.getElementById(s.id);
      if (el) io.observe(el);
    }
    // At the top of the page the hero is the exit: keep Exit lit there.
    const hero = document.querySelector(".hero");
    const top = new IntersectionObserver(([e]) => e.isIntersecting && setActive("window"), { threshold: 0.6 });
    if (hero) top.observe(hero);
    return () => {
      io.disconnect();
      top.disconnect();
    };
  }, [enabled]);
  return active;
}

export function Nav() {
  const { pathname } = useLocation();
  const onDocs = pathname.startsWith("/docs");
  const active = useActiveSection(!onDocs);
  const ledger = useLedger();
  const [theme, toggleTheme] = useTheme();
  const pills = useIndicator<HTMLDivElement>(onDocs ? "docs" : active);
  const [spun, setSpun] = useState(false);

  return (
    <nav className="nav" aria-label="Main">
      <PageLink to="/" className="brand mi" aria-label="Curb home">
        <span className="brand-dot" aria-hidden="true" />
        Curb
      </PageLink>
      <div className="pills seg" ref={pills}>
        {SECTIONS.map((s) => (
          <PageLink key={s.id} to={`/#${s.id}`} className={`pill${!onDocs && active === s.id ? " on" : ""}`}>
            {s.label}
          </PageLink>
        ))}
        <PageLink to="/docs" className={`pill${onDocs ? " on" : ""}`}>
          Docs
        </PageLink>
      </div>
      <div className="nav-right">
        <a className="live-chip pm" href={`${network.explorer}/ledger/${ledger.data?.sequence ?? ""}`} target="_blank" rel="noreferrer">
          <span className="live-dot" aria-hidden="true" />
          TESTNET
          <span className="ledger">
            {" · LEDGER "}
            {ledger.data ? <Ticker value={ledger.data.sequence.toLocaleString("en-US")} /> : "…"}
          </span>
        </a>
        <button
          className="icon-btn theme-btn"
          onClick={(e) => {
            setSpun(true);
            toggleTheme(e);
          }} aria-label={theme === "night" ? "Switch to day theme" : "Switch to night theme"}>
          {theme === "night" ? (
            <svg key="sun" className={`theme-icon${spun ? " spin" : ""}`} width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="12" cy="12" r="4.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
              <g stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
                <path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8" />
              </g>
            </svg>
          ) : (
            <svg key="moon" className={`theme-icon${spun ? " spin" : ""}`} width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
            </svg>
          )}
        </button>
        <WalletButton />
      </div>
    </nav>
  );
}

function WalletButton() {
  const { address, kind, connect, disconnect } = useWallet();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const toast = useToast();

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  if (!address)
    return (
      <button className="wallet-btn" onClick={() => void connect()}>
        Connect wallet
      </button>
    );

  return (
    <div className="wallet-menu" ref={ref}>
      <button className="wallet-btn pm" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="menu">
        <span className="live-dot" aria-hidden="true" />
        {short(address)}
      </button>
      {open && (
        <div className="menu" role="menu">
          <div className="menu-head">
            <span className="pm muted" style={{ fontSize: 11, letterSpacing: "0.06em" }}>
              {kind === "burner" ? "TEST WALLET IN THIS BROWSER · TESTNET" : "CONNECTED · TESTNET"}
            </span>
            <span className="pm" style={{ fontSize: 13, wordBreak: "break-all" }}>
              {address}
            </span>
          </div>
          <button
            role="menuitem"
            onClick={() => {
              void navigator.clipboard.writeText(address);
              toast({ text: "Address copied." });
              setOpen(false);
            }}
          >
            Copy address
          </button>
          <a role="menuitem" href={explorer.account(address)} target="_blank" rel="noreferrer">
            View on Stellar Expert
          </a>
          <button
            role="menuitem"
            onClick={() => {
              void disconnect();
              setOpen(false);
            }}
          >
            Disconnect
          </button>
        </div>
      )}
    </div>
  );
}
