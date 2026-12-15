// The thin pair's arithmetic and the two markets' limits, mirrored from the
// contracts (contracts/demo-pair, contracts/demo-market) so the page can show
// what a trade would do before anyone makes it. Integer maths, rounded the
// way the contracts round.

export const BPS = 10_000n;
export const PRICE_SCALE = 10n ** 14n;

export interface Reserves {
  fund: bigint;
  usdc: bigint;
}

/** What a constant-product trade pays out, the fee taken from the amount in. */
export function pairOut(amountIn: bigint, reserveIn: bigint, reserveOut: bigint, feeBps: bigint): bigint {
  if (amountIn <= 0n) return 0n;
  const net = (amountIn * (BPS - feeBps)) / BPS;
  return (reserveOut * net) / (reserveIn + net);
}

/** USDC per share at these reserves, 14 decimals. */
export function spotOf(r: Reserves): bigint {
  return r.fund > 0n ? (r.usdc * PRICE_SCALE) / r.fund : 0n;
}

/** Largest loan `shares` support at `price`: value rounded down, then the factor. */
export function limitOf(shares: bigint, price: bigint, factorBps: bigint): bigint {
  return (((shares * price) / PRICE_SCALE) * factorBps) / BPS;
}

export interface Replay {
  /** Shares the trade buys from the pair. */
  bought: bigint;
  spotBefore: bigint;
  spotAfter: bigint;
  /** How many times the pair's price moved. */
  multiple: number;
  /** What the shares bought are worth at NAV. */
  worthAtNav: bigint;
  /** Loan the pair-priced market allows against them, after the trade. */
  pairLimit: bigint;
  /** Loan the Curb-priced market allows against them. */
  curbLimit: bigint;
}

/** The YieldBlox trade against the pair as it stands: buy with `usdcIn`, then borrow against what was bought. */
export function replay(r: Reserves, feeBps: bigint, nav: bigint, usdcIn: bigint, factorBps: bigint): Replay | null {
  const bought = pairOut(usdcIn, r.usdc, r.fund, feeBps);
  if (bought <= 0n || bought >= r.fund) return null;
  const spotBefore = spotOf(r);
  const spotAfter = spotOf({ fund: r.fund - bought, usdc: r.usdc + usdcIn });
  return {
    bought,
    spotBefore,
    spotAfter,
    multiple: Number(spotAfter) / Number(spotBefore),
    worthAtNav: (bought * nav) / PRICE_SCALE,
    pairLimit: limitOf(bought, spotAfter, factorBps),
    curbLimit: limitOf(bought, nav, factorBps),
  };
}

/** USDC to buy back exactly `out` shares (to put the pair back after a sale into it). */
export function usdcToBuy(r: Reserves, out: bigint, feeBps: bigint): bigint {
  if (out <= 0n || out >= r.fund) return 0n;
  const net = (r.usdc * out + (r.fund - out) - 1n) / (r.fund - out);
  return (net * BPS + (BPS - feeBps) - 1n) / (BPS - feeBps) + 1n;
}
