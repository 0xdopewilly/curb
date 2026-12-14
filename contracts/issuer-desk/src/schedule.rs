//! Redemption calendars. Pure functions of a timestamp, so they are easy to
//! test and the web app can mirror them exactly.

use curb_interfaces::Window;
use soroban_sdk::contracttype;

pub const DAY: i64 = 86_400;
const MAX_UTC_OFFSET: i64 = 14 * 3_600;

/// Business-day window, the way a US money-market fund takes redemptions:
/// Monday to Friday between two local times, settled the next business day
/// when the window opens. Holidays are not modelled.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct WeeklyWindow {
    /// Local time minus UTC, in seconds (US Eastern standard time is -18000).
    pub utc_offset_secs: i64,
    /// Seconds after local midnight the window opens.
    pub open_secs: u32,
    /// Seconds after local midnight the window closes.
    pub close_secs: u32,
}

/// A compressed clock for demos: a window of `open_secs` at the start of
/// every `period_secs`, each request settling `settle_secs` later.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RapidWindow {
    pub period_secs: u64,
    pub open_secs: u64,
    pub settle_secs: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Schedule {
    Weekly(WeeklyWindow),
    Rapid(RapidWindow),
}

impl Schedule {
    pub fn is_valid(&self) -> bool {
        match self {
            Schedule::Weekly(w) => {
                w.utc_offset_secs.abs() <= MAX_UTC_OFFSET
                    && w.open_secs < w.close_secs
                    && i64::from(w.close_secs) <= DAY
            }
            Schedule::Rapid(r) => {
                r.period_secs > 0 && r.open_secs > 0 && r.open_secs <= r.period_secs
            }
        }
    }

    /// The window open at `at`, or the next one to open after it.
    pub fn window(&self, at: u64) -> Window {
        match self {
            Schedule::Weekly(w) => {
                let (today, _) = w.local_day(at);
                let mut day = today;
                loop {
                    if is_business_day(day) {
                        let closes_at = w.at(day, w.close_secs);
                        if closes_at > at {
                            return Window {
                                opens_at: w.at(day, w.open_secs),
                                closes_at,
                            };
                        }
                    }
                    day += 1;
                }
            }
            Schedule::Rapid(r) => {
                let start = at - at % r.period_secs;
                let start = if at - start < r.open_secs {
                    start
                } else {
                    start + r.period_secs
                };
                Window {
                    opens_at: start,
                    closes_at: start + r.open_secs,
                }
            }
        }
    }

    pub fn is_open(&self, at: u64) -> bool {
        let w = self.window(at);
        w.opens_at <= at && at < w.closes_at
    }

    /// When cash for a request made at `at` is due: the next business day's
    /// open (T+1), or `settle_secs` later on a rapid clock.
    pub fn settles_at(&self, at: u64) -> u64 {
        match self {
            Schedule::Weekly(w) => {
                let (today, _) = w.local_day(at);
                let mut day = today + 1;
                while !is_business_day(day) {
                    day += 1;
                }
                w.at(day, w.open_secs)
            }
            Schedule::Rapid(r) => at + r.settle_secs,
        }
    }
}

impl WeeklyWindow {
    /// Local day number (days since 1970-01-01) and seconds into that day.
    fn local_day(&self, at: u64) -> (i64, i64) {
        let local = at as i64 + self.utc_offset_secs;
        (local.div_euclid(DAY), local.rem_euclid(DAY))
    }

    /// UTC timestamp of `secs` after local midnight on local day `day`.
    fn at(&self, day: i64, secs: u32) -> u64 {
        (day * DAY + i64::from(secs) - self.utc_offset_secs) as u64
    }
}

/// 1970-01-01 was a Thursday, so with Monday as 0 the weekday of day `d` is
/// `(d + 3) mod 7`.
fn is_business_day(day: i64) -> bool {
    (day + 3).rem_euclid(7) < 5
}
