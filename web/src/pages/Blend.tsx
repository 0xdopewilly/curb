import { AuctionTrack, BlendFeed, BlendHow, BlendPool } from "../components/Blend";
import { Flap } from "../components/motion";
import { PageHead } from "../components/PageHead";
import { Reveal } from "../components/Reveal";
import { blendDeployment, fundLabel } from "../config";
import { useBlend, useBlendActivity } from "../hooks/useBlend";
import { money } from "../lib/format";

export function BlendPage() {
  const pool = useBlend();
  const activity = useBlendActivity();
  const d = blendDeployment;
  if (!d) {
    return (
      <main className="page">
        <PageHead index="05" kicker="NOT DEPLOYED" title="On Blend" lede="This build has no Blend pool." />
      </main>
    );
  }
  const a = activity.data;
  const filled = a?.liquidations.filter((l) => l.fill) ?? [];
  const repaid = filled.reduce((s, l) => s + (l.fill?.repaid ?? 0n), 0n);
  const live = a?.liquidations[0] && !a.liquidations[0].fill;
  const kicker = !a
    ? "READING THE POOL…"
    : live
      ? "AUCTION RUNNING NOW"
      : filled.length
        ? `${filled.length} LIQUIDATION${filled.length === 1 ? "" : "S"} · ${money(repaid, 2)} USDC REPAID · NONE WRITTEN OFF`
        : "WAITING FOR THE FIRST LIQUIDATION";

  return (
    <main className="page">
      <PageHead
        index="05"
        kicker={<Flap text={kicker} />}
        title="On Blend"
        lede={`Blend is the lending protocol under most lending on Stellar. The pool that lent $10.97M against a pumped price in February was a Blend pool. This is Blend’s own pool contract, unchanged, lending USDC against ${fundLabel(d)} on testnet. It prices the fund from Curb’s NAV feed, and when a loan goes under, its liquidator sells the collateral to Curb.`}
      />

      <Reveal>
        <AuctionTrack activity={a} pool={pool.data} />
      </Reveal>
      {(pool.isError || activity.isError) && <p className="note err">Could not read the Blend pool. Retrying…</p>}

      <section className="console-grid">
        <Reveal>
          <BlendPool pool={pool.data} />
        </Reveal>
        <Reveal i={1}>
          <BlendHow />
        </Reveal>
      </section>

      <Reveal>
        <BlendFeed activity={a} />
      </Reveal>
    </main>
  );
}
