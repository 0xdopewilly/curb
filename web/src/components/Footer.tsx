import { blendDeployment, deployment, links } from "../config";
import { short } from "../lib/format";
import { explorer } from "../lib/stellar";
import { PageLink, useInView } from "./motion";

export function Footer() {
  const mark = useInView<HTMLDivElement>("0px 0px -10% 0px");
  return (
    <footer className="site-foot">
      <section aria-label="Footer" className="foot">
        <div className="foot-meta pm">
          <span>
            <b>NETWORK</b> Stellar testnet · protocol 30 · Soroban
          </span>
          <span>
            <b>CONTRACTS</b> Pool <a href={explorer.contract(deployment.pool)} target="_blank" rel="noreferrer">{short(deployment.pool, 6)}</a>
            {" · "}NAV feed <a href={explorer.contract(deployment.feed)} target="_blank" rel="noreferrer">{short(deployment.feed, 6)}</a>
            {" · "}Desk <a href={explorer.contract(deployment.desk)} target="_blank" rel="noreferrer">{short(deployment.desk, 6)}</a>
            {blendDeployment?.blend && (
              <>
                {" · "}Blend pool{" "}
                <a href={explorer.contract(blendDeployment.blend.pool)} target="_blank" rel="noreferrer">
                  {short(blendDeployment.blend.pool, 6)}
                </a>
              </>
            )}
          </span>
          <span>
            <b>MOCKS</b> The demo fund and its issuer desk; the lending demo's pair and markets; the Blend pool's backstop token. Blend's contracts are Blend's own code. USDC is Circle's real testnet USDC.
          </span>
        </div>
        <div className="foot-links">
          <PageLink to="/exit">Exit</PageLink>
          <PageLink to="/lend">Lend</PageLink>
          <PageLink to="/queue">Queue</PageLink>
          <PageLink to="/collateral">Collateral</PageLink>
          <PageLink to="/blend">Blend</PageLink>
          <PageLink to="/docs">Docs</PageLink>
          <a href={links.film} target="_blank" rel="noreferrer">Demo film ↗</a>
          <a href={links.proof} target="_blank" rel="noreferrer">Hourly proof ↗</a>
          <a href={links.repo} target="_blank" rel="noreferrer">GitHub ↗</a>
          <a href={links.runIt} target="_blank" rel="noreferrer">Run it yourself ↗</a>
        </div>
      </section>
      {/* The wordmark rises out of a planet's horizon; Curb's orbit passes behind it and in front. */}
      <div className="wordmark" aria-hidden="true" ref={mark}>
        <div className="wm-horizon" />
        <div className="wm-ring back" />
        <div className="wm-text">curb</div>
        <div className="wm-text wm-lit">curb</div>
        <div className="wm-ring front" />
      </div>
    </footer>
  );
}
