# Issue 275: Unpinned Credentialed Tinybird Fetches (`referral`, `quest-leaderboard`) & Internal Service-Binding Path Traversal (`integrations`)

- **Severity:** High (Unpinned Credentialed Redirects, Unbounded JSON OOM & Internal Service-Binding Path Traversal)
- **Component:** `enter.pollinations.ai/src/routes/{referral,quest-leaderboard,integrations}.ts`
- **Base Commit:** `upstream/main` `4378408`
- **Fix Branch:** `solution275-enter-tinybird-and-integrations-hardening` (`c47474a`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/343

## Root Cause
1. `referral.ts` called Tinybird with `Authorization: Bearer ${TINYBIRD_INGEST_TOKEN}` without `redirect: "manual"`, `AbortSignal.timeout`, or `response.body?.cancel()`.
2. `quest-leaderboard.ts` called Tinybird without `redirect: "manual"`, parsed responses with unbounded `response.json()`, and did not cancel non-OK response bodies.
3. `integrations.ts` interpolated `encodeURIComponent(c.req.param("id"))` into `https://composio.internal/connections/...` without rejecting dot-segments (`..`/`.`) and omitted `AbortSignal.timeout` on `COMPOSIO_MCP.fetch`.

## Safe Offline Verification (Unit Test)
Verified strictly offline (`$0` live spend) in Node 18 and added regression tests in `enter.pollinations.ai/test/tinybird-and-integrations-hardening.test.ts`.

## Remediation
- Added `redirect: "manual"`, `AbortSignal.timeout(10_000)`, and `response.body?.cancel()` in `referral.ts`.
- Added `redirect: "manual"`, a `64 KiB` bounded stream reader, and non-OK body cancellation in `quest-leaderboard.ts`.
- Enforced `/^[a-zA-Z0-9_-]{1,128}$/` validation on `:id` (returning `400` on mismatch) and `AbortSignal.timeout(15_000)` on `COMPOSIO_MCP.fetch` in `integrations.ts`.
