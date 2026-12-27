import { useSyncExternalStore } from "react";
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
  /** The lending demo (scripts/deploy-markets.sh), when deployed. */
  lending?: {
    /** The thin pair (DEMO). */
    pair: string;
    /** The market priced by the pair. */
    dex: string;
    /** The market priced by Curb. */
    curb: string;
    pairAdmin: string;
    startLedger: number;
  };
  /** Blend's own lending pool on this fund (scripts/blend-deploy.sh), when deployed. */
  blend?: {
    pool: string;
    /** contracts/blend-oracle: the fund at NAV, USDC at one. */
    blendOracle: string;
    backstop: string;
    factory: string;
    emitter: string;
    comet: string;
    backstopToken: string;
    admin: string;
    deployedAt: string;
    startLedger: number;
    /** The Wasm hash each Blend contract runs: Blend's published builds. */
    wasm: Record<string, string>;
  };
}

const deployments = import.meta.glob<Deployment>("../../deployments/*.json", {
  eager: true,
  import: "default",
});

/** Which demo clock the desk runs on: real fund hours, or a 10-minute cycle. */
export type Clock = Deployment["schedule"];

const testnet = Object.values(deployments).filter((d) => d.network === "testnet");
/** The deployment with Blend's pool on it (the fund-hours clock), whatever clock is on screen. */
export const blendDeployment: Deployment | undefined = testnet.find((d) => d.blend);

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

/**
 * The deployment the app is showing. A live binding: `setClock` swaps it in
 * place and every component that reads it re-renders through `useDeployment`,
 * so switching clocks never reloads the page.
 */
export let deployment: Deployment = choose();

const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

/** The current deployment; re-renders the caller when the clock switches. */
export function useDeployment(): Deployment {
  return useSyncExternalStore(subscribe, () => deployment);
}

export const deploymentFor = (clock: Clock): Deployment | undefined => testnet.find((d) => d.schedule === clock);

/** Switch clocks in place: remembered, and kept in the URL so a shared link opens the same clock. */
export function setClock(clock: Clock) {
  const next = deploymentFor(clock);
  if (!next || next === deployment) return;
  try {
    localStorage.setItem("curb.clock", clock);
  } catch {
    /* ignore */
  }
  const url = new URL(location.href);
  if (clock === "weekly") url.searchParams.delete("clock");
  else url.searchParams.set("clock", clock);
  history.replaceState(history.state, "", url);
  deployment = next;
  for (const fn of listeners) fn();
}

/** A path with the current clock kept in its query, for links that should open the same clock. */
export const withClock = (path: string) => (deployment.schedule === "rapid" && !path.includes("?") ? path.replace(/(#|$)/, "?clock=rapid$1") : path);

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
  film: "https://youtu.be/ypcfhc-2BLU",
  proof: "https://github.com/0xdopewilly/curb/tree/proof",
  proofStatus: "https://raw.githubusercontent.com/0xdopewilly/curb/proof/status.json",
};

/** Shown on the fund token everywhere, e.g. TBILL‑D: it is a demo, not a security. */
export const fundLabel = (d: Deployment = deployment) => d.label ?? d.fund.code;
export const DECIMALS = 7;
