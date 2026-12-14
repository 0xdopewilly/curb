// A line-for-line port of contracts/pool/src/pricing.rs, in BigInt, so the
// app shows exactly what the contract will pay before you sign.

export const BPS = 10_000n;
export const PPM = 1_000_000n;

export interface FeeCurve {
  base_bps: number;
  slope_bps: number;
}

export interface ExitMath {
  gross: bigint;
  feePpm: bigint;
  fee: bigint;
  out: bigint;
  utilizationAfterBps: bigint;
}

const min = (a: bigint, b: bigint) => (a < b ? a : b);
const clamp = (v: bigint, lo: bigint, hi: bigint) => (v < lo ? lo : v > hi ? hi : v);

export function mulDivFloor(a: bigint, b: bigint, d: bigint): bigint {
  return (a * b) / d;
}

export function mulDivCeil(a: bigint, b: bigint, d: bigint): bigint {
  const p = a * b;
  return p % d === 0n ? p / d : p / d + 1n;
}

export function feePpm(curve: FeeCurve, utilizationBps: bigint): bigint {
  const u = clamp(utilizationBps, 0n, BPS);
  return BigInt(curve.base_bps) * 100n + mulDivCeil(BigInt(curve.slope_bps), u * u, PPM);
}

export function utilizationBps(illiquid: bigint, added: bigint, totalAssets: bigint): bigint {
  if (totalAssets <= 0n) return BPS;
  return min(mulDivCeil(illiquid + added, BPS, totalAssets), BPS);
}

export function exitMath(
  shares: bigint,
  nav: bigint,
  scale: bigint,
  illiquid: bigint,
  totalAssets: bigint,
  curve: FeeCurve,
): ExitMath {
  const gross = mulDivFloor(shares, nav, scale);
  const utilizationAfterBps = utilizationBps(illiquid, gross, totalAssets);
  const p = feePpm(curve, utilizationAfterBps);
  const fee = min(mulDivCeil(gross, p, PPM), gross);
  return { gross, feePpm: p, fee, out: gross - fee, utilizationAfterBps };
}

export function sharesForDeposit(assets: bigint, supply: bigint, totalAssets: bigint): bigint {
  return mulDivFloor(assets, supply + 1n, totalAssets + 1n);
}

export function assetsForShares(shares: bigint, supply: bigint, totalAssets: bigint): bigint {
  return mulDivFloor(shares, totalAssets + 1n, supply + 1n);
}
