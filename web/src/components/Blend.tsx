import { useQuery } from "@tanstack/react-query";
import { blendDeployment, fundLabel } from "../config";
import { AUCTION_BLOCKS, RATE, type BlendActivity, type BlendView, type Liquidation } from "../hooks/useBlend";
import { duration, money, short } from "../lib/format";
import { useNow } from "../hooks/useChain";
import { explorer, readLending } from "../lib/stellar";
import { Flap, Skel, Ticker } from "./motion";

const FILL_AT = 197; // where the keeper's fills usually land (scripts/keeper.sh)
const STEP = 0.005; // Blend moves the auction 0.5% a block
const px = (p: bigint, digits = 4) => (Number(p) / 1e14).toFixed(digits);
const STATUS = ["ACTIVE", "ACTIVE", "ON ICE", "ON ICE", "FROZEN", "FROZEN", "SETUP"];

/** What a liquidator who can only sell into the pair does with the same lot:
 *  waits until the debt it must take over has shrunk to what the pair pays. */
export function pairOnly(debt: bigint, pairPays: bigint) {
  if (debt <= 0n) return null;
  const f = Number(pairPays) / Number(debt);
  if (f >= 1) return { block: Math.ceil(AUCTION_BLOCKS * (1 / f)), lost: 0n, lostPct: 0 };
  const block = Math.min(2 * AUCTION_BLOCKS, Math.ceil(AUCTION_BLOCKS + (1 - f) / STEP));
  return { block, lost: debt - pairPays, lostPct: (1 - f) * 100 };
}

function usePairQuote(shares: bigint | undefined) {
  const d = blendDeployment!;
  return useQuery({
    queryKey: ["pair-quote", d.lending?.pair, shares?.toString()],
    enabled: !!d.lending && !!shares && shares > 0n,
    refetchInterval: 30_000,
    queryFn: async () => (await readLending(d)!.pair.quote_sell({ shares_in: shares! })).result,
  });
}

// ------------------------------------------------------------------ pool

export function BlendPool({ pool }: { pool: BlendView | undefined }) {
  const d = blendDeployment!;
  const b = d.blend!;
  const fund = fundLabel(d);
  const util = pool && pool.supplied > 0n ? Number((pool.borrowed * 10_000n) / pool.supplied) / 100 : null;
  const facts: [string, React.ReactNode][] = [
    ["Lent in", pool ? `${money(pool.supplied, 0)} USDC` : <Skel w="9ch" />],
    ["Borrowed", pool ? `${money(pool.borrowed, 2)} USDC` : <Skel w="9ch" />],
    ["Use", util === null ? <Skel w="5ch" /> : `${util.toFixed(1)}%`],
    [`${fund} posted`, pool ? `${money(pool.collateral, 2)}` : <Skel w="7ch" />],
    ["Borrow limit", pool ? `${(pool.cFactor * 100).toFixed(0)}% of NAV` : <Skel w="7ch" />],
    ["Backstop", pool ? (pool.backstopMet ? "Over Blend’s threshold" : "Under threshold") : <Skel w="10ch" />],
  ];
  return (
    <div className="card blend-pool">
      <div className="card-head">
        <span className="duel-tag pm blend-tag">BLEND V2 POOL · TESTNET</span>
        <span className={`duel-guard pm ${pool && pool.status <= 1 ? "ok" : "hold"}`}>
          <i aria-hidden="true" />
          <Flap text={pool ? STATUS[pool.status] ?? "UNKNOWN" : "READING"} />
        </span>
      </div>
      <div className="blend-price">
        <span className="k pm">BLEND PRICES {fund} AT</span>
        <span className="v mi">{pool ? <Ticker value={px(pool.nav)} /> : <Skel w="6ch" />}</span>
        <span className="u pm">
          USDC, the NAV from Curb’s feed, through <a href={explorer.contract(b.blendOracle)}>blend‑oracle</a>. One trade on a
          thin market cannot move it.
        </span>
      </div>
      <div className="duel-facts pm">
        {facts.map(([k, v]) => (
          <div key={k}>
            <span className="k">{k}</span>
            <span>{v}</span>
          </div>
        ))}
      </div>
      <div className="blend-code pm">
        <span className="k">Blend’s own code, byte for byte</span>
        {(["pool", "backstop", "factory"] as const).map((k) => (
          <a key={k} href={explorer.contract(b[k])} className="hash">
            <span>{k}</span>
            <span className="mono">{b.wasm[k]?.slice(0, 8)}…</span>
          </a>
        ))}
        <span className="u">
          Same Wasm hashes as Blend’s published testnet build. CI checks them on every push.
        </span>
      </div>
    </div>
  );
}

