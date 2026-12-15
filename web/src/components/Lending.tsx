import type { Asset } from "@stellar/stellar-sdk";
import type { AssembledTransaction } from "@stellar/stellar-sdk/contract";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { fundLabel, useDeployment } from "../config";
import type { Liquidation, Loan } from "../contracts/market";
import { Verdict } from "../contracts/pool";
import { prepare, useActions } from "../hooks/useActions";
import { useAccount, type PoolView } from "../hooks/useChain";
import { useLendingProof, useLoans, useMarketActivity, type LendingView, type MarketRow } from "../hooks/useLending";
import { explain } from "../lib/errors";
import { compact, duration, money, short } from "../lib/format";
import { replay, usdcToBuy } from "../lib/replay";
import { explorer, lendingClients, readLending, send } from "../lib/stellar";
import { useWallet } from "../lib/wallet";
import { Flap, Skel, Swap, Ticker } from "./motion";

const FACTOR = 9_000n;
const SHARES = 1_000_000_000n; // 100 shares
const px = (p: bigint | undefined, digits = 4) => (p === undefined ? "…" : (Number(p) / 1e14).toFixed(digits));
const pctOf = (a: bigint, b: bigint) => (b > 0n ? Number((a * 10_000n) / b) / 100 : 0);

// ------------------------------------------------------------------ duel

function Side({
  tone,
  tag,
  price,
  source,
  depth,
  depthNote,
  depthFrac,
  reserve,
  bad,
  guard,
}: {
  tone: "pair" | "curb";
  tag: string;
  price: bigint | undefined;
  source: string;
  depth: bigint | undefined;
  depthNote: string;
  depthFrac: number;
  reserve: bigint | undefined;
  bad: bigint | undefined;
  guard: { text: string; ok: boolean } | null;
}) {
  return (
    <div className={`card duel-side ${tone}`}>
      <div className="card-head">
        <span className="duel-tag pm">{tag}</span>
        {guard ? (
          <span className={`duel-guard pm ${guard.ok ? "ok" : "hold"}`}>
            <i aria-hidden="true" />
            <Flap text={guard.text} />
          </span>
        ) : (
          <span className="duel-guard pm none">NO GUARD</span>
        )}
      </div>
      <div className="duel-price">
        <span className="k pm">LENDS ON</span>
        <span className="v mi">{price === undefined ? <Skel w="6ch" /> : <Ticker value={px(price)} />}</span>
        <span className="u pm">{source}</span>
      </div>
      <div className="duel-depth">
        <span className="k pm">
          <span>SELLS COLLATERAL INTO</span>
          <span>{depth === undefined ? "…" : `${money(depth, 2)} USDC`}</span>
        </span>
        <span className="depth-bar" aria-hidden="true">
          <i style={{ ["--f" as string]: depthFrac.toFixed(4) }} />
        </span>
        <span className="u pm">{depthNote}</span>
      </div>
      <div className="duel-facts pm">
        <div>
          <span className="k">To lend</span>
          <span>{reserve === undefined ? "…" : `${money(reserve, 0)} USDC`}</span>
        </div>
        <div>
          <span className="k">Bad debt on its books</span>
          <span className={bad && bad > 0n ? "bad" : ""}>{bad === undefined ? "…" : `${money(bad)} USDC`}</span>
        </div>
      </div>
    </div>
  );
}

