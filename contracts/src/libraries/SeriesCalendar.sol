// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/// @title SeriesCalendar
/// @notice The dates of Principal and Yield series, by rule. A series matures at the end of a month: the first second of
///         the next month, 00:00:00 UTC on its first day, which is the very end of the month's last day. A month-end
///         that is also the end of a quarter (March, June, September, December) is a quarterly series.
///
///         At any moment the series that may exist are the next `MONTHS_AHEAD` month-ends and the next
///         `QUARTERS_AHEAD` quarter-ends after now (one series where the two meet). Nobody picks a date: anyone may
///         create a scheduled series once it is in that window, and no other date can be created at all.
///
///         Civil dates use Howard Hinnant's days-from-civil algorithm (proleptic Gregorian, UTC, no leap seconds).
library SeriesCalendar {
    uint256 internal constant DAY = 86_400;
    uint256 internal constant MONTHS_AHEAD = 3;
    uint256 internal constant QUARTERS_AHEAD = 4;
    /// @dev the most series a schedule can hold: three month-ends and four quarter-ends, before any meet
    uint256 internal constant MAX_SCHEDULED = MONTHS_AHEAD + QUARTERS_AHEAD;

    /// @notice Days since 1970-01-01 of a civil date (year at least 1970).
    function daysFromCivil(uint256 y, uint256 m, uint256 d) internal pure returns (uint256) {
        if (m <= 2) y -= 1;
        uint256 era = y / 400;
        uint256 yoe = y - era * 400;
        uint256 doy = (153 * (m > 2 ? m - 3 : m + 9) + 2) / 5 + d - 1;
        uint256 doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
        return era * 146_097 + doe - 719_468;
    }

    /// @notice The civil date of a unix timestamp (UTC).
    function civil(uint256 ts) internal pure returns (uint256 y, uint256 m, uint256 d) {
        uint256 z = ts / DAY + 719_468;
        uint256 era = z / 146_097;
        uint256 doe = z - era * 146_097;
        uint256 yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
        uint256 doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
        uint256 mp = (5 * doy + 2) / 153;
        d = doy - (153 * mp + 2) / 5 + 1;
        m = mp < 10 ? mp + 3 : mp - 9;
        y = yoe + era * 400 + (m <= 2 ? 1 : 0);
    }

    /// @notice 00:00:00 UTC on the first day of month `m` of year `y`.
    function monthStart(uint256 y, uint256 m) internal pure returns (uint256) {
        return daysFromCivil(y, m, 1) * DAY;
    }

    /// @notice Whether `ts` is the end of a month (00:00:00 UTC on the first day of the next one).
    function isMonthEnd(uint256 ts) internal pure returns (bool) {
        if (ts % DAY != 0) return false;
        (,, uint256 d) = civil(ts);
        return d == 1;
    }

    /// @notice Whether `ts` is the end of a quarter: the end of March, June, September or December.
    function isQuarterEnd(uint256 ts) internal pure returns (bool) {
        if (!isMonthEnd(ts)) return false;
        (, uint256 m,) = civil(ts);
        return m % 3 == 1;
    }

    /// @notice The `k`-th month-end strictly after `ts` (k from 1).
    function monthEndAfter(uint256 ts, uint256 k) internal pure returns (uint256) {
        (uint256 y, uint256 m,) = civil(ts);
        // the end of the current month is the start of the next one, always later than ts
        uint256 idx = y * 12 + (m - 1) + k;
        return monthStart(idx / 12, idx % 12 + 1);
    }

    /// @notice The `k`-th quarter-end strictly after `ts` (k from 1).
    function quarterEndAfter(uint256 ts, uint256 k) internal pure returns (uint256) {
        (uint256 y, uint256 m,) = civil(ts);
        // the quarter that holds ts starts in month q*3+1; its end is the start of the next quarter
        uint256 idx = y * 12 + ((m - 1) / 3) * 3 + 3 * k;
        return monthStart(idx / 12, idx % 12 + 1);
    }

    /// @notice Every maturity that may exist at `ts`, earliest first, each once.
    function schedule(uint256 ts) internal pure returns (uint256[] memory out) {
        uint256[] memory all = new uint256[](MAX_SCHEDULED);
        uint256 n;
        for (uint256 k = 1; k <= MONTHS_AHEAD; k++) all[n++] = monthEndAfter(ts, k);
        for (uint256 k = 1; k <= QUARTERS_AHEAD; k++) {
            uint256 q = quarterEndAfter(ts, k);
            bool seen;
            for (uint256 i; i < n; i++) seen = seen || all[i] == q;
            if (!seen) all[n++] = q;
        }
        // insertion sort: at most seven dates
        for (uint256 i = 1; i < n; i++) {
            uint256 v = all[i];
            uint256 j = i;
            while (j > 0 && all[j - 1] > v) {
                all[j] = all[j - 1];
                j--;
            }
            all[j] = v;
        }
        out = new uint256[](n);
        for (uint256 i; i < n; i++) out[i] = all[i];
    }

    /// @notice Whether `maturity` is in the schedule at `ts`.
    function isScheduled(uint256 maturity, uint256 ts) internal pure returns (bool) {
        if (maturity <= ts || !isMonthEnd(maturity)) return false;
        for (uint256 k = 1; k <= MONTHS_AHEAD; k++) if (monthEndAfter(ts, k) == maturity) return true;
        for (uint256 k = 1; k <= QUARTERS_AHEAD; k++) if (quarterEndAfter(ts, k) == maturity) return true;
        return false;
    }
}
