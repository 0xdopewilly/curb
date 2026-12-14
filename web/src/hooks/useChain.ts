import { rpc, scValToNative } from "@stellar/stellar-sdk";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { deployment } from "../config";
import type { FeeCurve, PoolState, Preflight, Ticket } from "../contracts/pool";
import { fromSchedule, US_FUND_HOURS, type Calendar } from "../lib/calendar";
import { horizon, read, server } from "../lib/stellar";

/** Unix seconds, ticking. */
export function useNow(everyMs = 1_000): number {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), everyMs);
    return () => clearInterval(t);
  }, [everyMs]);
  return now;
}

export function useLedger() {
  return useQuery({
    queryKey: ["ledger"],
    queryFn: () => server.getLatestLedger(),
    refetchInterval: 5_000,
  });
}

export interface PoolView {
  state: PoolState;
  preflight: Preflight;
  fee: FeeCurve;
  /** 10^decimals of the NAV feed. */
  scale: bigint;
}

let feedScale: Promise<bigint> | null = null;
const getFeedScale = () =>
  (feedScale ??= read.feed.decimals().then((t) => 10n ** BigInt(t.result)));

export function usePool() {
  return useQuery({
    queryKey: ["pool"],
    queryFn: async (): Promise<PoolView> => {
      const [state, preflight, fee, scale] = await Promise.all([
        read.pool.state(),
        read.pool.preflight(),
        read.pool.fee_curve(),
        getFeedScale(),
      ]);
      return { state: state.result, preflight: preflight.result, fee: fee.result, scale };
    },
    refetchInterval: 6_000,
  });
}

export function useTickets() {
  return useQuery({
    queryKey: ["tickets"],
    queryFn: async (): Promise<Ticket[]> => (await read.pool.tickets()).result,
    refetchInterval: 15_000,
  });
}

export function useCalendar(): Calendar {
  const q = useQuery({
    queryKey: ["schedule"],
    queryFn: async () => fromSchedule((await read.desk.schedule()).result),
    staleTime: Infinity,
  });
  return q.data ?? US_FUND_HOURS;
}

export function useDeskReserve() {
  return useQuery({
    queryKey: ["reserve"],
    queryFn: async () => (await read.desk.reserve()).result,
    refetchInterval: 30_000,
  });
}

export interface Line {
  balance: bigint;
  authorized: boolean;
}

export interface AccountView {
  exists: boolean;
  xlm: bigint;
  usdc: Line | null;
  fund: Line | null;
}

const toStroops = (s: string) => BigInt(Math.round(Number(s) * 1e7));

export function useAccount(address: string | null) {
  return useQuery({
    queryKey: ["account", address],
    enabled: !!address,
    refetchInterval: 8_000,
    queryFn: async (): Promise<AccountView> => {
      try {
        const acc = await horizon.loadAccount(address!);
        const line = (code: string, issuer: string): Line | null => {
          const b = acc.balances.find(
            (x) => "asset_code" in x && x.asset_code === code && "asset_issuer" in x && x.asset_issuer === issuer,
          );
          if (!b || !("is_authorized" in b)) return null;
          // Horizon gives 7-decimal strings; parse exactly.
          const [w, f = ""] = b.balance.split(".");
          return { balance: BigInt(w) * 10_000_000n + BigInt((f + "0000000").slice(0, 7)), authorized: b.is_authorized };
        };
        const native = acc.balances.find((x) => x.asset_type === "native");
        return {
          exists: true,
          xlm: native ? toStroops(native.balance) : 0n,
          usdc: line(deployment.usdc.code, deployment.usdc.issuer),
          fund: line(deployment.fund.code, deployment.fund.issuer),
        };
      } catch (e) {
        if ((e as { response?: { status?: number } }).response?.status === 404) {
          return { exists: false, xlm: 0n, usdc: null, fund: null };
        }
        throw e;
      }
    },
  });
}

