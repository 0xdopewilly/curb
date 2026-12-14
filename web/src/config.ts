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
  /** How the fund token is shown, e.g. TBILL‑D. */
  label?: string;
  deployedAt: string;
  /** A ledger just before the deployment: where event history starts. */
  startLedger: number;
}

const deployments = import.meta.glob<Deployment>("../../deployments/*.json", {
  eager: true,
  import: "default",
});

/** Which demo clock the desk runs on: real fund hours, or a 10-minute cycle. */
export type Clock = Deployment["schedule"];

const testnet = Object.values(deployments).filter((d) => d.network === "testnet");
export const clocks: Clock[] = (["weekly", "rapid"] as const).filter((c) => testnet.some((d) => d.schedule === c));

function choose(): Deployment {
  const pinned = import.meta.env.VITE_DEPLOYMENT;
  if (pinned) {
    const d = deployments[`../../deployments/${pinned}.json`];
    if (!d) throw new Error(`No deployments/${pinned}.json`);
    return d;
  }
  let want: string | null = null;
  try {
    want = new URLSearchParams(location.search).get("clock") ?? localStorage.getItem("curb.clock");
  } catch {
    /* storage blocked: use the default */
  }
  const d = testnet.find((x) => x.schedule === want) ?? testnet.find((x) => x.schedule === "weekly") ?? testnet[0];
  if (!d) throw new Error("No testnet deployment in deployments/");
  return d;
}

export const deployment: Deployment = choose();

/** Switch clocks: remembered, put in the URL so the link shares it, then reload. */
export function setClock(clock: Clock) {
  try {
    localStorage.setItem("curb.clock", clock);
  } catch {
    /* ignore */
  }
  const url = new URL(location.href);
  if (clock === "weekly") url.searchParams.delete("clock");
  else url.searchParams.set("clock", clock);
  location.assign(url);
}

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
export const FUND_LABEL = deployment.label ?? deployment.fund.code;
export const DECIMALS = 7;
