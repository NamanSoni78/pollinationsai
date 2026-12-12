# Issue #265: Unbounded Error Reads, Missing Timeouts/Manual Redirects, and Socket Leaks in Tinybird Analytics Fetches

- **Severity**: Medium-High (Worker Memory & Connection Exhaustion)
- **Target**: `enter.pollinations.ai/src/services/tinybird.ts`, `enter.pollinations.ai/src/routes/referral.ts`, `enter.pollinations.ai/src/utils/product-analytics.ts`
- **Base Commit**: `4378408` (`origin/main`)
- **Fix Branch**: `solution265-enter-tinybird-analytics-fetch-timeouts-and-drain` (`c3b19bc`)
- **PR**: https://github.com/NamanSoni78/pollinationsai/pull/284

## Root Cause
1. `fetchTinybirdRows()` in `tinybird.ts` called `fetch()` with `Authorization: Bearer <token>` without `redirect: "manual"` or `AbortSignal.timeout(...)`, and on `!response.ok` buffered the entire upstream error body via unbounded `await response.text()` despite only logging 500 characters.
2. `trackReferral()` in `referral.ts` called `fetch()` without `redirect: "manual"` or `AbortSignal.timeout(...)` and never cancelled `response.body`.
3. `captureProductEvent()` in `product-analytics.ts` omitted `redirect: "manual"` and never cancelled `response.body`, leaking a subrequest socket on every product analytics event.

## Safe Offline Reproduction
Run an isolated `node --test` harness against `tinybird.ts`, `referral.ts`, and `product-analytics.ts`:
- Before patch (RED): All three lacked `redirect: "manual"`, `tinybird.ts` buffered oversized error streams without cancellation and lacked a timeout, and `referral.ts`/`product-analytics.ts` leaked unconsumed response bodies.
- After patch (GREEN): All three enforce `redirect: "manual"`, `AbortSignal.timeout(...)`, and stream/body cancellation (including exact-boundary cancellation in `readBoundedErrorText`).

## Fix
- Added `readBoundedErrorText(response, 4096)` (cancelling unread stream tails) + `redirect: "manual"` + `AbortSignal.timeout(15_000)` in `tinybird.ts`.
- Added `redirect: "manual"`, `AbortSignal.timeout(5_000)`, and `await response.body?.cancel()` in `referral.ts`.
- Added `redirect: "manual"` and `await response.body?.cancel()` in `product-analytics.ts`.
