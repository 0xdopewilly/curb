import { Account, Address, Contract, rpc, scValToNative, TransactionBuilder, xdr } from "@stellar/stellar-sdk";
import { useQuery } from "@tanstack/react-query";
import { blendDeployment, network, type Deployment } from "../config";
import { server } from "../lib/stellar";

// Blend's pool (deployments/*.json "blend") is Blend's own contract, so there
// are no generated bindings for it here: read it with plain simulations.

const NOBODY = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
export const RATE = 10n ** 12n; // Blend's b_rate and d_rate scale
export const AUCTION_BLOCKS = 200; // lot grows, then bid shrinks, 0.5% a block

async function view<T>(contractId: string, method: string, ...args: xdr.ScVal[]): Promise<T> {
  const tx = new TransactionBuilder(new Account(NOBODY, "0"), { fee: "100", networkPassphrase: network.passphrase })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(30)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
  if (!sim.result) throw new Error(`${method}: no result`);
  return scValToNative(sim.result.retval) as T;
}

const addr = (a: string) => new Address(a).toScVal();
const asset = (a: string) => xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Stellar"), new Address(a).toScVal()]);

interface ReserveData {
  b_rate: bigint;
  b_supply: bigint;
  d_rate: bigint;
  d_supply: bigint;
  backstop_credit: bigint;
}
interface Reserve {
  config: { c_factor: number; l_factor: number; r_base: number };
  data: ReserveData;
}
interface PoolData {
  blnd: bigint;
  usdc: bigint;
  q4w_pct: bigint;
  shares: bigint;
}

export interface BlendView {
  /** 0 Admin active, 1 Active, 2/3 On ice, 4/5 Frozen, 6 Setup. */
  status: number;
  /** The fund's price as the Blend pool sees it: the NAV feed's last print (14 decimals). */
  nav: bigint;
  navAt: number;
  /** USDC lent in and borrowed out, in stroops. */
  supplied: bigint;
  borrowed: bigint;
  /** Fund shares posted as collateral. */
  collateral: bigint;
  cFactor: number;
  dRate: bigint;
  /** Blend's activation rule: bal_blnd^4 * bal_usdc against 100k^5. */
  backstopMet: boolean;
}

export function useBlend() {
  const d = blendDeployment!;
  return useQuery({
    queryKey: ["blend", d.blend?.pool],
    enabled: !!d.blend,
    refetchInterval: 6_000,
    queryFn: async (): Promise<BlendView> => {
      const b = d.blend!;
      const [config, usdc, fund, price, backstop] = await Promise.all([
        view<{ status: number }>(b.pool, "get_config"),
        view<Reserve>(b.pool, "get_reserve", addr(d.usdc.contract)),
        view<Reserve>(b.pool, "get_reserve", addr(d.fund.contract)),
        view<{ price: bigint; timestamp: bigint } | null>(b.blendOracle, "lastprice", asset(d.fund.contract)),
        view<PoolData>(b.backstop, "pool_data", addr(b.pool)),
      ]);
      const whole = (v: bigint) => v / 10_000_000n;
      return {
        status: Number(config.status),
        nav: price?.price ?? 0n,
        navAt: Number(price?.timestamp ?? 0n),
        supplied: (usdc.data.b_supply * usdc.data.b_rate) / RATE,
        borrowed: (usdc.data.d_supply * usdc.data.d_rate) / RATE,
        collateral: (fund.data.b_supply * fund.data.b_rate) / RATE,
        cFactor: fund.config.c_factor / 1e7,
        dRate: usdc.data.d_rate,
        backstopMet: whole(backstop.blnd) ** 4n * whole(backstop.usdc) >= 10n ** 25n,
      };
    },
  });
}

/** One liquidation, from its auction to the keeper's sale to Curb. */
export interface Liquidation {
  user: string;
  percent: number;
  /** Ledger the auction started at. */
  start: number;
  startedAt: number;
  startHash: string;
  /** Debt auctioned (USDC) and collateral on offer (shares), at the start. */
  debt: bigint;
  lot: bigint;
  fill?: {
    by: string;
    block: number;
    at: number;
    hash: string;
    repaid: bigint;
    shares: bigint;
    /** The filler's sale to Curb right after, if it made one. */
    sale?: { out: bigint; hash: string; at: number };
  };
}

export interface BlendActivity {
  latest: number;
  liquidations: Liquidation[];
  borrows: { who: string; amount: bigint; at: number; hash: string }[];
}

type Ev = rpc.Api.EventResponse;
const native = (v: xdr.ScVal) => scValToNative(v) as unknown;
const at = (e: Ev) => Math.floor(new Date(e.ledgerClosedAt).getTime() / 1000);
const cache = new Map<string, { cursor: string | null; events: Ev[] }>();

