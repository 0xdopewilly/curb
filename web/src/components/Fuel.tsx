import { useEffect, useState } from "react";
import { useActions, USDC_SWAP_XLM } from "../hooks/useActions";
import { useAccount, useLpBalance, type PoolView } from "../hooks/useChain";
import { bpsText, compact, money, parseUnits, pct } from "../lib/format";
import { assetsForShares, feePpm, sharesForDeposit, utilizationBps } from "../lib/pricing";
import { useWallet } from "../lib/wallet";
import { Skel, Swap, Ticker, useIndicator } from "./motion";

const fx = (u: number) => 40 + u * 370;

/**
 * A segmented bar lit up to `value` (0 to 1). `next` previews a change:
 * segments it would add glow faintly, segments it would spend dim.
 */
export function SegGauge({ value, next, segments = 48, label }: { value: number; next?: number | null; segments?: number; label: string }) {
  const lit = Math.round(value * segments);
  const mark = next == null ? lit : Math.round(next * segments);
  const cls = (i: number) => (i < Math.min(lit, mark) ? "lit" : i < lit ? "lit spend" : i < mark ? "gain" : undefined);
  return (
    <div className="seg-gauge" role="meter" aria-label={label} aria-valuenow={Math.round(value * 100)} aria-valuemin={0} aria-valuemax={100}>
      {Array.from({ length: segments }, (_, i) => (
        <i key={i} className={cls(i)} style={{ ["--k" as string]: i }} />
      ))}
    </div>
  );
}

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
      <defs>
        <linearGradient id="curve-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--accent)" stopOpacity="0.2" />
          <stop offset="1" stopColor="var(--accent)" stopOpacity="0" />
        </linearGradient>
      </defs>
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
      <path className="curve-area" d={`${d} L410 140 L40 140 Z`} fill="url(#curve-fill)" />
      <path className="curve" d={d} pathLength={1} />
      <line className="guide" x1={fx(u0)} y1="20" x2={fx(u0)} y2="140" />
      <circle className="now" cx={fx(u0)} cy={fy(u0)} r="6" />
      {u1 !== null && <circle className="after" cx={fx(u1)} cy={fy(u1)} r="5" />}
    </svg>
  );
}

/** The pool as an instrument: how much fuel, how much in orbit, what an exit costs. */
export function FuelTank({ pool, afterBps, afterLabel }: { pool: PoolView | undefined; afterBps: number | null; afterLabel: string }) {
  const s = pool?.state;
  const used = s?.utilization_bps ?? 0;
  const price = s && s.supply > 0n ? Number(s.total_assets) / Number(s.supply) : 1;
  return (
    <div className="card tank">
      <div className="card-head">
        <span className="mi card-title">Fuel tank</span>
        <span className="pm muted" style={{ fontSize: 12 }}>
          pool contract · live
        </span>
      </div>
      <div className="readouts">
        <div className="readout">
          <span className="k pm">TOTAL FUEL</span>
          <span className="v mi">{s ? <Ticker value={compact(s.total_assets)} /> : <Skel w="5ch" />}</span>
          <span className="u pm">USDC</span>
        </div>
        <div className="readout">
          <span className="k pm">FREE NOW</span>
          <span className="v mi accent">{s ? <Ticker value={compact(s.free_usdc)} /> : <Skel w="5ch" />}</span>
          <span className="u pm">USDC · pays exits</span>
        </div>
        <div className="readout">
          <span className="k pm">IN ORBIT</span>
          <span className="v mi lilac">{s ? <Ticker value={compact(s.held_value + s.in_flight)} /> : <Skel w="5ch" />}</span>
          <span className="u pm">USDC of fund shares</span>
        </div>
      </div>
      <div className="gauge-row">
        <div className="pm muted gauge-labels">
          <span>
            IN ORBIT <Ticker value={pct(used)} />
          </span>
          <span>
            FREE FUEL <Ticker value={pct(10_000 - used)} />
          </span>
        </div>
        <SegGauge value={1 - used / 10_000} next={afterBps === null ? null : 1 - afterBps / 10_000} label="Free fuel" />
      </div>
      {pool && <FeeCurve pool={pool} afterBps={afterBps} />}
      <div className="facts pm">
        <div>
          <span className="k">FEE NOW</span>
          <Ticker value={s ? bpsText(s.fee_ppm_now) : "…"} />
        </div>
        <div>
          <span className="k">{afterLabel}</span>
          <Ticker style={{ color: "var(--accent-ink)" }} value={pool && afterBps !== null ? bpsText(Number(feePpm(pool.fee, BigInt(afterBps)))) : "…"} />
        </div>
        <div>
          <span className="k">POOL SHARE</span>
          <span>
            <Ticker value={price.toFixed(6)} /> USDC
          </span>
        </div>
      </div>
    </div>
  );
}

/** Lend and withdraw. Reports where the move would leave the pool's utilization, for the tank. */
export function FuelForm({ pool, onAfter }: { pool: PoolView | undefined; onAfter: (bps: number | null) => void }) {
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
  const usdc = account.data?.usdc?.balance ?? 0n;
  const mine = lp.data ?? 0n;
  const value = s ? assetsForShares(mine, s.supply, s.total_assets) : 0n;
  const assets = parseUnits(amount);
  const preview = s && assets ? sharesForDeposit(assets, s.supply, s.total_assets) : 0n;
  const burn = (mine * BigInt(share)) / 100n;
  const outValue = s ? assetsForShares(burn, s.supply, s.total_assets) : 0n;
  const price = s && s.supply > 0n ? Number(s.total_assets) / Number(s.supply) : 1;
  const ownBps = s && s.supply > 0n ? Number((mine * 10_000n) / s.supply) : 0;

  const illiquid = s ? s.held_value + s.in_flight : 0n;
  const after =
    !s ? null
    : tab === "lend" ? (assets ? Number(utilizationBps(illiquid, 0n, s.total_assets + assets)) : null)
    : outValue > 0n && outValue < s.total_assets ? Number(utilizationBps(illiquid, 0n, s.total_assets - outValue))
    : null;
  useEffect(() => onAfter(after), [after, onAfter]);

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
    <div id="fuel" className="card">
      <div className="card-head">
        <span className="mi card-title">Fuel console</span>
        <span className="pm muted" style={{ fontSize: 12 }}>
          pool shares are a SEP‑41 token
        </span>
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
        <div className="chips seg" ref={chips}>
          {[25, 50, 100].map((p) => (
            <button key={p} className={`chip pm${share === p ? " on" : ""}`} onClick={() => setShare(p)}>
              {p}%
            </button>
          ))}
        </div>
      )}

      <div className="position">
        <span className="k pm">YOUR POSITION</span>
        <div className="facts pm">
          <div>
            <span className="k">POOL SHARES</span>
            <Ticker value={money(mine)} />
          </div>
          <div>
            <span className="k">WORTH</span>
            <span>
              <Ticker value={money(value)} /> USDC
            </span>
          </div>
          <div>
            <span className="k">OF THE POOL</span>
            <Ticker value={pct(ownBps)} />
          </div>
        </div>
      </div>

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
  );
}
