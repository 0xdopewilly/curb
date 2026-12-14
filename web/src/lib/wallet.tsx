import { StellarWalletsKit } from "@creit.tech/stellar-wallets-kit/sdk";
import { defaultModules } from "@creit.tech/stellar-wallets-kit/modules/utils";
import { Networks } from "@creit.tech/stellar-wallets-kit/types";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { network } from "../config";
import type { Signer } from "./stellar";

const STORAGE_KEY = "curb.wallet";

let started = false;
function startKit() {
  if (started) return;
  started = true;
  StellarWalletsKit.init({
    modules: defaultModules(),
    network: Networks.TESTNET,
    theme: {
      background: "#0b0b0e",
      "background-secondary": "#15151b",
      "foreground-strong": "#ecebf2",
      foreground: "#c4c2d0",
      "foreground-secondary": "#8f8ca3",
      primary: "#fdda24",
      "primary-foreground": "#0b0b0b",
      transparent: "rgba(0,0,0,0)",
      lighter: "#1d1d25",
      light: "#24242e",
      "light-gray": "#3a3a46",
      gray: "#8f8ca3",
      danger: "#ff5a1f",
      border: "rgba(255,255,255,0.12)",
      shadow: "0 30px 80px rgba(0,0,0,0.6)",
      "border-radius": "20px",
      "font-family": "'IBM Plex Sans', 'Helvetica Neue', Arial, sans-serif",
    },
  });
}

interface WalletState {
  address: string | null;
  signer: Signer | null;
  connect: () => Promise<string | null>;
  disconnect: () => Promise<void>;
}

const WalletContext = createContext<WalletState | null>(null);

export function WalletProvider({ children }: { children: ReactNode }) {
  const [address, setAddress] = useState<string | null>(null);

  useEffect(() => {
    startKit();
    const saved = localStorage.getItem(STORAGE_KEY);
    if (!saved) return;
    try {
      const { walletId, address: a } = JSON.parse(saved) as { walletId: string; address: string };
      StellarWalletsKit.setWallet(walletId);
      setAddress(a);
    } catch {
      localStorage.removeItem(STORAGE_KEY);
    }
  }, []);

  const connect = useCallback(async () => {
    startKit();
    try {
      const { address: a } = await StellarWalletsKit.authModal();
      const walletId = StellarWalletsKit.selectedModule.productId;
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ walletId, address: a }));
      setAddress(a);
      return a;
    } catch {
      return null; // closed the modal
    }
  }, []);

  const disconnect = useCallback(async () => {
    localStorage.removeItem(STORAGE_KEY);
    setAddress(null);
    try {
      await StellarWalletsKit.disconnect();
    } catch {
      /* nothing to tear down */
    }
  }, []);

  const signer = useMemo<Signer | null>(
    () =>
      address
        ? {
            address,
            signTransaction: (xdr, opts) =>
              StellarWalletsKit.signTransaction(xdr, {
                networkPassphrase: opts?.networkPassphrase ?? network.passphrase,
                address,
              }),
          }
        : null,
    [address],
  );

  const value = useMemo(() => ({ address, signer, connect, disconnect }), [address, signer, connect, disconnect]);
  return <WalletContext.Provider value={value}>{children}</WalletContext.Provider>;
}

export function useWallet(): WalletState {
  const ctx = useContext(WalletContext);
  if (!ctx) throw new Error("useWallet outside WalletProvider");
  return ctx;
}
