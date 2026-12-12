# Issue 322: Unbounded Isolate Heap Growth (OOM DoS) in `shared/d1-calls.ts` `queryIds` Cache Keyed on Raw Un-Normalized SQL

- **Severity:** High (Cloudflare Worker Isolate Memory Exhaustion / OOM DoS)
- **Base Commit:** `pollinations/pollinations@437840881`
- **Affected Files:** `shared/d1-calls.ts` (`queryIds`, `sentQueryIds`, `queryId()`)
- **Fix Branch:** `solution322-d1-calls-bounded-normalized-queryid-cache` (`48fd142`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/376

## Root Cause
In `shared/d1-calls.ts:79, 246-261`, `queryId()` keyed the module-level, isolate-scoped `queryIds` `Map` on the raw, un-normalized, untruncated `sql` string (`queryIds.get(sql)` / `queryIds.set(sql, id)`) instead of the normalized `shape`, and placed no size cap on `queryIds` or `sentQueryIds`. Dynamic queries with varying placeholder counts (`IN (?, ?, ...)`) or dynamic column subsets continuously appended distinct untruncated SQL strings into the isolate heap without eviction when `D1_CALL_TELEMETRY="on"`.

## Offline Verification (Isolated Unit Tests, `$0` Live Spend)
Verified via `shared/d1-calls.test.ts` with a mock `D1Database` inside `withD1Calls` (no live endpoints contacted):
- **Before fix (RED):** `queryIds` stored raw `sql` keys without normalization or size cap.
- **After fix (GREEN):** 1,500 variable-length `IN (?, ...)` arities collapse into `1` entry in `queryIds`, and 1,500 distinct SQL shapes are capped at `MAX_CACHED_QUERY_IDS` (`1024`) for both `queryIds` and `sentQueryIds` (`1/1` passing).

## Fix Summary
- Keyed `queryIds` on the normalized, 2,000-char-bounded `shape`.
- Enforced `MAX_CACHED_QUERY_IDS = 1024` bounds on both `queryIds` and `sentQueryIds` and exported read-only `getQueryIdCacheStats()`.
- Added offline regression test in `shared/d1-calls.test.ts`.