/** The two markets side by side: same code, same terms, one price source each. */
export function Duel({ lending, pool }: { lending: LendingView | undefined; pool: PoolView | undefined }) {
  const d = useDeployment();
  const pairUsdc = lending?.pair.reserves.usdc;
  const curbFree = pool?.state.free_usdc;
  // Log scale, so ten dollars and a hundred thousand both show.
  const frac = (x: bigint | undefined) => (x && x > 0n ? Math.min(1, Math.max(0.02, Math.log10(Number(x) / 1e7 + 1) / 6)) : 0);
  const verdict = pool?.preflight.verdict;
  const guardText =
    verdict === undefined ? "READING" : verdict === Verdict.Go ? "NAV GUARD GO" : verdict === Verdict.Stale ? "HOLD · NAV STALE" : verdict === Verdict.Moved ? "HOLD · NAV MOVED" : "HOLD";
  const ratio = pairUsdc && curbFree && pairUsdc > 0n ? Number(curbFree / pairUsdc) : null;
  return (
    <div className="duel">
      <Side
        tone="pair"
        tag="PRICED BY THE PAIR"
        price={lending?.pair.spot}
        source={`spot price of a thin ${fundLabel(d)}/USDC pair, ${compact(lending?.pair.reserves.fund ?? 0n)} shares deep`}
        depth={pairUsdc}
        depthNote="the same pair: every share it sells pushes the price down"
        depthFrac={frac(pairUsdc)}
        reserve={lending?.dex.reserve}
        bad={lending?.dex.bad_debt}
        guard={null}
      />
      <div className="duel-mid" aria-hidden="true">
        <span className="pm">SAME CODE</span>
        <span className="pm">SAME TERMS</span>
        {ratio !== null && <span className="pm hi">{ratio.toLocaleString("en-US")}× DEEPER</span>}
      </div>
      <Side
        tone="curb"
        tag="PRICED BY CURB"
        price={lending?.curb.price.price}
        source="the fund’s NAV, SEP‑40 feed, read through Curb’s pre‑flight"
        depth={curbFree}
        depthNote="Curb’s pool at NAV minus 4–34 bps, any hour; it redeems at the next window"
        depthFrac={frac(curbFree)}
        reserve={lending?.curb.reserve}
        bad={lending?.curb.bad_debt}
        guard={{ text: guardText, ok: verdict === Verdict.Go }}
      />
    </div>
  );
}

// ---------------------------------------------------------------- replay

const TICKS = [1, 10, 100, 1000];

