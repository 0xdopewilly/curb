//! The pool's arithmetic, kept free of storage so it can be tested (and
//! property-tested) on its own.
//!
//! Units: token amounts have 7 decimals, NAV has the feed's decimals
//! (`scale = 10^decimals`), utilization is in basis points and fees in parts
//! per million.

use curb_interfaces::math::{mul_div_ceil, mul_div_floor};
use soroban_sdk::contracttype;

pub const BPS: i128 = 10_000;
pub const PPM: i128 = 1_000_000;

/// Exit fee as a function of utilization `u` (0 to 1):
/// `fee_bps = base_bps + slope_bps * u^2`.
///
/// The quadratic keeps exits cheap while the pool is liquid and makes the
/// last dollars of liquidity expensive, which is when lenders are taking the
/// most risk and when new lenders should be paid to arrive.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct FeeCurve {
    pub base_bps: u32,
    pub slope_bps: u32,
}

/// Outcome of pricing one exit.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ExitMath {
    /// Shares valued at NAV.
    pub gross: i128,
    pub fee_ppm: i128,
    pub fee: i128,
    /// What the holder receives: `gross - fee`.
    pub out: i128,
    pub utilization_after_bps: i128,
}

/// Fee in parts per million at utilization `utilization_bps`, rounded up.
pub fn fee_ppm(curve: &FeeCurve, utilization_bps: i128) -> i128 {
    let u = utilization_bps.clamp(0, BPS);
    // slope_bps * 100 ppm/bps * (u / 10^4)^2  ==  slope_bps * u^2 / 10^6
    let variable = mul_div_ceil(i128::from(curve.slope_bps), u * u, PPM).unwrap_or(0);
    i128::from(curve.base_bps) * 100 + variable
}

/// Utilization after the pool takes on `added` more illiquid value:
/// the share of its assets tied up in fund shares and pending redemptions.
/// Rounded up, capped at 100%.
pub fn utilization_bps(illiquid: i128, added: i128, total_assets: i128) -> Option<i128> {
    if total_assets <= 0 {
        return Some(BPS);
    }
    let after = illiquid.checked_add(added)?;
    Some(mul_div_ceil(after, BPS, total_assets)?.min(BPS))
}

/// Prices an exit of `shares` at `nav`. Gross value is rounded down and the
/// fee up, so every rounding error lands in the pool's favour.
pub fn exit_math(
    shares: i128,
    nav: i128,
    scale: i128,
    illiquid: i128,
    total_assets: i128,
    curve: &FeeCurve,
) -> Option<ExitMath> {
    let gross = mul_div_floor(shares, nav, scale)?;
    let utilization_after_bps = utilization_bps(illiquid, gross, total_assets)?;
    let fee_ppm = fee_ppm(curve, utilization_after_bps);
    let fee = mul_div_ceil(gross, fee_ppm, PPM)?.min(gross);
    Some(ExitMath {
        gross,
        fee_ppm,
        fee,
        out: gross - fee,
        utilization_after_bps,
    })
}

/// Lender shares minted for a deposit of `assets`, rounded down. The `+ 1`
/// terms are a virtual share and a virtual unit of assets: they make the
/// first deposit mint 1:1 and blunt share-price inflation by donation.
pub fn shares_for_deposit(assets: i128, supply: i128, total_assets: i128) -> Option<i128> {
    mul_div_floor(assets, supply.checked_add(1)?, total_assets.checked_add(1)?)
}

/// USDC paid for burning `shares` lender shares, rounded down.
pub fn assets_for_shares(shares: i128, supply: i128, total_assets: i128) -> Option<i128> {
    mul_div_floor(shares, total_assets.checked_add(1)?, supply.checked_add(1)?)
}

/// Value of fund shares at NAV, rounded down.
pub fn value_at_nav(shares: i128, nav: i128, scale: i128) -> Option<i128> {
    mul_div_floor(shares, nav, scale)
}

/// Size of a NAV move in basis points, rounded up.
pub fn move_bps(prev: i128, next: i128) -> Option<i128> {
    mul_div_ceil((next - prev).abs(), BPS, prev)
}
