import { Asset, Horizon, rpc, TransactionBuilder, type xdr } from "@stellar/stellar-sdk";
import type { AssembledTransaction } from "@stellar/stellar-sdk/contract";
import { Client as DeskClient } from "../contracts/desk";
import { Client as FeedClient } from "../contracts/feed";
import { Client as PoolClient } from "../contracts/pool";
import { deployment, network } from "../config";

export const server = new rpc.Server(network.rpcUrl);
export const horizon = new Horizon.Server(network.horizonUrl);

export const USDC = new Asset(deployment.usdc.code, deployment.usdc.issuer);
export const FUND = new Asset(deployment.fund.code, deployment.fund.issuer);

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

/** Read-only clients: every call is a simulation, nothing is signed. */
export const read = {
  pool: new PoolClient(options(deployment.pool)),
  desk: new DeskClient(options(deployment.desk)),
  feed: new FeedClient(options(deployment.feed)),
};

export function clients(signer: Signer) {
  return {
    pool: new PoolClient(options(deployment.pool, signer)),
    desk: new DeskClient(options(deployment.desk, signer)),
  };
}

export interface Sent<T> {
  hash: string;
  result: T;
}

/** Signs and submits a simulated contract call, waiting for the ledger. */
export async function send<T>(tx: AssembledTransaction<T>): Promise<Sent<T>> {
  const sent = await tx.signAndSend();
  const hash = sent.sendTransactionResponse?.hash ?? "";
  return { hash, result: sent.result };
}

/** Builds, signs and submits a classic transaction. */
export async function sendClassic(
  signer: Signer,
  ops: xdr.Operation[],
): Promise<string> {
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
  const res = await horizon.submitTransaction(
    TransactionBuilder.fromXDR(signedTxXdr, network.passphrase),
  );
  return res.hash;
}

export const explorer = {
  tx: (hash: string) => `${network.explorer}/tx/${hash}`,
  contract: (id: string) => `${network.explorer}/contract/${id}`,
  account: (id: string) => `${network.explorer}/account/${id}`,
};
