import { Asset, Horizon, rpc, TransactionBuilder, type xdr } from "@stellar/stellar-sdk";
import type { AssembledTransaction } from "@stellar/stellar-sdk/contract";
import { Client as DeskClient } from "../contracts/desk";
import { Client as FeedClient } from "../contracts/feed";
import { Client as MarketClient } from "../contracts/market";
import { Client as PairClient } from "../contracts/pair";
import { Client as PoolClient } from "../contracts/pool";
import { deployment, network, type Deployment } from "../config";

export const server = new rpc.Server(network.rpcUrl);
export const horizon = new Horizon.Server(network.horizonUrl);

export const usdcAsset = (d: Deployment = deployment) => new Asset(d.usdc.code, d.usdc.issuer);
export const fundAsset = (d: Deployment = deployment) => new Asset(d.fund.code, d.fund.issuer);

export type SignTransaction = (
  xdr: string,
  opts?: { networkPassphrase?: string; address?: string },
) => Promise<{ signedTxXdr: string; signerAddress?: string }>;

export interface Signer {
  address: string;
  signTransaction: SignTransaction;
}

const options = (contractId: string, signer?: Signer) => ({
  contractId,
  networkPassphrase: network.passphrase,
  rpcUrl: network.rpcUrl,
  ...(signer ? { publicKey: signer.address, signTransaction: signer.signTransaction } : {}),
});

type Readers = { pool: PoolClient; desk: DeskClient; feed: FeedClient };
const readers = new Map<string, Readers>();

/** Read-only clients for a deployment: every call is a simulation, nothing is signed. */
export function read(d: Deployment = deployment): Readers {
  let r = readers.get(d.pool);
  if (!r) {
    r = { pool: new PoolClient(options(d.pool)), desk: new DeskClient(options(d.desk)), feed: new FeedClient(options(d.feed)) };
    readers.set(d.pool, r);
  }
  return r;
}

/** Signing clients for the deployment on screen. */
export function clients(signer: Signer, d: Deployment = deployment) {
  return {
    pool: new PoolClient(options(d.pool, signer)),
    desk: new DeskClient(options(d.desk, signer)),
  };
}

type LendingClients = { pair: PairClient; dex: MarketClient; curb: MarketClient };
const lendingReaders = new Map<string, LendingClients>();

/** Read-only clients for a deployment's lending demo, or null if it has none. */
export function readLending(d: Deployment = deployment): LendingClients | null {
  const l = d.lending;
  if (!l) return null;
  let r = lendingReaders.get(l.pair);
  if (!r) {
    r = { pair: new PairClient(options(l.pair)), dex: new MarketClient(options(l.dex)), curb: new MarketClient(options(l.curb)) };
    lendingReaders.set(l.pair, r);
  }
  return r;
}

/** Signing clients for the lending demo on screen. */
export function lendingClients(signer: Signer, d: Deployment = deployment): LendingClients | null {
  const l = d.lending;
  if (!l) return null;
  return {
    pair: new PairClient(options(l.pair, signer)),
    dex: new MarketClient(options(l.dex, signer)),
    curb: new MarketClient(options(l.curb, signer)),
  };
}

export interface Sent<T> {
  hash: string;
  result: T;
}

/** Signs and submits a simulated contract call, waiting for the ledger. */
const NETWORK_ERROR = /failed to fetch|fetch failed|network ?error|err_network|load failed|socket|ECONN|timed? ?out/i;

/** True when a call failed on the wire, not because the network refused it. */
export const isNetworkError = (e: unknown) => NETWORK_ERROR.test(e instanceof Error ? e.message : String(e));

/**
 * The transaction was applied and failed. Nothing changed but the fee, so the
 * same call may be simulated again and resent.
 */
export class FailedOnChain extends Error {
  constructor(readonly hash: string) {
    super("The transaction failed on-chain.");
  }
}

/** The SDK gave up waiting for the ledger; the transaction may still land. */
const stillPending = (e: unknown) => /Waited \d+ seconds for transaction/.test(e instanceof Error ? e.message : String(e));

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

