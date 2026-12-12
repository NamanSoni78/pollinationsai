# Issue 312: Unauthenticated, Unthrottled Tinybird Ingest & Shared Billing Quota Exhaustion on `/api/analytics/*`

- **Severity:** High (Pre-Auth Shared Billing Quota Exhaustion & Unbounded D1 Session Lookups)
- **Base Commit:** `pollinations/pollinations@437840881`
- **Affected Files:**
  - `enter.pollinations.ai/src/index.ts` (`PUBLIC_D1_ROUTES`)
  - `enter.pollinations.ai/src/routes/product-analytics.ts` (`/page-view`, `/website-page-view`)
- **Fix Branch:** `solution312-enter-analytics-public-d1-rate-limit` (`5411b705c`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/354

## Root Cause
In `enter.pollinations.ai/src/index.ts:87`, global per-IP rate limiting is disabled across `/api/*` (`rateLimit({ byIp: false })`), leaving public unauthenticated routes protected only if listed in `PUBLIC_D1_ROUTES` (`index.ts:52-64`). Although `"/api/referral"` is listed specifically because it performs one Tinybird write per request from the quota shared with billing events, `"/api/analytics/"` (`POST /api/analytics/page-view` and `POST /api/analytics/website-page-view`) was omitted. Any unauthenticated client sending a matching `Origin` header could trigger unbounded `getSession()` calls and Tinybird `product_event` ingests without IP or route-level throttling.

## Offline Verification (Isolated Unit Tests, `$0` Live Spend)
Verified via `enter.pollinations.ai/test/analytics-public-rate-limit.test.ts` reading the live `PUBLIC_D1_ROUTES` list from `enter.pollinations.ai/src/index.ts`:
- **Before fix (RED):** 4 consecutive `POST /api/analytics/{page-view,website-page-view}` requests from one IP returned `[204, 204, 204, 204]` with `0` IP rate-limit checks and `4` Tinybird ingests.
- **After fix (GREEN):** Requests returned `[204, 204, 429, 429]` with `PUBLIC_ROUTE_IP_RATE_LIMITER` throttling requests 3–4 before reaching Tinybird (`1/1` passing).

## Fix Summary
- Added `"/api/analytics/"` to `PUBLIC_D1_ROUTES` in `enter.pollinations.ai/src/index.ts`.
- Added offline regression test in `enter.pollinations.ai/test/analytics-public-rate-limit.test.ts`.
