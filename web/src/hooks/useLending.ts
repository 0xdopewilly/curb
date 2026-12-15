import { rpc, scValToNative } from "@stellar/stellar-sdk";
import { useQuery } from "@tanstack/react-query";
import { links, useDeployment, type Deployment } from "../config";
import type { Liquidation, Loan, MarketState } from "../contracts/market";
import type { Reserves } from "../contracts/pair";
import { readLending, server } from "../lib/stellar";

export interface LendingView {
  /** The market priced by the pair. */
  dex: MarketState;
  /** The market priced by Curb. */
  curb: MarketState;
  pair: { reserves: Reserves; spot: bigint; feeBps: bigint };
}

/** Both markets and the pair, refreshed every ledger or so. */
export function useLending() {
  const d = useDeployment();
  return useQuery({
    queryKey: ["lending", d.lending?.pair],
    enabled: !!d.lending,
    refetchInterval: 6_000,
    queryFn: async (): Promise<LendingView> => {
      const r = readLending(d)!;
      const [dex, curb, reserves, spot, fee] = await Promise.all([
        r.dex.state(),
        r.curb.state(),
        r.pair.reserves(),
        r.pair.spot(),
        r.pair.fee_bps(),
      ]);
      return {
        dex: dex.result,
        curb: curb.result,
        pair: { reserves: reserves.result, spot: spot.result, feeBps: BigInt(fee.result) },
      };
    },
  });
}

/** A wallet's loan in each market. */
export function useLoans(address: string | null, everyMs = 5_000) {
  const d = useDeployment();
  return useQuery({
    queryKey: ["loans", d.lending?.pair, address],
    enabled: !!d.lending && !!address,
    refetchInterval: everyMs,
    queryFn: async (): Promise<{ dex: Loan; curb: Loan }> => {
      const r = readLending(d)!;
      const [dex, curb] = await Promise.all([r.dex.loan({ borrower: address! }), r.curb.loan({ borrower: address! })]);
      return { dex: dex.result, curb: curb.result };
    },
  });
}

export type MarketSide = "dex" | "curb";

export type MarketEvent =
  | { kind: "borrow"; side: MarketSide; who: string; amount: bigint; price: bigint }
  | { kind: "liquidate"; side: MarketSide; who: string; by: string; liq: Liquidation }
  | { kind: "cover"; side: MarketSide; who: string; amount: bigint };

export interface MarketRow {
  id: string;
  at: number;
  hash: string;
  event: MarketEvent;
}

const histories = new Map<string, { cursor: string | null; rows: MarketRow[] }>();

function parse(d: Deployment, e: rpc.Api.EventResponse): MarketRow | null {
  const l = d.lending!;
  const id = e.contractId?.contractId();
  const side: MarketSide | null = id === l.curb ? "curb" : id === l.dex ? "dex" : null;
  if (!side) return null;
  const [ns, kind, key] = e.topic.map((t) => scValToNative(t)) as [string, string, string];
  if (ns !== "market") return null;
  const v = scValToNative(e.value) as Record<string, bigint | string>;
  let event: MarketEvent | null = null;
  if (kind === "borrow") event = { kind, side, who: key, amount: BigInt(v.amount), price: BigInt(v.price) };
  else if (kind === "liquidate")
    event = {
      kind,
      side,
      who: key,
      by: String(v.liquidator),
      liq: {
        shares_sold: BigInt(v.shares_sold),
        proceeds: BigInt(v.proceeds),
        repaid: BigInt(v.repaid),
        bonus: BigInt(v.bonus),
        refund: BigInt(v.refund),
        bad_debt: BigInt(v.bad_debt),
      },
    };
  else if (kind === "cover") event = { kind, side, who: key, amount: BigInt(v.amount) };
  if (!event) return null;
  return { id: e.id, at: Math.floor(new Date(e.ledgerClosedAt).getTime() / 1000), hash: e.txHash, event };
}

/** Borrows, liquidations and covers in both markets, newest first (within the RPC's ~7 days). */
export function useMarketActivity() {
  const d = useDeployment();
  return useQuery({
    queryKey: ["market-activity", d.lending?.pair],
    enabled: !!d.lending,
    refetchInterval: 12_000,
    queryFn: async (): Promise<MarketRow[]> => {
      const l = d.lending!;
      let h = histories.get(l.pair);
      if (!h) histories.set(l.pair, (h = { cursor: null, rows: [] }));
      const filters = [{ type: "contract" as const, contractIds: [l.dex, l.curb] }];
      if (!h.cursor) {
        const health = await server.getHealth();
        const first = await server.getEvents({ startLedger: Math.max(health.oldestLedger + 1, l.startLedger), filters, limit: 200 });
        h.rows.push(...first.events.map((e) => parse(d, e)).filter((r): r is MarketRow => r !== null));
        h.cursor = first.cursor;
      }
      for (let page = 0; page < 15; page++) {
        const res = await server.getEvents({ cursor: h.cursor!, filters, limit: 200 });
        h.rows.push(...res.events.map((e) => parse(d, e)).filter((r): r is MarketRow => r !== null));
        const done = res.cursor === h.cursor || res.events.length === 0;
        h.cursor = res.cursor;
        if (done) break;
      }
      const seen = new Set<string>();
      return [...h.rows].reverse().filter((r) => !seen.has(r.id) && !!seen.add(r.id));
    },
  });
}

export interface ProofStep {
  label: string;
  ok: boolean;
  tx?: string;
  msg?: string;
}

/** The last hourly proof run's lending demo, from the `proof` branch. */
export interface LendingProof {
  started: string;
  actions: string | null;
  runs: number;
  replay: {
    nav: string;
    spotBefore: string;
    spotAfter: string;
    pump: string;
    bought: string;
    dexLimit: string;
    lent: string;
    curbLimit: string;
    badDebt: string;
  };
  loan: {
    shares: string;
    curb: Record<keyof Liquidation | "borrowed", string>;
    dex: Record<keyof Liquidation | "borrowed", string>;
  };
  steps: ProofStep[];
}

export function useLendingProof() {
  return useQuery({
    queryKey: ["proof-status"],
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
    queryFn: async (): Promise<LendingProof | null> => {
      const res = await fetch(links.proofStatus, { cache: "no-store" });
      if (!res.ok) return null;
      return ((await res.json()) as { lending?: LendingProof }).lending ?? null;
    },
  });
}
