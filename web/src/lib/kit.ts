// Stellar Wallets Kit, loaded on demand: it carries every wallet module.
import { StellarWalletsKit } from "@creit.tech/stellar-wallets-kit/sdk";
import { defaultModules } from "@creit.tech/stellar-wallets-kit/modules/utils";
import { Networks } from "@creit.tech/stellar-wallets-kit/types";

export { StellarWalletsKit };

let started = false;

/** Starts the kit once, in Curb's colours, and hands it back. */
export function startKit(): typeof StellarWalletsKit {
  if (started) return StellarWalletsKit;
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
  return StellarWalletsKit;
}
