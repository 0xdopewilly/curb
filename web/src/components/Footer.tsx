import { deployment, links } from "../config";
import { short } from "../lib/format";
import { explorer } from "../lib/stellar";
import { PageLink, useInView } from "./motion";

export function Footer() {
  const mark = useInView<HTMLDivElement>("0px");
  return (
    <>
      <section aria-label="Footer" className="foot">
        <div className="foot-meta pm">
          <span>Stellar testnet · protocol 30 · Soroban</span>
          <span>
            Pool <a href={explorer.contract(deployment.pool)} target="_blank" rel="noreferrer">{short(deployment.pool, 6)}</a>
            {" · "}NAV feed <a href={explorer.contract(deployment.feed)} target="_blank" rel="noreferrer">{short(deployment.feed, 6)}</a>
            {" · "}Desk <a href={explorer.contract(deployment.desk)} target="_blank" rel="noreferrer">{short(deployment.desk, 6)}</a>
          </span>
          <span>The demo fund and its issuer desk are mocks. USDC is Circle's real testnet USDC.</span>
        </div>
        <div className="foot-links">
          <PageLink to="/docs">Docs</PageLink>
          <a href={links.repo} target="_blank" rel="noreferrer">GitHub</a>
          <a href={links.runIt} target="_blank" rel="noreferrer">Run it yourself</a>
        </div>
      </section>
      <div className="wordmark" aria-hidden="true" ref={mark}>
        <div>curb</div>
      </div>
    </>
  );
}