async function eventsOf(key: string, ids: string[], from: number): Promise<Ev[]> {
  let h = cache.get(key);
  if (!h) cache.set(key, (h = { cursor: null, events: [] }));
  const filters = [{ type: "contract" as const, contractIds: ids }];
  if (!h.cursor) {
    const health = await server.getHealth();
    const first = await server.getEvents({ startLedger: Math.max(health.oldestLedger + 1, from), filters, limit: 200 });
    h.events.push(...first.events);
    h.cursor = first.cursor;
  }
  for (let page = 0; page < 15; page++) {
    const res = await server.getEvents({ cursor: h.cursor!, filters, limit: 200 });
    h.events.push(...res.events);
    const done = res.cursor === h.cursor || res.events.length === 0;
    h.cursor = res.cursor;
    if (done) break;
  }
  const seen = new Set<string>();
  return h.events.filter((e) => !seen.has(e.id) && !!seen.add(e.id));
}

/** Auctions, fills and the Curb sales that followed, newest first. */
export function useBlendActivity() {
  const d = blendDeployment!;
  return useQuery({
    queryKey: ["blend-activity", d.blend?.pool],
    enabled: !!d.blend,
    refetchInterval: 10_000,
    queryFn: async (): Promise<BlendActivity> => activity(d),
  });
}

async function activity(d: Deployment): Promise<BlendActivity> {
  const b = d.blend!;
  const [events, latest] = await Promise.all([
    eventsOf(`blend:${b.pool}`, [b.pool, d.pool], b.startLedger),
    server.getLatestLedger().then((l) => l.sequence),
  ]);
  const byTx = new Map<string, Ev[]>();
  for (const e of events) byTx.set(e.txHash, [...(byTx.get(e.txHash) ?? []), e]);
  const name = (e: Ev) => {
    const t = e.topic.map(native);
    return { t, kind: typeof t[0] === "string" ? (t[0] as string) : "" };
  };

  const liquidations: Liquidation[] = [];
  const borrows: BlendActivity["borrows"] = [];
  const open = new Map<string, Liquidation>();
  const sales = events.filter((e) => {
    const t = e.topic.map(native);
    return e.contractId?.contractId() === d.pool && t[0] === "curb" && t[1] === "exit";
  });

  for (const e of events) {
    if (e.contractId?.contractId() !== b.pool) continue;
    const { t, kind } = name(e);
    const v = native(e.value) as unknown[];
    if (kind === "borrow") {
      borrows.push({ who: String(t[2]), amount: BigInt(v[0] as bigint), at: at(e), hash: e.txHash });
    } else if (kind === "new_auction" && Number(t[1]) === 0) {
      const [percent, data] = v as [number, { bid: Record<string, bigint>; lot: Record<string, bigint>; block: number }];
      const debtD = data.bid[d.usdc.contract] ?? 0n;
      const lotB = data.lot[d.fund.contract] ?? 0n;
      const l: Liquidation = {
        user: String(t[2]),
        percent: Number(percent),
        start: Number(data.block),
        startedAt: at(e),
        startHash: e.txHash,
        // Valued at the start; interest moves both a little before the fill.
        debt: debtD,
        lot: lotB,
      };
      open.set(l.user, l);
      liquidations.push(l);
    } else if (kind === "fill_auction" && Number(t[1]) === 0) {
      const l = open.get(String(t[2]));
      if (!l) continue;
      open.delete(l.user);
      const filler = String((v as unknown[])[0]);
      const same = byTx.get(e.txHash) ?? [];
      const sum = (k: string, a: string) =>
        same
          .filter((x) => x.contractId?.contractId() === b.pool && name(x).kind === k && String(name(x).t[1]) === a)
          .reduce((s, x) => s + BigInt((native(x.value) as bigint[])[0]), 0n);
      const sale = sales.find((s) => {
        const t2 = s.topic.map(native);
        return String(t2[2]) === filler && s.ledger >= e.ledger && s.ledger <= e.ledger + 60;
      });
      const saleV = sale ? (native(sale.value) as Record<string, bigint>) : null;
      l.fill = {
        by: filler,
        block: e.ledger - l.start,
        at: at(e),
        hash: e.txHash,
        repaid: sum("repay", d.usdc.contract),
        shares: sum("withdraw_collateral", d.fund.contract),
        sale: sale && saleV ? { out: BigInt(saleV.out ?? 0n), hash: sale.txHash, at: at(sale) } : undefined,
      };
    }
  }
  return { latest, liquidations: liquidations.reverse(), borrows: borrows.reverse() };
}
