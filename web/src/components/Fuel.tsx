import { useState } from "react";
import { useActions, USDC_SWAP_XLM } from "../hooks/useActions";
import { useAccount, useLpBalance, type PoolView } from "../hooks/useChain";
import { bpsText, money, parseUnits, pct } from "../lib/format";
import { assetsForShares, feePpm, sharesForDeposit } from "../lib/pricing";
import { useWallet } from "../lib/wallet";
import { Swap, Ticker, useIndicator } from "./motion";

const fx = (u: number) => 40 + u * 370;

/** Fee curve plot: y spans base to base + slope. */
function FeeCurve({ pool, afterBps }: { pool: PoolView; afterBps: number | null }) {
  const { base_bps, slope_bps } = pool.fee;
  const fy = (u: number) => 140 - ((Number(feePpm(pool.fee, BigInt(Math.round(u * 10_000)))) / 100 - base_bps) / Math.max(1, slope_bps)) * 120;
  let d = "";
  for (let i = 0; i <= 40; i++) d += `${i ? " L" : "M"}${fx(i / 40).toFixed(1)} ${fy(i / 40).toFixed(1)}`;
  const u0 = pool.state.utilization_bps / 10_000;
  const u1 = afterBps === null ? null : afterBps / 10_000;
  return (
    <svg className="feecurve" viewBox="0 0 420 170" width="100%" role="img"
      aria-label={`Fee curve: the exit fee rises from ${base_bps} to ${base_bps + slope_bps} basis points as the pool fills. The pool is ${pct(pool.state.utilization_bps)} used now.`}>
      <g className="grid">
        <line x1="40" y1="20" x2="410" y2="20" />
        <line x1="40" y1="80" x2="410" y2="80" />
        <line x1="40" y1="140" x2="410" y2="140" />
      </g>
      <g className="lbl pm">
        <text x="0" y="24">{base_bps + slope_bps}bp</text>
        <text x="0" y="84">{base_bps + slope_bps / 2}bp</text>
        <text x="0" y="144">{base_bps}bp</text>
        <text x="40" y="164">0%</text>
        <text x="384" y="164">100%</text>
        <text x="180" y="164">POOL FILLED</text>
      </g>
      <path className="curve" d={d} pathLength={1} />
      <line className="guide" x1={fx(u0)} y1="20" x2={fx(u0)} y2="140" />
      <circle className="now" cx={fx(u0)} cy={fy(u0)} r="6" />
      {u1 !== null && <circle className="after" cx={fx(u1)} cy={fy(u1)} r="5" />}
    </svg>
  );
}