// --------------------------------------------------------------- auction

/** Blend's liquidation auction for one loan, drawn block by block. */
export function AuctionTrack({ activity, pool }: { activity: BlendActivity | undefined; pool: BlendView | undefined }) {
  const d = blendDeployment!;
  const fund = fundLabel(d);
  const l = activity?.liquidations[0];
  const live = l && !l.fill;
  const now = l && activity ? Math.min(2 * AUCTION_BLOCKS, Math.max(0, activity.latest - l.start)) : 0;
  // The fund reserve is never lent, so its b_rate stays at one: bTokens are shares.
  const shares = l ? (l.fill ? l.fill.shares : l.lot) : undefined;
  const debt = l ? (l.fill ? l.fill.repaid : pool ? (l.debt * pool.dRate) / RATE : undefined) : undefined;
  const quote = usePairQuote(shares);
  const pair = debt !== undefined && quote.data !== undefined ? pairOnly(debt, quote.data) : null;
  const curbAt = l?.fill ? l.fill.block : FILL_AT;

  // Chart space: 400 blocks across, 0..100% up.
  const W = 1000;
  const H = 240;
  const x = (b: number) => (b / (2 * AUCTION_BLOCKS)) * W;
  const y = (f: number) => H - 18 - f * (H - 44);
  const lotPath = `M0 ${y(0)} L${x(200)} ${y(1)} L${W} ${y(1)}`;
  const bidPath = `M0 ${y(1)} L${x(200)} ${y(1)} L${W} ${y(0)}`;
  const lost = pair && pair.block > 200 ? `M${x(200)} ${y(1)} L${x(pair.block)} ${y(1)} L${x(pair.block)} ${y(1 - (pair.block - 200) * STEP)} Z` : "";

  return (
    <div className="card auction">
      <div className="card-head">
        <span className="mi card-title">{live ? "A liquidation, live" : "The last liquidation"}</span>
        <span className="pm muted" style={{ fontSize: 12 }}>
          {l ? (
            <>
              {short(l.user)} · {l.percent}% of the loan ·{" "}
              <a href={explorer.tx(l.startHash)}>auction started</a>
            </>
          ) : (
            "waiting for the next loan to slip under its limit"
          )}
        </span>
      </div>
      <p className="auction-lede">
        When a loan goes under, Blend auctions part of it. The filler repays that debt and takes the collateral. Blend offers
        more collateral each block, up to the debt plus a bonus at block 200; after that it shrinks the debt the filler takes,
        and whatever it has shrunk by is left unpaid, with the collateral behind it gone.
      </p>
      <svg className="track" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Blend auction: collateral offered rises to block 200, debt taken falls after it">
        <defs>
          <pattern id="hatch" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <line x1="0" y1="0" x2="0" y2="8" className="hatch" />
          </pattern>
        </defs>
        {[0, 100, 200, 300, 400].map((b) => (
          <g key={b}>
            <line x1={x(b)} x2={x(b)} y1={y(0)} y2={y(1) - 6} className="tick" />
            <text x={x(b)} y={H - 2} className="tick-label" textAnchor={b === 0 ? "start" : b === 400 ? "end" : "middle"}>
              {b === 0 ? "BLOCK 0" : b}
            </text>
          </g>
        ))}
        {lost && <path d={lost} className="lost" />}
        <path d={bidPath} className="bid" pathLength={1} />
        <path d={lotPath} className="lot" pathLength={1} />
        <g className="mark curb" transform={`translate(${x(curbAt)} 0)`}>
          <line y1={y(1) - 4} y2={y(0)} />
          <circle cy={y(1)} r="6" />
        </g>
        {pair && (
          <g className="mark pair" transform={`translate(${x(pair.block)} 0)`}>
            <line y1={y(1) - 4} y2={y(0)} />
            <circle cy={y(1 - Math.max(0, pair.block - 200) * STEP)} r="6" />
          </g>
        )}
        {live && (
          <g className="mark now" transform={`translate(${x(now)} 0)`}>
            <line y1={y(1) - 10} y2={y(0)} />
          </g>
        )}
      </svg>
      <div className="track-legend pm">
        <span className="lg lot">Collateral offered</span>
        <span className="lg bid">Debt the filler repays</span>
        {live && <span className="lg now">Now: block {now}</span>}
      </div>
      <div className="outcomes">
        <div className="outcome curb">
          <span className="k pm">CURB’S BUYER FILLS AT BLOCK {curbAt}</span>
          <span className="v mi">{debt === undefined ? <Skel w="6ch" /> : `${money(debt, 2)}`}</span>
          <span className="u pm">
            USDC repaid, all of it.{" "}
            {l?.fill?.sale ? (
              <>
                It sold the {money(l.fill.shares, 2)} {fund} it took to Curb for{" "}
                <a href={explorer.tx(l.fill.sale.hash)}>{money(l.fill.sale.out, 2)} USDC</a> in the next ledgers.
              </>
            ) : l?.fill ? (
              <>It took {money(l.fill.shares, 2)} {fund}.</>
            ) : (
              <>Curb pays NAV for the lot at once, so the lot is worth the debt before block 200.</>
            )}
            {l?.fill && (
              <>
                {" "}
                <a href={explorer.tx(l.fill.hash)}>Fill</a>.
              </>
            )}
          </span>
        </div>
        <div className="outcome pair">
          <span className="k pm">A PAIR‑ONLY BUYER FILLS AT BLOCK {pair ? pair.block : "…"}</span>
          <span className="v mi">{pair ? `${money(pair.lost, 2)}` : <Skel w="6ch" />}</span>
          <span className="u pm">
            USDC left unpaid{pair ? ` (${pair.lostPct.toFixed(0)}% of the debt)` : ""}. The pair would pay{" "}
            {quote.data !== undefined ? `${money(quote.data, 2)} USDC` : "…"} for the same {shares ? money(shares, 2) : "…"}{" "}
            {fund}, so no one fills until the debt has shrunk that far. Worked out from the pair’s live quote.
          </span>
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ feed

export function BlendFeed({ activity }: { activity: BlendActivity | undefined }) {
  const d = blendDeployment!;
  const now = useNow();
  const rows = activity?.liquidations.slice(0, 10) ?? [];
  return (
    <div className="card blend-feed">
      <div className="card-head">
        <span className="mi card-title">Every liquidation</span>
        <span className="pm muted" style={{ fontSize: 12 }}>
          Blend pool · contract events
        </span>
      </div>
      <div className="feed pm">
        {!activity && <span className="note">Reading events…</span>}
        {activity && rows.length === 0 && (
          <span className="note">None yet. The hourly proof opens a loan at its limit; it goes under within minutes.</span>
        )}
        {rows.map((l: Liquidation, k) => {
          const f = l.fill;
          const text = f
            ? `${short(l.user)} · ${l.percent}% of the loan · filled at block ${f.block} · ${money(f.repaid, 2)} USDC repaid` +
              (f.sale ? ` · ${money(f.shares, 2)} ${fundLabel(d)} sold to Curb for ${money(f.sale.out, 2)}` : "")
            : `${short(l.user)} · ${l.percent}% of the loan · auction running, block ${activity ? Math.max(0, activity.latest - l.start) : "…"} of 200`;
          return (
            <div key={l.startHash} className={`feed-row tone-${f ? "accent" : "muted"}`} style={{ ["--k" as string]: k }}>
              <span>{text}</span>
              <a href={explorer.tx(f ? f.hash : l.startHash)} target="_blank" rel="noreferrer">
                {duration(now - (f ? f.at : l.startedAt))} ago ↗
              </a>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------- how

export function BlendHow() {
  const d = blendDeployment!;
  const fund = fundLabel(d);
  return (
    <div className="card plug-card">
      <div className="card-head">
        <span className="mi card-title">What it took</span>
        <span className="pm muted" style={{ fontSize: 12 }}>
          no change to Blend
        </span>
      </div>
      <ol className="how">
        <li>
          <span className="n mi">01</span>
          <span className="t mi">An oracle</span>
          <span className="body">
            A Blend pool reads every price from one SEP‑40 oracle. <code>blend-oracle</code> serves {fund} at the NAV feed’s last
            print and USDC at one. No admin, no stored prices.
          </span>
        </li>
        <li>
          <span className="n mi">02</span>
          <span className="t mi">A pool, through Blend’s factory</span>
          <span className="body">
            {fund} as collateral at 90% of NAV, USDC to borrow. The pool, its backstop and factory are Blend’s published Wasm,
            deployed by <code>scripts/blend-deploy.sh</code>.
          </span>
        </li>
        <li>
          <span className="n mi">03</span>
          <span className="t mi">A liquidator with a buyer</span>
          <span className="body">
            The keeper starts Blend’s auction when a loan goes under, fills it just before block 200 and sells the shares to Curb’s{" "}
            <code>exit</code>. Any Blend liquidator can do the same.
          </span>
        </li>
      </ol>
    </div>
  );
}
