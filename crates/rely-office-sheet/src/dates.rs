// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0

//! Dates as spreadsheets count them: days since 30 December 1899, so 1 March 1900 is 61, as in
//! Excel's 1900 system after the day it wrongly counts as 29 February 1900. A workbook in the
//! 1904 system counts from 1 January 1904 instead: [`date_in`] and [`serial_in`] read and make
//! the serials of either.

use rely_office_core::DateSystem;

/// The serial of a calendar date, or `None` before 0 January 1900 or past 9999. Before March
/// 1900 the serials are Excel's, which counts a 29 February 1900 that never was: 1 January
/// 1900 is 1, 28 February 59 and the day after it 60.
#[must_use]
pub fn serial_from_date(year: i64, month: i64, day: i64) -> Option<f64> {
    // Months past 12 and days past the month roll over, as DATE does.
    let total_months = year * 12 + (month - 1);
    let year = total_months.div_euclid(12);
    let month = total_months.rem_euclid(12) + 1;
    let first = days_from_civil(year, month, 1);
    // The serial of the month's first day: one more from March 1900 on, past the day Excel
    // adds.
    let origin = if (year, month) >= (1900, 3) {
        days_from_civil(1899, 12, 30)
    } else {
        days_from_civil(1899, 12, 31)
    };
    let days = first - origin + (day - 1);
    #[allow(clippy::cast_precision_loss)]
    let serial = days as f64;
    (0.0..=2_958_465.0).contains(&serial).then_some(serial)
}

/// The calendar date of a serial: year, month, day. Serial 0 is 0 January 1900 and 60 is
/// Excel's 29 February 1900.
#[must_use]
pub fn date_from_serial(serial: f64) -> Option<(i64, i64, i64)> {
    if !(0.0..2_958_466.0).contains(&serial) {
        return None;
    }
    #[allow(clippy::cast_possible_truncation)]
    let whole = serial.floor() as i64;
    Some(match whole {
        0 => (1900, 1, 0),
        60 => (1900, 2, 29),
        1..60 => civil_from_days(whole + days_from_civil(1899, 12, 31)),
        _ => civil_from_days(whole + days_from_civil(1899, 12, 30)),
    })
}

/// The calendar date of a serial counted in `dates`; the 1904 system has no day before
/// 1 January 1904.
pub(crate) fn date_in(dates: DateSystem, serial: f64) -> Option<(i64, i64, i64)> {
    if dates.is_1904() && serial < 0.0 {
        return None;
    }
    date_from_serial(dates.to_1900(serial))
}

/// The calendar date of a serial counted in `dates`, as a cell shows it and a file stores it:
/// unlike [`date_in`], a negative 1904 serial is a day before 1904, down to 0 January 1900, as
/// an ods whose null date is 1904 can hold one.
pub(crate) fn stored_date_in(dates: DateSystem, serial: f64) -> Option<(i64, i64, i64)> {
    date_from_serial(dates.to_1900(serial))
}

/// The serial of a calendar date counted in `dates`, as a file stores it: negative for a day
/// before 1904 in the 1904 system, down to 0 January 1900.
pub(crate) fn stored_serial_in(dates: DateSystem, year: i64, month: i64, day: i64) -> Option<f64> {
    serial_from_date(year, month, day).map(|serial| dates.from_1900(serial))
}

/// The serial of a calendar date counted in `dates`, rolling over as [`serial_from_date`] does.
pub(crate) fn serial_in(dates: DateSystem, year: i64, month: i64, day: i64) -> Option<f64> {
    let serial = dates.from_1900(serial_from_date(year, month, day)?);
    (serial >= 0.0).then_some(serial)
}

/// A date typed as text: `27/10/2026` day first, as written in Italy, or `2026-10-27`, with an
/// optional time after a space.
pub(crate) fn parse_date(text: &str) -> Option<f64> {
    let (date, time) = text.split_once(' ').unwrap_or((text, ""));
    let parts: Vec<i64> = date
        .split(['/', '-', '.'])
        .map(|part| part.trim().parse().ok())
        .collect::<Option<Vec<_>>>()?;
    let [first, second, third] = parts.as_slice() else {
        return None;
    };
    let (year, month, day) = if *first > 31 {
        (*first, *second, *third)
    } else {
        let year = if *third < 100 { third + 2000 } else { *third };
        (year, *second, *first)
    };
    if !(1..=12).contains(&month) || !(1..=31).contains(&day) {
        return None;
    }
    let serial = serial_from_date(year, month, day)?;
    let time = if time.trim().is_empty() {
        0.0
    } else {
        parse_time(time)?
    };
    Some(serial + time)
}

