# Issue 321: Unbounded Full-Table D1 Scan & Sensitive Column Exposure on `GET /:id/fallback-candidates`

- **Severity:** High (D1 Rows-Read Amplification, Worker Isolate OOM DoS, and Unnecessary Cross-Tenant Secret Exposure in Memory)
- **Base Commit:** `pollinations/pollinations@437840881`
- **Affected Files:**
  - `enter.pollinations.ai/src/routes/community-endpoints.ts` (`GET /:id/fallback-candidates`)
  - `enter.pollinations.ai/src/routes/community-endpoints/fallbacks.ts` (`FallbackCandidateRow`, `fallbackTargetRejection`)
- **Fix Branch:** `solution321-fallback-candidates-bounded-query-projection` (`0eca7ca`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/375

## Root Cause
In `enter.pollinations.ai/src/routes/community-endpoints.ts:585-604`, `GET /:id/fallback-candidates` queried the entire `community_endpoint` table joined with `user` (`SELECT community_endpoint.*, user.github_username`) with no `WHERE` clause, no column projection, no `LIMIT`, and no per-account `limitAccountAction` throttling. Every request pulled all tenants' private models, prompt/code/endpoint agents, and bulky/sensitive columns (`encryptedBearerToken`, `description`, etc.) into Worker isolate memory before discarding non-eligible rows in JavaScript.

## Offline Verification (Isolated Unit Tests, `$0` Live Spend)
Verified via `enter.pollinations.ai/test/fallback-candidates-query-bounds.test.ts`:
- **Before fix (RED):** Handler lacked `limitAccountAction`, selected all `communityEndpoint` columns (`encryptedBearerToken` included), and had no `WHERE` filter or `LIMIT`.
- **After fix (GREEN):** Handler applies `limitAccountAction(c, "community-fallback-candidates", user.id)`, projects only the 8 columns needed by `fallbackTargetRejection`, filters `type = 'proxy'`, `githubUsername IS NOT NULL`, and `(ownerUserId = caller OR visibility = 'public' OR pendingVisibility = 'public')` in SQL with `.limit(500)`. All `2/2` tests pass.

## Fix Summary
- Narrowed `shouldConcealTarget` and `fallbackTargetRejection` to accept `FallbackCandidateRow` (8 projected columns).
- Replaced the unfiltered full-table scan in `GET /:id/fallback-candidates` with a projected, SQL-filtered, `.limit(500)` query and added `limitAccountAction`.
- Added offline regression tests in `enter.pollinations.ai/test/fallback-candidates-query-bounds.test.ts`.
