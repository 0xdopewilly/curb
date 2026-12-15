//! Checked fixed-point helpers. Every function returns `None` on overflow or
//! a zero divisor, so each contract can map it to its own error.

/// `a * b / d`, rounded down. Operands are expected to be non-negative.
pub fn mul_div_floor(a: i128, b: i128, d: i128) -> Option<i128> {
    if d <= 0 || a < 0 || b < 0 {
        return None;
    }
    a.checked_mul(b)?.checked_div(d)
}

/// `a * b / d`, rounded up. Operands are expected to be non-negative.
pub fn mul_div_ceil(a: i128, b: i128, d: i128) -> Option<i128> {
    if d <= 0 || a < 0 || b < 0 {
        return None;
    }
    let p = a.checked_mul(b)?;
    let q = p / d;
    if p % d == 0 {
        Some(q)
    } else {
        q.checked_add(1)
    }
}

/// `10^decimals`, the scale of a fixed-point number.
pub fn scale(decimals: u32) -> Option<i128> {
    10_i128.checked_pow(decimals)
}

#[cfg(test)]
mod test {
    use super::*;

    #[test]
    fn rounding_directions() {
        assert_eq!(mul_div_floor(7, 3, 2), Some(10));
        assert_eq!(mul_div_ceil(7, 3, 2), Some(11));
        assert_eq!(mul_div_ceil(6, 3, 2), Some(9));
        assert_eq!(mul_div_floor(0, 3, 2), Some(0));
        assert_eq!(mul_div_floor(3, 0, 2), Some(0));
        assert_eq!(mul_div_ceil(0, 3, 2), Some(0));
        assert_eq!(mul_div_ceil(3, 0, 2), Some(0));
    }

    #[test]
    fn rejects_bad_input() {
        assert_eq!(mul_div_floor(1, 1, 0), None);
        assert_eq!(mul_div_floor(-1, 1, 1), None);
        assert_eq!(mul_div_floor(1, -1, 1), None);
        assert_eq!(mul_div_floor(1, 1, -1), None);
        assert_eq!(mul_div_ceil(-1, 1, 1), None);
        assert_eq!(mul_div_ceil(1, -1, 1), None);
        assert_eq!(mul_div_ceil(1, 1, 0), None);
        assert_eq!(mul_div_ceil(i128::MAX, 2, 1), None);
        assert_eq!(scale(40), None);
        assert_eq!(scale(14), Some(100_000_000_000_000));
    }
}