/** The YieldBlox trade, worked out against the live pair, with the last real run. */
export function ReplayCard({ lending, pool }: { lending: LendingView | undefined; pool: PoolView | undefined }) {
  const [usdc, setUsdc] = useState(95);
  const proof = useLendingProof();
  const nav = pool?.preflight.nav;
  const r =
    lending && nav ? replay(lending.pair.reserves, lending.pair.feeBps, nav, BigInt(usdc) * 10_000_000n, FACTOR) : null;
  const y = (m: number) => 200 - (Math.log10(Math.max(1, m)) / 3) * 180; // 1x..1000x on a log axis
  const p = proof.data;
  const ptx = (re: RegExp) => p?.steps.find((s) => re.test(s.label))?.tx;

  return (
    <div className="card replay-card">
      <div className="card-head">
        <span className="mi card-title">The YieldBlox trade, replayed</span>
        <span className="pm muted" style={{ fontSize: 12 }}>
          live, from the pair’s reserves
        </span>
      </div>
      <p className="note">
        On 22 February 2026 one trade in a market with less than $1 an hour of volume moved USTRY about a hundredfold, and
        a Stellar lending pool that priced it from that market lent $10.97M against it. Here is the same trade against this
        demo’s pair. Drag it.
      </p>
      <div className="replay-body">
        <svg className="spike" viewBox="0 0 320 220" role="img" aria-label="Price each market lends on after the trade">
          {TICKS.map((t) => (
            <g key={t}>
              <line x1="44" x2="316" y1={y(t)} y2={y(t)} className="grid" />
              <text x="38" y={y(t) + 4} textAnchor="end" className="pm tick">
                {t}×
              </text>
            </g>
          ))}
          <rect className="bar pair" x="78" width="76" y={y(r?.multiple ?? 1)} height={200 - y(r?.multiple ?? 1)} rx="6" />
          <rect className="bar curb" x="206" width="76" y={y(1) - 3} height="3" rx="1.5" />
          <text x="116" y={Math.max(16, y(r?.multiple ?? 1) - 10)} textAnchor="middle" className="mi lbl pair">
            {r ? `${r.multiple.toFixed(0)}×` : "…"}
          </text>
          <text x="244" y={y(1) - 14} textAnchor="middle" className="mi lbl curb">
            1×
          </text>
          <text x="116" y="216" textAnchor="middle" className="pm axis">
            PAIR PRICE
          </text>
          <text x="244" y="216" textAnchor="middle" className="pm axis">
            NAV
          </text>
        </svg>
        <div className="replay-side">
          <label className="field-label">
            <span>
              <span>Trade size</span>
              <span className="pm">{usdc} USDC</span>
            </span>
            <input className="scrub" type="range" min={5} max={200} step={1} value={usdc} onChange={(e) => setUsdc(Number(e.target.value))} aria-label="Trade size in USDC" />
          </label>
          <div className="replay-facts pm">
            <div>
              <span className="k">Shares it buys</span>
              <span>{r ? `${money(r.bought)} · worth ${money(r.worthAtNav)} at NAV` : "…"}</span>
            </div>
            <div className="pair">
              <span className="k">Pair‑priced market lends</span>
              <span className="big">{r ? <Ticker value={money(r.pairLimit)} /> : "…"}</span>
            </div>
            <div className="curb">
              <span className="k">Curb‑priced market lends</span>
              <span className="big">{r ? <Ticker value={money(r.curbLimit)} /> : "…"}</span>
            </div>
          </div>
        </div>
      </div>
      <div className="replay-proof pm">
        {p ? (
          <>
            <span className="k">LAST RUN ON TESTNET · {duration(Date.now() / 1000 - Date.parse(p.started) / 1000)} AGO · HOURLY</span>
            <span>
              {Number(p.replay.pump) / 1e7} USDC moved the pair {px(BigInt(p.replay.spotBefore), 2)} → {px(BigInt(p.replay.spotAfter), 2)}.{" "}
              The pair‑priced market lent {money(BigInt(p.replay.lent))}; the Curb‑priced market refused, limit {money(BigInt(p.replay.curbLimit))}.
            </span>
            <span className="txs">
              {[
                ["trade", ptx(/^Replay: buy/)],
                ["loan", ptx(/^Replay: borrow/)],
                ["liquidation into the pair", ptx(/^Unwind: the pair-priced/)],
              ].map(([l, h]) =>
                h ? (
                  <a key={l} href={explorer.tx(h)} target="_blank" rel="noreferrer">
                    {l} ↗
                  </a>
                ) : null,
              )}
              {p.actions && (
                <a href={p.actions} target="_blank" rel="noreferrer">
                  the run ↗
                </a>
              )}
            </span>
          </>
        ) : (
          <span className="k">{proof.isLoading ? "READING THE PROOF LOG…" : "THE HOURLY PROOF RUNS THIS ON TESTNET"}</span>
        )}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------- lab

type State = "todo" | "run" | "done" | "fail";
interface Step {
  key: string;
  label: string;
  state: State;
  tx?: string;
  note?: string;
}

const PLAN: Omit<Step, "state">[] = [
  { key: "c-dep", label: "Post 100 shares in the Curb‑priced market" },
  { key: "c-bor", label: "Borrow its limit" },
  { key: "d-dep", label: "Post 100 shares in the pair‑priced market" },
  { key: "d-bor", label: "Borrow its limit" },
  { key: "wait", label: "Wait for interest to take both loans past the limit" },
  { key: "c-liq", label: "Liquidate through Curb, at NAV" },
  { key: "d-liq", label: "Liquidate into the thin pair" },
  { key: "tidy", label: "Leave the demo as you found it" },
];

interface Outcome {
  borrowed: bigint;
  liq: Liquidation;
  hash: string;
}

function fromProof(side: Record<string, string>, hash: string | undefined): Outcome | null {
  if (!side || !hash) return null;
  const b = (k: string) => BigInt(side[k] ?? "0");
  return {
    borrowed: b("borrowed"),
    hash,
    liq: { shares_sold: b("shares_sold"), proceeds: b("proceeds"), repaid: b("repaid"), bonus: b("bonus"), refund: b("refund"), bad_debt: b("bad_debt") },
  };
}

function Result({ side, o, mine = true }: { side: "curb" | "pair"; o: Outcome; mine?: boolean }) {
  const debt = o.liq.repaid + o.liq.bad_debt;
  const rec = pctOf(o.liq.repaid, debt);
  return (
    <div className={`result ${side}`}>
      <span className="k pm">{side === "curb" ? "THROUGH CURB, AT NAV" : "INTO THE THIN PAIR"}</span>
      <span className="big mi">
        <Ticker value={rec.toFixed(rec === 100 ? 0 : 1)} />
        <span className="unit pm">%</span>
      </span>
      <span className="u pm">of the loan recovered</span>
      <span className="loan-bar" aria-hidden="true">
        <i className="repaid" style={{ flexGrow: Number(o.liq.repaid) }} />
        <i className="lost" style={{ flexGrow: Number(o.liq.bad_debt) }} />
      </span>
      <div className="duel-facts pm">
        <div>
          <span className="k">Shares sold</span>
          <span>
            {money(o.liq.shares_sold)} of {money(SHARES, 0)}
          </span>
        </div>
        <div>
          <span className="k">Repaid · bad debt</span>
          <span>
            {money(o.liq.repaid)} · <b className={o.liq.bad_debt > 0n ? "bad" : ""}>{money(o.liq.bad_debt)}</b>
          </span>
        </div>
        <div>
          <span className="k">{mine ? "Liquidator · back to you" : "Liquidator · borrower"}</span>
          <span>
            {money(o.liq.bonus)} · {money(o.liq.refund)} USDC{side === "curb" ? ` + ${money(SHARES - o.liq.shares_sold)} sh` : ""}
          </span>
        </div>
      </div>
      <a className="pm muted tx" href={explorer.tx(o.hash)} target="_blank" rel="noreferrer">
        tx {o.hash.slice(0, 8)}… ↗
      </a>
    </div>
  );
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The same loan in both markets, liquidated both ways, from the visitor's own wallet. */
export function Lab({ lending, pool }: { lending: LendingView | undefined; pool: PoolView | undefined }) {
  const d = useDeployment();
  const { address, signer, connect } = useWallet();
  const account = useAccount(address);
  const loans = useLoans(address);
  const acts = useActions();
  const qc = useQueryClient();
  const [steps, setSteps] = useState<Step[] | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [out, setOut] = useState<{ curb?: Outcome; pair?: Outcome }>({});
  const proof = useLendingProof();
  const last = proof.data;
  const lastTx = (re: RegExp) => last?.steps.find((s) => re.test(s.label))?.tx;
  const earlier = !steps && last ? { curb: fromProof(last.loan.curb, lastTx(/^Liquidate through Curb/)), pair: fromProof(last.loan.dex, lastTx(/^Liquidate into the thin pair/)) } : null;

  const acc = account.data;
  const held = acc?.fund?.balance ?? 0n;
  const halted = pool ? pool.preflight.verdict !== Verdict.Go : false;
  const missing: Asset[] = [];
  if (acc && !acc.fund) missing.push(acts.assets.FUND);
  if (acc && !acc.usdc) missing.push(acts.assets.USDC);
  const open = loans.data && (loans.data.curb.debt > 0n || loans.data.dex.debt > 0n);

  const mark = (key: string, patch: Partial<Step>) => setSteps((s) => s && s.map((x) => (x.key === key ? { ...x, ...patch } : x)));

  async function go() {
    if (!signer || !lending) return;
    const lc = lendingClients(signer, d)!;
    const rd = readLending(d)!;
    setError(null);
    setOut({});
    setRunning(true);
    setSteps(PLAN.map((p) => ({ ...p, state: "todo" })));
    let at = "";
    let ctx: "market" | "pair" = "market";
    const tx = async <T,>(key: string, build: () => Promise<AssembledTransaction<T>>, note?: (r: T) => string) => {
      at = key;
      mark(key, { state: "run" });
      const sent = await send(await prepare(build));
      mark(key, { state: "done", tx: sent.hash, note: note?.(sent.result) });
      return sent;
    };
    try {
      const me = signer.address;
      const startPair = (await rd.pair.reserves()).result;
      const loan = async (m: "curb" | "dex"): Promise<Loan> => (await rd[m].loan({ borrower: me })).result;
      const borrowed = { curb: 0n, dex: 0n };
      for (const [m, dep, bor] of [
        ["curb", "c-dep", "c-bor"],
        ["dex", "d-dep", "d-bor"],
      ] as const) {
        const now = await loan(m);
        if (now.debt > 0n) {
          mark(dep, { state: "done", note: "already open" });
          mark(bor, { state: "done", note: `${money(now.debt)} USDC owed` });
          borrowed[m] = now.debt;
          continue;
        }
        await tx(dep, () => lc[m].deposit({ borrower: me, shares: SHARES }), () => `${money(SHARES, 0)} shares`);
        const after = await loan(m);
        const reserve = (await rd[m].state()).result.reserve;
        const amount = after.limit < reserve ? after.limit : reserve;
        await tx(bor, () => lc[m].borrow({ borrower: me, amount }), () => `${money(amount)} USDC`);
        borrowed[m] = amount;
      }

      at = "wait";
      mark("wait", { state: "run" });
      for (let i = 0; ; i++) {
        const [a, b] = await Promise.all([loan("curb"), loan("dex")]);
        mark("wait", { note: `health ${(a.health_bps / 100).toFixed(2)}% · ${(b.health_bps / 100).toFixed(2)}%` });
        if (a.debt === 0n || b.debt === 0n) throw new Error("taken: the keeper liquidated a loan a moment before you. Run it again.");
        if (a.liquidatable && b.liquidatable) break;
        if (i > 30) throw new Error("The loans did not cross their limit. Try again in a minute.");
        await pause(2_500);
      }
      mark("wait", { state: "done" });

      // The keeper closes loans past their limit too; if it got there first, say so.
      for (const m of ["curb", "dex"] as const)
        if ((await loan(m)).debt === 0n) throw new Error("taken: the keeper liquidated this loan a moment before you. Run it again.");
      const c = await tx("c-liq", () => lc.curb.liquidate({ liquidator: me, borrower: me }), (l: Liquidation) => `bad debt ${money(l.bad_debt)}`);
      setOut((o) => ({ ...o, curb: { borrowed: borrowed.curb, liq: c.result, hash: c.hash } }));
      const p = await tx("d-liq", () => lc.dex.liquidate({ liquidator: me, borrower: me }), (l: Liquidation) => `bad debt ${money(l.bad_debt)}`);
      setOut((o) => ({ ...o, pair: { borrowed: borrowed.dex, liq: p.result, hash: p.hash } }));

      // Tidy up: cover the pair-priced market's loss from what you borrowed,
      // buy back what the liquidation sold into the pair, and take back the
      // shares Curb did not need.
      at = "tidy";
      mark("tidy", { state: "run" });
      if (p.result.bad_debt > 0n) await send(await prepare(() => lc.dex.cover({ from: me, amount: p.result.bad_debt })));
      const r = (await rd.pair.reserves()).result;
      const buy = usdcToBuy(r, r.fund - startPair.fund, lending.pair.feeBps);
      ctx = "pair";
      if (buy > 0n) await send(await prepare(() => lc.pair.buy({ trader: me, usdc_in: buy, min_shares: 0n })));
      ctx = "market";
      const left = (await loan("curb")).collateral;
      if (left > 0n) await send(await prepare(() => lc.curb.withdraw({ borrower: me, shares: left })));
      mark("tidy", { state: "done", note: "bad debt covered, pair restored, shares back" });
    } catch (e) {
      mark(at, { state: "fail" });
      const msg = e instanceof Error ? e.message : "";
      setError(msg.startsWith("taken: ") ? msg.slice(7) : explain(e, ctx));
    } finally {
      setRunning(false);
      void qc.invalidateQueries();
    }
  }

  let action: { text: string; run?: () => void; busy?: boolean } = { text: "Reading the markets…" };
  if (!d.lending) action = { text: "No lending demo on this clock" };
  else if (!address) action = { text: "Connect a wallet to run it", run: () => void connect() };
  else if (account.isLoading || !acc) action = { text: "Checking your wallet…" };
  else if (!acc.exists) action = { text: "Activate your testnet account", run: () => void acts.fundAccount(), busy: acts.busy === "fund" };
  else if (missing.length)
    action = {
      text: `Add ${missing.map((a) => (a.code === acts.fundCode ? fundLabel() : a.code)).join(" and ")} to your wallet`,
      run: () => void acts.addTrustlines(missing),
      busy: acts.busy === "trust",
    };
  else if (held < 2n * SHARES && !open)
    action = { text: "Get 1,000 demo fund shares", run: () => void acts.claimShares(), busy: acts.busy === "faucet" };
  else if (halted) action = { text: "Curb’s NAV guard is on hold · try later" };
  else if (running) action = { text: "Running on testnet…", busy: true };
  else if (lending) action = { text: steps ? "Run it again" : "Open the same loan in both markets", run: () => void go() };

  return (
    <div className="card lab-card">
      <div className="card-head">
        <span className="mi card-title">Liquidate it yourself</span>
        <span className="pm muted" style={{ fontSize: 12 }}>
          your wallet · testnet · about a minute
        </span>
      </div>
      <p className="note">
        Post 100 {fundLabel()} in each market and borrow the most it allows. At 8% a year, a few seconds of interest takes
        both loans past their limit. Then liquidate both, as anyone may. The pair‑priced market has to sell into its own
        thin pair. The Curb‑priced market sells to Curb at NAV, whatever the hour.
      </p>
      {steps && (
        <ol className="lab-steps pm">
          {steps.map((s, i) => (
            <li key={s.key} className={s.state}>
              <span className="dot" aria-hidden="true">
                {s.state === "done" ? "✓" : s.state === "fail" ? "!" : i + 1}
              </span>
              <span className="t">{s.label}</span>
              <span className="n">
                {s.note}
                {s.tx && (
                  <a href={explorer.tx(s.tx)} target="_blank" rel="noreferrer">
                    {" "}
                    ↗
                  </a>
                )}
              </span>
            </li>
          ))}
        </ol>
      )}
      {earlier?.curb && earlier.pair && (
        <div className="earlier">
          <span className="k pm">THE SAME LOAN IN THE LAST HOURLY RUN · {duration(Date.now() / 1000 - Date.parse(last!.started) / 1000)} AGO</span>
          <div className="results">
            <Result side="curb" o={earlier.curb} mine={false} />
            <Result side="pair" o={earlier.pair} mine={false} />
          </div>
        </div>
      )}
      {(out.curb || out.pair) && (
        <div className="results">
          {out.curb && <Result side="curb" o={out.curb} />}
          {out.pair && <Result side="pair" o={out.pair} />}
        </div>
      )}
      {error && <p className="note err">{error}</p>}
      <button className={`go-btn${action.busy ? " busy" : ""}`} disabled={!action.run || action.busy} onClick={action.run}>
        <Swap text={action.text} busy={action.busy} />
      </button>
      {address && acc?.exists && (
        <span className="pm muted" style={{ fontSize: 12 }}>
          You hold {compact(held)} {fundLabel()}
          {loans.data && loans.data.curb.debt + loans.data.dex.debt > 0n
            ? ` · open loans ${money(loans.data.curb.debt + loans.data.dex.debt)} USDC`
            : ""}
        </span>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ feed

function Row({ row, now, k }: { row: MarketRow; now: number; k: number }) {
  const e = row.event;
  const who = e.side === "curb" ? "Curb" : "Pair";
  let text: string;
  let tone = "muted";
  if (e.kind === "liquidate") {
    const debt = e.liq.repaid + e.liq.bad_debt;
    text = `${who} · liquidated ${short(e.who)} · ${money(e.liq.shares_sold)} sh → repaid ${money(e.liq.repaid)} of ${money(debt)}${
      e.liq.bad_debt > 0n ? ` · bad debt ${money(e.liq.bad_debt)}` : " · no bad debt"
    }`;
    tone = e.liq.bad_debt > 0n ? "red" : "accent";
  } else if (e.kind === "borrow") {
    text = `${who} · ${short(e.who)} borrowed ${money(e.amount)} at ${px(e.price)}`;
    tone = e.side === "dex" && e.price > 2n * 10n ** 14n ? "red" : "lilac";
  } else text = `${who} · bad debt covered ${money(e.amount)} by ${short(e.who)}`;
  return (
    <div className={`feed-row tone-${tone}`} style={{ ["--k" as string]: k }}>
      <span>{text}</span>
      <a href={explorer.tx(row.hash)} target="_blank" rel="noreferrer">
        {duration(now - row.at)} ago ↗
      </a>
    </div>
  );
}

export function MarketFeed({ now }: { now: number }) {
  const activity = useMarketActivity();
  const rows = (activity.data ?? []).slice(0, 10);
  return (
    <div className="card">
      <div className="card-head">
        <span className="mi card-title">Loans and liquidations</span>
        <span className="pm muted" style={{ fontSize: 12 }}>
          both markets · contract events
        </span>
      </div>
      <div className="feed pm">
        {activity.isLoading && <span className="note">Reading events…</span>}
        {activity.data && rows.length === 0 && <span className="note">No loans on this clock yet.</span>}
        {rows.map((row, k) => (
          <Row key={row.id} row={row} now={now} k={k} />
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- plug in

const CODE = `// simplified from contracts/demo-market/src/lib.rs
let shares = to_sell(need, nav).min(collateral);
allow(fund.transfer(market, pool, shares));
let usdc = curb.exit(&market, &shares, &0);
// USDC at NAV minus 4–34 bps, at any hour
let repaid = usdc.min(debt);  // closed in this tx
// the change goes back to the borrower`;

export function PlugIn() {
  return (
    <div className="card plug-card">
      <div className="card-head">
        <span className="mi card-title">How a lending market plugs in</span>
        <span className="pm muted" style={{ fontSize: 12 }}>
          two calls
        </span>
      </div>
      <ol className="how">
        <li>
          <span className="n mi">01</span>
          <span className="t mi">Price at NAV</span>
          <span className="body">
            Read the fund’s NAV from its SEP‑40 feed, or through the Curb pool’s <code>preflight</code>, which also says
            whether the NAV is fresh and steady enough to lend on.
          </span>
        </li>
        <li>
          <span className="n mi">02</span>
          <span className="t mi">Liquidate at NAV</span>
          <span className="body">
            Sell collateral with Curb’s <code>exit</code>: USDC at NAV minus the fee, in the same transaction, at 3 a.m. on a
            Sunday. No order book to walk, no auction to wait for.
          </span>
        </li>
        <li>
          <span className="n mi">03</span>
          <span className="t mi">Curb redeems</span>
          <span className="body">
            Curb holds the shares until the issuer’s next window and redeems them at NAV. The lending market never touches
            the issuer.
          </span>
        </li>
      </ol>
      <pre className="code pm" aria-label="Liquidation code">
        {CODE}
      </pre>
    </div>
  );
}