/// A time typed as text: `14:30`, `14:30:15`, or on the 12-hour clock `6:00 PM` and `6 PM`,
/// as a fraction of a day.
pub(crate) fn parse_time(text: &str) -> Option<f64> {
    let text = text.trim();
    let upper = text.to_ascii_uppercase();
    let (clock, afternoon) = match upper
        .strip_suffix("AM")
        .map(|clock| (clock, false))
        .or_else(|| upper.strip_suffix("PM").map(|clock| (clock, true)))
    {
        Some((clock, afternoon)) => (clock.trim_end(), Some(afternoon)),
        None => (upper.as_str(), None),
    };
    let parts: Vec<f64> = clock
        .split(':')
        .map(|part| part.trim().parse().ok())
        .collect::<Option<Vec<_>>>()?;
    let (hours, minutes, seconds) = match (parts.as_slice(), afternoon) {
        ([hours], Some(_)) => (*hours, 0.0, 0.0),
        ([hours, minutes], _) => (*hours, *minutes, 0.0),
        ([hours, minutes, seconds], _) => (*hours, *minutes, *seconds),
        _ => return None,
    };
    let hours = match afternoon {
        None => hours,
        // 12 AM is midnight and 12 PM noon.
        Some(_) if !(1.0..=12.0).contains(&hours) => return None,
        Some(afternoon) => hours % 12.0 + if afternoon { 12.0 } else { 0.0 },
    };
    if !(0.0..24.0).contains(&hours)
        || !(0.0..60.0).contains(&minutes)
        || !(0.0..60.0).contains(&seconds)
    {
        return None;
    }
    Some((hours * 3_600.0 + minutes * 60.0 + seconds) / 86_400.0)
}

/// Days since 1 January 1970 of a proleptic Gregorian date (Howard Hinnant's algorithm).
fn days_from_civil(year: i64, month: i64, day: i64) -> i64 {
    let year = if month <= 2 { year - 1 } else { year };
    let era = year.div_euclid(400);
    let year_of_era = year - era * 400;
    let month_index = (month + 9) % 12;
    let day_of_year = (153 * month_index + 2) / 5 + day - 1;
    let day_of_era = year_of_era * 365 + year_of_era / 4 - year_of_era / 100 + day_of_year;
    era * 146_097 + day_of_era - 719_468
}

fn civil_from_days(days: i64) -> (i64, i64, i64) {
    let days = days + 719_468;
    let era = days.div_euclid(146_097);
    let day_of_era = days - era * 146_097;
    let year_of_era =
        (day_of_era - day_of_era / 1_460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let month_index = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * month_index + 2) / 5 + 1;
    let month = if month_index < 10 {
        month_index + 3
    } else {
        month_index - 9
    };
    let year = year_of_era + era * 400 + i64::from(month <= 2);
    (year, month, day)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_days_as_excel_does() {
        assert_eq!(serial_from_date(1900, 3, 1), Some(61.0));
        assert_eq!(serial_from_date(2026, 10, 27), Some(46_322.0));
        assert_eq!(serial_from_date(2024, 13, 1), serial_from_date(2025, 1, 1));
        assert_eq!(serial_from_date(2024, 3, 0), serial_from_date(2024, 2, 29));
        assert_eq!(serial_from_date(10_000, 1, 1), None);
        assert_eq!(date_from_serial(46_322.75), Some((2026, 10, 27)));
        assert_eq!(date_from_serial(61.0), Some((1900, 3, 1)));
        assert_eq!(date_from_serial(-1.0), None);
    }

    #[test]
    fn counts_the_days_before_march_1900_as_excel_does() {
        assert_eq!(serial_from_date(1900, 1, 1), Some(1.0));
        assert_eq!(serial_from_date(1900, 1, 0), Some(0.0));
        assert_eq!(serial_from_date(1900, 2, 28), Some(59.0));
        assert_eq!(serial_from_date(1900, 2, 29), Some(60.0));
        assert_eq!(serial_from_date(1900, 3, 0), Some(60.0));
        assert_eq!(serial_from_date(1899, 12, 30), None);
        assert_eq!(date_from_serial(0.0), Some((1900, 1, 0)));
        assert_eq!(date_from_serial(1.0), Some((1900, 1, 1)));
        assert_eq!(date_from_serial(10.0), Some((1900, 1, 10)));
        assert_eq!(date_from_serial(59.0), Some((1900, 2, 28)));
        assert_eq!(date_from_serial(60.0), Some((1900, 2, 29)));
    }

    #[test]
    fn counts_from_1904_in_the_1904_system() {
        let dates = DateSystem::Excel1904;
        assert_eq!(serial_in(dates, 1904, 1, 1), Some(0.0));
        assert_eq!(serial_in(dates, 2026, 10, 27), Some(46_322.0 - 1_462.0));
        assert_eq!(serial_in(dates, 1903, 12, 31), None);
        assert_eq!(date_in(dates, 0.0), Some((1904, 1, 1)));
        assert_eq!(date_in(dates, 44_860.5), Some((2026, 10, 27)));
        assert_eq!(date_in(dates, -1.0), None);
        assert_eq!(stored_date_in(dates, -1.0), Some((1903, 12, 31)));
        assert_eq!(stored_serial_in(dates, 1903, 12, 31), Some(-1.0));
        assert_eq!(stored_date_in(dates, -1_463.0), None);
        let plain = DateSystem::Excel1900;
        assert_eq!(serial_in(plain, 2026, 10, 27), Some(46_322.0));
        assert_eq!(date_in(plain, 46_322.0), Some((2026, 10, 27)));
    }

    #[test]
    fn reads_times_on_the_12_hour_clock() {
        assert_eq!(parse_time("6:00 PM"), Some(0.75));
        assert_eq!(parse_time("6 pm"), Some(0.75));
        assert_eq!(parse_time("12:00 AM"), Some(0.0));
        assert_eq!(parse_time("12:30 PM"), Some(0.520_833_333_333_333_4));
        assert_eq!(parse_time("13:00 PM"), None);
        assert_eq!(parse_time("18:00"), Some(0.75));
        assert_eq!(parse_date("2011-08-22 6:00 AM"), Some(40_777.25));
    }
}
