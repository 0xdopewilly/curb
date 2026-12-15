import { ClockSwitch } from "../components/ClockSwitch";
import { Duel, Lab, MarketFeed, PlugIn, ReplayCard } from "../components/Lending";
import { Flap } from "../components/motion";
import { PageHead } from "../components/PageHead";
import { Reveal } from "../components/Reveal";
import { useNow, usePool } from "../hooks/useChain";
import { useLending } from "../hooks/useLending";

export function CollateralPage() {
  const pool = usePool();
  const lending = useLending();
  const now = useNow();
  const p = pool.data;
  const l = lending.data;
  const off = l && p && p.preflight.nav > 0n ? (Number(l.pair.spot) / Number(p.preflight.nav) - 1) * 100 : null;
  const drift = off === null ? "" : Math.abs(off) < 0.005 ? "PAIR AT NAV" : `PAIR ${off > 0 ? "+" : "−"}${Math.abs(off).toFixed(2)}% VS NAV`;
  const kicker = !l || off === null ? "READING BOTH MARKETS…" : `${drift} · ${l.dex.bad_debt + l.curb.bad_debt > 0n ? "BAD DEBT ON THE BOOKS" : "NO BAD DEBT ON THE BOOKS"}`;

  return (
    <main className="page">
      <PageHead
        index="04"
        kicker={<Flap text={kicker} />}
        title="Collateral at NAV"
        lede="Tokenized funds are becoming collateral. A lending market has to price them and, when a loan goes bad, sell them. Here are two markets on testnet with the same code and the same terms. One prices from a thin trading pair, the way a Stellar lending pool priced USTRY in February. The other prices from Curb."
      >
        <ClockSwitch note />
      </PageHead>

      <Reveal>
        <Duel lending={l} pool={p} />
      </Reveal>
      {lending.isError && <p className="note err">Could not read the markets. Retrying…</p>}

      <section className="console-grid collateral-grid">
        <Reveal>
          <ReplayCard lending={l} pool={p} />
        </Reveal>
        <Reveal i={1}>
          <Lab lending={l} pool={p} />
        </Reveal>
      </section>

      <section className="console-grid">
        <Reveal>
          <PlugIn />
        </Reveal>
        <Reveal i={1}>
          <MarketFeed now={now} />
        </Reveal>
      </section>
    </main>
  );
}