/** Polls the RPC for a transaction by hash, riding out a flaky connection. */
async function findOnChain(hash: string, ms: number) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    try {
      const r = await server.getTransaction(hash);
      if (r.status !== rpc.Api.GetTransactionStatus.NOT_FOUND) return r;
    } catch {
      /* the connection is still settling: keep asking */
    }
    await pause(2_000);
  }
  return null;
}

/**
 * Signs and submits a contract call. If the connection drops after signing,
 * the transaction may still land: look it up by hash (resubmitting the same
 * signed envelope once, which can only land once) before calling it a failure.
 */
export async function send<T>(tx: AssembledTransaction<T>): Promise<Sent<T>> {
  let sent: Awaited<ReturnType<AssembledTransaction<T>["signAndSend"]>>;
  try {
    sent = await tx.signAndSend();
  } catch (e) {
    const signed = tx.signed;
    if (!signed || !(isNetworkError(e) || stillPending(e))) throw e;
    const hash = hex(signed.hash());
    let found = await findOnChain(hash, 8_000);
    if (!found) {
      await server.sendTransaction(signed).catch(() => undefined);
      found = await findOnChain(hash, 45_000);
    }
    if (found?.status === rpc.Api.GetTransactionStatus.SUCCESS) {
      const value = found.returnValue;
      return { hash, result: (value ? tx.options.parseResultXdr(value) : undefined) as T };
    }
    if (found?.status === rpc.Api.GetTransactionStatus.FAILED) throw new FailedOnChain(hash);
    throw e;
  }
  const hash = sent.sendTransactionResponse?.hash ?? sent.getTransactionResponse?.txHash ?? "";
  if (sent.getTransactionResponse?.status === rpc.Api.GetTransactionStatus.FAILED) throw new FailedOnChain(hash);
  try {
    return { hash, result: sent.result };
  } catch (e) {
    // It landed, but some RPC answers leave the return value out of a
    // successful transaction. Ask again rather than report a failure.
    const value = await returnValueOf(hash);
    if (value) return { hash, result: tx.options.parseResultXdr(value) };
    throw e;
  }
}

async function returnValueOf(hash: string) {
  for (let i = 1; hash && i <= 6; i++) {
    await pause(1_500 * i);
    try {
      const r = await server.getTransaction(hash);
      if (r.status === rpc.Api.GetTransactionStatus.SUCCESS && r.returnValue) return r.returnValue;
      if (r.status === rpc.Api.GetTransactionStatus.FAILED) return null;
    } catch {
      /* keep asking */
    }
  }
  return null;
}

/** Builds, signs and submits a classic transaction, with the same recovery as {@link send}. */
export async function sendClassic(signer: Signer, ops: xdr.Operation[]): Promise<string> {
  const account = await horizon.loadAccount(signer.address);
  const builder = new TransactionBuilder(account, {
    fee: "10000",
    networkPassphrase: network.passphrase,
  });
  for (const op of ops) builder.addOperation(op);
  const tx = builder.setTimeout(180).build();
  const { signedTxXdr } = await signer.signTransaction(tx.toXDR(), {
    networkPassphrase: network.passphrase,
    address: signer.address,
  });
  const signed = TransactionBuilder.fromXDR(signedTxXdr, network.passphrase);
  const hash = hex(signed.hash());
  for (let attempt = 0; ; attempt++) {
    try {
      return (await horizon.submitTransaction(signed)).hash;
    } catch (e) {
      if (!isNetworkError(e) || attempt >= 2) throw e;
      const found = await findOnChain(hash, 8_000);
      if (found?.status === rpc.Api.GetTransactionStatus.SUCCESS) return hash;
      if (found?.status === rpc.Api.GetTransactionStatus.FAILED) throw new Error("The transaction failed on-chain.");
    }
  }
}

export const explorer = {
  tx: (hash: string) => `${network.explorer}/tx/${hash}`,
  contract: (id: string) => `${network.explorer}/contract/${id}`,
  account: (id: string) => `${network.explorer}/account/${id}`,
};