export function useLpBalance(address: string | null) {
  return useQuery({
    queryKey: ["lp", address],
    enabled: !!address,
    refetchInterval: 8_000,
    queryFn: async () => (await read.pool.balance({ account: address! })).result,
  });
}

export type Activity =
  | { kind: "exit"; who: string; shares: bigint; out: bigint; feePpm: number; nav: bigint }
  | { kind: "deposit"; who: string; assets: bigint }
  | { kind: "withdraw"; who: string; assets: bigint }
  | { kind: "submitted"; ticket: bigint; shares: bigint; payout: bigint; settlesAt: bigint }
  | { kind: "collected"; ticket: bigint; payout: bigint }
  | { kind: "drip"; who: string; amount: bigint };

export interface ActivityRow {
  id: string;
  ledger: number;
  at: number;
  hash: string;
  event: Activity;
}

const PAGE_LIMIT = 200;
/** The RPC scans a bounded ledger range per request; follow its cursor. */
const MAX_PAGES = 15;
const history: { cursor: string | null; rows: ActivityRow[] } = { cursor: null, rows: [] };

function parse(e: rpc.Api.EventResponse): ActivityRow | null {
  const topics = e.topic.map((t) => scValToNative(t));
  const data = scValToNative(e.value) as Record<string, bigint | number | string>;
  const [ns, kind, key] = topics as [string, string, string | bigint];
  let event: Activity | null = null;
  if (ns === "curb" && kind === "exit")
    event = { kind, who: String(key), shares: BigInt(data.shares), out: BigInt(data.out), feePpm: Number(data.fee_ppm), nav: BigInt(data.nav) };
  else if (ns === "curb" && (kind === "deposit" || kind === "withdraw"))
    event = { kind, who: String(key), assets: BigInt(data.assets) };
  else if (ns === "curb" && kind === "submitted")
    event = { kind, ticket: BigInt(key), shares: BigInt(data.shares), payout: BigInt(data.payout), settlesAt: BigInt(data.settles_at) };
  else if (ns === "curb" && kind === "collected")
    event = { kind, ticket: BigInt(key), payout: BigInt(data.payout) };
  else if (ns === "desk" && kind === "drip")
    event = { kind, who: String(key), amount: BigInt(data.amount) };
  if (!event) return null;
  return {
    id: e.id,
    ledger: e.ledger,
    at: Math.floor(new Date(e.ledgerClosedAt).getTime() / 1000),
    hash: e.txHash,
    event,
  };
}

/** Pool and desk events since deployment (within RPC retention), newest first. */
export function useActivity() {
  return useQuery({
    queryKey: ["activity"],
    refetchInterval: 12_000,
    queryFn: async (): Promise<ActivityRow[]> => {
      const filters = [{ type: "contract" as const, contractIds: [deployment.pool, deployment.desk] }];
      if (!history.cursor) {
        const health = await server.getHealth();
        const startLedger = Math.max(health.oldestLedger + 1, deployment.startLedger);
        const first = await server.getEvents({ startLedger, filters, limit: PAGE_LIMIT });
        history.rows.push(...first.events.map(parse).filter((r): r is ActivityRow => r !== null));
        history.cursor = first.cursor;
      }
      for (let page = 0; page < MAX_PAGES; page++) {
        const res = await server.getEvents({ cursor: history.cursor!, filters, limit: PAGE_LIMIT });
        history.rows.push(...res.events.map(parse).filter((r): r is ActivityRow => r !== null));
        const done = res.cursor === history.cursor || res.events.length === 0 && cursorLedger(res.cursor) >= res.latestLedger;
        history.cursor = res.cursor;
        if (done) break;
      }
      const seen = new Set<string>();
      return [...history.rows].reverse().filter((r) => !seen.has(r.id) && !!seen.add(r.id));
    },
  });
}

/** A paging cursor is a TOID; its high 32 bits are the ledger. */
function cursorLedger(cursor: string): number {
  return Number(BigInt(cursor.split("-")[0]) >> 32n);
}
