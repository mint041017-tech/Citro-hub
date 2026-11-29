//! Calendar helpers. Every user-visible date in Citro is Asia/Shanghai (UTC+8),
//! independent of the host timezone — same contract as the Node server's
//! `Date.now() + 8h` arithmetic.
//!
//! Implementation note: instead of constructing a `FixedOffset`, instants are
//! shifted by +8h and read as UTC. UTC+8 has no DST, so this is exact, and it
//! keeps every helper total (no `unwrap` on an offset that cannot be invalid).

use chrono::{DateTime, NaiveDate, NaiveDateTime, Utc};

pub const DAY_MS: i64 = 86_400_000;
const SHIFT_MS: i64 = 8 * 3_600_000;

/// Shanghai wall clock for an instant, expressed as a naive UTC value.
fn local_naive(timestamp_ms: i64) -> NaiveDateTime {
    DateTime::from_timestamp_millis(timestamp_ms.saturating_add(SHIFT_MS))
        .unwrap_or(DateTime::UNIX_EPOCH)
        .naive_utc()
}

pub fn now_ms() -> i64 {
    Utc::now().timestamp_millis()
}

/// `YYYY-MM-DD` for today in Shanghai.
pub fn day_str() -> String {
    day_str_of(now_ms())
}

pub fn day_str_of(timestamp_ms: i64) -> String {
    local_naive(timestamp_ms).format("%Y-%m-%d").to_string()
}

pub fn yesterday_str() -> String {
    day_str_of(now_ms() - DAY_MS)
}

pub fn next_day_str(date: &str) -> Option<String> {
    parse_day(date).map(|ms| day_str_of(ms + DAY_MS))
}

/// Epoch millis of `date` 00:00 Shanghai.
pub fn parse_day(date: &str) -> Option<i64> {
    let naive = NaiveDate::parse_from_str(date, "%Y-%m-%d")
        .ok()?
        .and_hms_opt(0, 0, 0)?;
    Some(naive.and_utc().timestamp_millis() - SHIFT_MS)
}

pub fn day_start_ms(date: &str) -> Option<i64> {
    parse_day(date)
}

pub fn valid_day(date: &str) -> bool {
    parse_day(date).is_some()
}
