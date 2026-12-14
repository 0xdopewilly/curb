import { Networks } from "@stellar/stellar-sdk";

/** A deployment written by scripts/deploy.sh. */
export interface Deployment {
  network: string;
  schedule: "weekly" | "rapid";
  admin: string;
  usdc: { code: string; issuer: string; contract: string };
  fund: { code: string; issuer: string; contract: string };
  feed: string;
  desk: string;
  pool: string;
  deployedAt: string;
  /** A ledger just before the deployment: where event history starts. */
  startLedger: number;
}

const deployments = import.meta.glob<Deployment>("../../deployments/*.json", {
  eager: true,
  import: "default",
});

const name = import.meta.env.VITE_DEPLOYMENT ?? "testnet";
const found = deployments[`../../deployments/${name}.json`];
if (!found) throw new Error(`No deployments/${name}.json`);

export const deployment: Deployment = found;

export const network = {
  passphrase: Networks.TESTNET,
  rpcUrl: import.meta.env.VITE_RPC_URL ?? "https://soroban-testnet.stellar.org",
  horizonUrl: import.meta.env.VITE_HORIZON_URL ?? "https://horizon-testnet.stellar.org",
  friendbotUrl: "https://friendbot.stellar.org",
  explorer: "https://stellar.expert/explorer/testnet",
} as const;

export const links = {
  repo: "https://github.com/0xdopewilly/curb",
  runIt: "https://github.com/0xdopewilly/curb#run-it-yourself",
};

/** Shown on the fund token everywhere: it is a demo, not a security. */
export const FUND_LABEL = "TBILL‑D";
export const DECIMALS = 7;