export function Fuel({ pool, afterBps }: { pool: PoolView | undefined; afterBps: number | null }) {
  const { address, connect } = useWallet();
  const account = useAccount(address);
  const lp = useLpBalance(address);
  const acts = useActions();
  const [tab, setTab] = useState<"lend" | "withdraw">("lend");
  const [amount, setAmount] = useState("1,000");
  const [share, setShare] = useState(100);
  const tabs = useIndicator<HTMLDivElement>(tab);
  const chips = useIndicator<HTMLDivElement>(share);

  const s = pool?.state;
  const usedBps = s?.utilization_bps ?? 0;
  const usdc = account.data?.usdc?.balance ?? 0n;
  const mine = lp.data ?? 0n;
  const value = s ? assetsForShares(mine, s.supply, s.total_assets) : 0n;
  const assets = parseUnits(amount);
  const preview = s && assets ? sharesForDeposit(assets, s.supply, s.total_assets) : 0n;
  const burn = (mine * BigInt(share)) / 100n;
  const outValue = s ? assetsForShares(burn, s.supply, s.total_assets) : 0n;
  const price = s && s.supply > 0n ? Number(s.total_assets) / Number(s.supply) : 1;

  let lend: { text: string; run?: () => void; busy?: boolean };
  if (!address) lend = { text: "Connect wallet to lend", run: () => void connect() };
  else if (!account.data?.exists) lend = { text: "Activate your testnet account", run: () => void acts.fundAccount(), busy: acts.busy === "fund" };
  else if (!account.data.usdc) lend = { text: "Add USDC to your wallet", run: () => void acts.addTrustlines([acts.assets.USDC]), busy: acts.busy === "trust" };
  else if (usdc === 0n) lend = { text: `Swap ${USDC_SWAP_XLM} test XLM for USDC`, run: () => void acts.buyUsdc(), busy: acts.busy === "usdc" };
  else if (!assets) lend = { text: "Enter an amount" };
  else if (assets > usdc) lend = { text: `You hold ${money(usdc)} USDC` };
  else lend = { text: "Lend USDC", run: () => void acts.deposit(assets, preview - preview / 1_000n), busy: acts.busy === "deposit" };

  let take: { text: string; run?: () => void; busy?: boolean };
  if (!address) take = { text: "Connect wallet", run: () => void connect() };
  else if (mine === 0n) take = { text: "No pool shares yet" };
  else if (burn === 0n) take = { text: "Choose an amount" };
  else if (s && outValue > s.free_usdc) take = { text: `Only ${money(s.free_usdc)} USDC is free right now` };
  else take = { text: `Withdraw ${money(outValue)} USDC`, run: () => void acts.withdraw(burn, outValue - outValue / 1_000n), busy: acts.busy === "withdraw" };

  const btn = tab === "lend" ? lend : take;

  return (
    <div id="fuel" style={{ display: "flex", flexDirection: "column", gap: 18, scrollMarginTop: 24 }}>
      <div className="sec-title">
        <span className="label pm">FOR LENDERS</span>
        <h2 className="h2 mi">Fuel the pool</h2>
        <p className="body">
          Your USDC fronts the exits. The fee climbs as the pool fills, so the last dollar of fuel is the best paid. Pool
          shares are a SEP‑41 token.
        </p>
      </div>
      <div className="card" style={{ padding: 24 }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <div className="pm muted" style={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}>
            <span>
              IN ORBIT <Ticker value={pct(usedBps)} />
            </span>
            <span>
              FREE FUEL <Ticker value={pct(10_000 - usedBps)} />
            </span>
          </div>
          <div className="meter" role="meter" aria-valuenow={usedBps / 100} aria-valuemin={0} aria-valuemax={100} aria-label="Pool utilization">
            <span style={{ transform: `scaleX(${usedBps / 10_000})` }} />
          </div>
        </div>
        {pool && <FeeCurve pool={pool} afterBps={afterBps} />}
        <div className="facts pm">
          <div>
            <span className="k">FEE NOW</span>
            <Ticker value={s ? bpsText(s.fee_ppm_now) : "…"} />
          </div>
          <div>
            <span className="k">AFTER YOUR EXIT</span>
            <Ticker style={{ color: "var(--accent-ink)" }} value={pool && afterBps !== null ? bpsText(Number(feePpm(pool.fee, BigInt(afterBps)))) : "…"} />
          </div>
          <div>
            <span className="k">POOL SHARE</span>
            <span>
              <Ticker value={price.toFixed(6)} /> USDC
            </span>
          </div>
        </div>

        <div className="tabs seg" role="tablist" ref={tabs}>
          <button role="tab" aria-selected={tab === "lend"} className={`pill${tab === "lend" ? " on" : ""}`} onClick={() => setTab("lend")}>
            Lend
          </button>
          <button role="tab" aria-selected={tab === "withdraw"} className={`pill${tab === "withdraw" ? " on" : ""}`} onClick={() => setTab("withdraw")}>
            Withdraw
          </button>
        </div>

        {tab === "lend" ? (
          <label className="field-label">
            <span>
              You lend
              {usdc > 0n && (
                <button className="max pm" type="button" onClick={() => setAmount(String(Number(usdc) / 1e7))}>
                  MAX {money(usdc)}
                </button>
              )}
            </span>
            <span className="field">
              <input className="pm" value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" aria-label="USDC to lend" />
              <span className="token pm">USDC</span>
            </span>
          </label>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div className="facts pm">
              <div>
                <span className="k">YOUR SHARES</span>
                <span>{money(mine)} CURB</span>
              </div>
              <div>
                <span className="k">WORTH</span>
                <span>{money(value)} USDC</span>
              </div>
              <div>
                <span className="k">FREE NOW</span>
                <span>{s ? money(s.free_usdc) : "…"}</span>
              </div>
            </div>
            <div className="chips seg" ref={chips}>
              {[25, 50, 100].map((p) => (
                <button key={p} className={`chip pm${share === p ? " on" : ""}`} onClick={() => setShare(p)}>
                  {p}%
                </button>
              ))}
            </div>
          </div>
        )}

        <button className={`go-btn${btn.busy ? " busy" : ""}`} disabled={!btn.run || btn.busy} onClick={btn.run}>
          <Swap text={btn.busy ? "Waiting for the ledger…" : btn.text} busy={btn.busy} />
        </button>
        <p className="note">
          {tab === "lend"
            ? assets && s
              ? `Mints about ${money(preview)} pool shares at ${price.toFixed(6)} USDC each.`
              : "Deposits mint pool shares at the current share price."
            : "Only free USDC can leave. Cash tied up in fund shares comes back as the desk settles."}
        </p>
      </div>
    </div>
  );
}
