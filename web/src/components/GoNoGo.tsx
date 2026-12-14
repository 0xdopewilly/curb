import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useDeployment } from "../config";
import { Verdict } from "../contracts/pool";
import type { PoolView } from "../hooks/useChain";
import { duration, navText, pct, short } from "../lib/format";
import { fundAsset, horizon, usdcAsset } from "../lib/stellar";
import { Flap, useIndicator } from "./motion";

type Drill = "live" | "spike" | "stale" | "jump";

const DRILLS: [Drill, string][] = [
  ["live", "Live"],
  ["spike", "Thin‑market spike"],
  ["stale", "Stale NAV"],
  ["jump", "NAV jumps 3%"],
];

/** The fund token's DEX book: shown, and ignored. */
function useDexBook() {
  const d = useDeployment();
  return useQuery({
    queryKey: ["book", d.fund.code],
    refetchInterval: 30_000,
    queryFn: async () => {
      const book = await horizon.orderbook(fundAsset(d), usdcAsset(d)).call();
      return { bid: book.bids[0]?.price, ask: book.asks[0]?.price };
    },
  });
}

export function GoNoGo({ pool, now }: { pool: PoolView | undefined; now: number }) {
  const [drill, setDrill] = useState<Drill>("live");
  const book = useDexBook();
  const deployment = useDeployment();
  const p = pool?.preflight;
  const s = pool?.state;

  const maxAge = p ? Number(p.guard.max_nav_age_secs) : 93_600;
  const maxMove = p ? p.guard.max_nav_move_bps : 50;
  const liveAge = p ? now - Number(p.nav_timestamp) : 0;
  const age = drill === "stale" ? maxAge + 6_000 : liveAge;
  const nav = p ? Number(p.nav) / 1e14 : 0;
  const prev = p && p.previous_nav > 0n ? Number(p.previous_nav) / 1e14 : 0;
  const liveMove = prev ? ((nav - prev) / prev) * 10_000 : 0;
  const move = drill === "jump" ? 300 : liveMove;
  const ageOk = age <= maxAge;
  const moveOk = Math.abs(move) <= maxMove || (drill === "live" && !!p?.acknowledged);
  const free = s && s.total_assets > 0n ? Number((s.free_usdc * 10_000n) / s.total_assets) : 0;

  const dex =
    drill === "spike"
      ? `${(nav * 1.38).toFixed(4)} (+38%) on a thin book`
      : book.data?.bid || book.data?.ask
        ? `bid ${book.data.bid ?? "none"} · ask ${book.data.ask ?? "none"}`
        : `no resting orders for ${deployment.fund.code}/USDC`;

  const go = drill === "live" ? p?.verdict === Verdict.Go : ageOk && moveOk;
  const G = { status: "GO", color: "var(--accent-ink)" };
  const N = { status: "NO‑GO", color: "var(--red)" };
  const rows = [
    {
      label: "NAV SOURCE",
      detail: p ? `feed ${short(deployment.feed, 5)} · SEP‑40 · last ${navText(p.nav)}` : "reading the feed…",
      ...(p && p.nav > 0n ? G : N),
    },
    { label: "NAV AGE", detail: `${duration(age)} · limit ${Math.round(maxAge / 3_600)}h`, ...(ageOk ? G : N) },
    {
      label: "NAV MOVE",
      detail: `${move >= 0 ? "+" : ""}${(move / 100).toFixed(2)}% since last · limit ±${(maxMove / 100).toFixed(2)}%${
        drill === "live" && p?.acknowledged ? " · acknowledged" : ""
      }`,
      ...(moveOk ? G : N),
    },
    {
      label: "POOL FUEL",
      detail: s ? `${pct(free)} free · exits size against it` : "…",
      ...(s && s.free_usdc > 0n ? G : N),
    },
    { label: "DEX PRICE", detail: dex, status: "IGNORED", color: "var(--muted)" },
  ];

  const drills = useIndicator<HTMLDivElement>(drill);
  const verdictText =
    drill === "live" && p?.verdict === Verdict.Paused
      ? "Hold · the pool is paused"
      : go
        ? "All stations go · exits open"
        : "Hold · exits paused until the NAV checks out";

  return (
    <div className="card guard-card">
      <div className="card-head">
        <span className="mi card-title">NAV guard · go / no‑go</span>
        <span className="pm muted" style={{ fontSize: 12 }}>
          inside every exit
        </span>
      </div>
      <p className="note">
        Every exit runs this poll first, inside the contract. In February one thin trade moved a Stellar lending oracle
        and about $10M walked out. Curb never reads the DEX price. Drill it:
      </p>
      <div className="chips seg" role="group" aria-label="Guard drills" ref={drills}>
        {DRILLS.map(([id, label]) => (
          <button key={id} className={`chip pm${drill === id ? " on" : ""}`} onClick={() => setDrill(id)}>
            {label}
          </button>
        ))}
      </div>
      <div className="polls pm">
        {rows.map((r) => (
          <div className="poll" key={r.label}>
            <span className="d">
              <span>{r.label}</span>
              <span>{r.detail}</span>
            </span>
            <span className="status" style={{ color: r.color }}>
              <i />
              <Flap text={r.status} />
            </span>
          </div>
        ))}
        <div className={`verdict mi ${go ? "go" : "hold"}`} key={go ? "go" : "hold"}>
          <Flap text={verdictText} />
        </div>
      </div>
      <span className="pm" style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        {drill === "live" ? (
          <span className="note">Live: read from the pool’s pre‑flight on every ledger.</span>
        ) : (
          <>
            <span className="drill-tag">DRILL</span>
            <span className="note">Simulated in your browser with the contract’s own limits. The contract’s tests prove the same refusals.</span>
          </>
        )}
      </span>
    </div>
  );
}
