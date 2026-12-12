# Issue 292: Unbounded Timezone Transition Scan in `next_rrule_runs` (`skippedLocalDates`)

- **Severity:** High
- **Branch:** `solution292-rrule-skipped-dates-horizon-clamp`
- **Commit:** `d1c12d030`
- **Affected File:** `apps/mcp/calculators/tools/rrule.js` (`skippedLocalDates`, `evaluateRRule`)

## Summary
While `evaluateRRule` bounds its recurrence loop to `maxYear = startDate.year + MAX_HORIZON_YEARS` (400 years) and `untilCutoffDate`, it passed the unclamped `afterLocalDate` directly to `skippedLocalDates(startDate, afterLocalDate, timezone)`. Inputs spanning wide year ranges (e.g., `0001` to `9999`) forced `skippedLocalDates` to step through ~16,000+ DST transitions before evaluation even began.

## Defensive Fix
- Clamped `skippedScanEnd` to the earliest of `afterLocalDate`, `untilCutoffDate`, and the 400-year horizon end date.
- Added an early return when `toDate <= fromDate` and a defensive `MAX_TZ_TRANSITIONS = 2_000` iteration cap inside `skippedLocalDates`.

## Offline Verification
- Bundled `rrule.js` with `esbuild` and counted `getTimeZoneTransition("next")` invocations for `0001-01-01` -> `9999-12-31`:
  - **RED:** 16,254 transition lookups.
  - **GREEN:** 805 transition lookups (bounded to the 400-year horizon).
