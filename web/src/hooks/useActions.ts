import { Asset, Operation } from "@stellar/stellar-sdk";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { useToast } from "../components/Toasts";
import { network, useDeployment } from "../config";
import { explain } from "../lib/errors";
import type { contract } from "@stellar/stellar-sdk";
import { clients, explorer, FailedOnChain, fundAsset, horizon, isNetworkError, send, sendClassic, usdcAsset, type Signer } from "../lib/stellar";
import { useWallet } from "../lib/wallet";

export type ActionKey = "fund" | "trust" | "faucet" | "usdc" | "exit" | "deposit" | "withdraw" | "crank";

/**
 * Builds and simulates a contract call, retrying when the RPC stumbles: a
 * dropped connection, a node that has not seen the account yet, or a cut-off
 * response. Nothing is signed or sent here, so a retry cannot double a write.
 */
export async function prepare<T>(build: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await build();
    } catch (e) {
      const transient = isNetworkError(e) || e instanceof TypeError || /account not found/i.test(String(e));
      if (!transient || attempt === 2) throw e;
      await new Promise((r) => setTimeout(r, 1_200 * (attempt + 1)));
    }
  }
}

/**
 * Prepares, signs and sends one contract call. A call that simulated cleanly
 * and then failed on chain nearly always ran short of rent: a contract's
 * lifetime crossed its extension threshold between simulating and applying.
 * Nothing changed but the fee, so simulate again and resend, up to twice.
 */
export async function submit<T>(build: () => Promise<contract.AssembledTransaction<T>>) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await send(await prepare(build));
    } catch (e) {
      if (!(e instanceof FailedOnChain) || attempt === 2) throw e;
    }
  }
}

/** XLM a new lender swaps for test USDC on the Stellar DEX. */
export const USDC_SWAP_XLM = 500;

/**
 * Every write the app makes, each with its own busy flag, a toast that links
 * to the transaction, and a refresh of whatever it changed.
 */
export function useActions() {
  const { signer, connect } = useWallet();
  const qc = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState<ActionKey | null>(null);
  const deployment = useDeployment();
  const USDC = usdcAsset(deployment);
  const FUND = fundAsset(deployment);

  const run = useCallback(
    async <T,>(
      key: ActionKey,
      work: (s: Signer) => Promise<{ hash: string; result: T }>,
      done: (r: T) => string,
      contract: "pool" | "desk" = "pool",
    ): Promise<{ hash: string; result: T } | null> => {
      let s = signer;
      if (!s) {
        await connect();
        return null; // the signer arrives on the next render
      }
      setBusy(key);
      try {
        const out = await work(s);
        toast({ text: done(out.result), href: out.hash ? explorer.tx(out.hash) : undefined });
        void qc.invalidateQueries();
        return out;
      } catch (e) {
        toast({ text: explain(e, contract), error: true });
        return null;
      } finally {
        setBusy(null);
      }
    },
    [signer, connect, qc, toast],
  );

  const fundAccount = () =>
    run(
      "fund",
      async (s) => {
        const exists = () =>
          horizon.loadAccount(s.address).then(
            () => true,
            () => false,
          );
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            const res = await fetch(`${network.friendbotUrl}/?addr=${encodeURIComponent(s.address)}`);
            if (res.ok || (await exists())) return { hash: "", result: null };
          } catch (e) {
            if (!isNetworkError(e)) throw e;
            if (await exists()) return { hash: "", result: null };
          }
        }
        throw new Error("Friendbot did not fund the account. Try again in a minute.");
      },
      () => "Your testnet account is live with 10,000 test XLM.",
    );

  const addTrustlines = (missing: Asset[]) =>
    run(
      "trust",
      async (s) => ({
        hash: await sendClassic(s, missing.map((asset) => Operation.changeTrust({ asset }))),
        result: null,
      }),
      () => `Your wallet now trusts ${missing.map((a) => a.code).join(" and ")}.`,
    );

  const claimShares = () =>
    run(
      "faucet",
      async (s) => submit(() => clients(s, deployment).desk.faucet({ holder: s.address })),
      () => "The transfer agent approved you and sent 1,000 demo fund shares.",
      "desk",
    );

  const buyUsdc = () =>
    run(
      "usdc",
      async (s) => {
        const paths = await horizon
          .strictSendPaths(Asset.native(), String(USDC_SWAP_XLM), [USDC])
          .call();
        const best = paths.records[0];
        if (!best) throw new Error("The testnet DEX has no XLM to USDC route right now.");
        const destMin = (Number(best.destination_amount) * 0.97).toFixed(7);
        const hash = await sendClassic(s, [
          Operation.pathPaymentStrictSend({
            sendAsset: Asset.native(),
            sendAmount: String(USDC_SWAP_XLM),
            destination: s.address,
            destAsset: USDC,
            destMin,
            path: best.path.map((p) =>
              p.asset_type === "native" ? Asset.native() : new Asset(p.asset_code!, p.asset_issuer!),
            ),
          }),
        ]);
        return { hash, result: best.destination_amount };
      },
      (amount) => `Swapped ${USDC_SWAP_XLM} test XLM for about ${Number(amount).toFixed(2)} USDC on the Stellar DEX.`,
    );

  const exit = (shares: bigint, minOut: bigint) =>
    run(
      "exit",
      async (s) => submit(() => clients(s, deployment).pool.exit({ holder: s.address, shares, min_out: minOut })),
      () => "Escaped. USDC is in your wallet.",
    );

  const deposit = (assets: bigint, minShares: bigint) =>
    run(
      "deposit",
      async (s) => submit(() => clients(s, deployment).pool.deposit({ lender: s.address, assets, min_shares: minShares })),
      () => "You are fuelling the pool.",
    );

  const withdraw = (shares: bigint, minAssets: bigint) =>
    run(
      "withdraw",
      async (s) => submit(() => clients(s, deployment).pool.withdraw({ lender: s.address, shares, min_assets: minAssets })),
      () => "Withdrawn to your wallet.",
    );

  const crank = () =>
    run(
      "crank",
      async (s) => submit(() => clients(s, deployment).pool.crank()),
      (r) =>
        r.settled > 0
          ? `Splashdown: collected ${r.settled} ticket${r.settled > 1 ? "s" : ""} from the issuer desk.`
          : r.submitted_ticket > 0n
            ? `Re-entry: ticket #${r.submitted_ticket} handed to the issuer desk.`
            : "Cranked. Nothing was due yet.",
    );

  return {
    busy,
    fundAccount,
    addTrustlines,
    claimShares,
    buyUsdc,
    exit,
    deposit,
    withdraw,
    crank,
    assets: { FUND, USDC },
    fundCode: deployment.fund.code,
  };
}
