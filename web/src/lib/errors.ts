// Contract errors, in words a holder can act on.

const POOL: Record<number, string> = {
  1: "Enter an amount above zero.",
  2: "The fund has not published a NAV yet.",
  3: "The NAV is too old to trade on. Exits resume with the next print.",
  4: "The NAV moved more than the guard allows. Exits resume once someone checks it.",
  5: "The pool is paused by its admin.",
  6: "The price moved while you were signing. Try again.",
  7: "The pool does not hold enough free USDC for that right now.",
  8: "That is too small to mint a pool share.",
  10: "That amount is too large.",
};

const DESK: Record<number, string> = {
  1: "The issuer's redemption window is closed.",
  2: "The fund has not published a NAV yet.",
  3: "The NAV is too old for the desk to strike on.",
  8: "Enter an amount above zero.",
  10: "Demo shares are once a day per wallet. Come back tomorrow.",
  11: "The demo faucet is off.",
};

export function explain(err: unknown, contract: "pool" | "desk" = "pool"): string {
  const text = err instanceof Error ? err.message : String(err);
  if (/reject|denied|declined|cancel/i.test(text)) return "You declined in your wallet.";
  const m = /Error\(Contract, #(\d+)\)/.exec(text);
  if (m) {
    const code = Number(m[1]);
    const known = (contract === "pool" ? POOL : DESK)[code];
    if (known) return known;
    if (code === 13) return "Your wallet is not approved to hold the fund token yet.";
    return `The contract refused (error ${code}).`;
  }
  if (/account not found|op_no_source_account|tx_no_source_account/i.test(text))
    return "Your testnet account is not active yet. Activate it in the flight plan first.";
  if (/trustline|op_no_trust/i.test(text)) return "Your wallet needs a trustline for that asset first.";
  if (/underfunded|insufficient/i.test(text)) return "Not enough balance in your wallet.";
  if (/failed to fetch|fetch failed|load failed|err_network/i.test(text))
    return "The connection to Stellar dropped. Check your network and try again.";
  if (/timeout|network/i.test(text)) return "The network did not answer in time. Try again.";
  return text.length > 160 ? `${text.slice(0, 157)}…` : text;
}
