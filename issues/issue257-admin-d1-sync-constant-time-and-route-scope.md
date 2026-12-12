# Issue #257: Non-Constant-Time `D1_EXPORT_TOKEN_SHA256` Comparison and Loose `endsWith("/trigger-d1-sync")` Scope

- **Severity**: Medium-High
- **Target**: `enter.pollinations.ai/src/routes/admin.ts`
- **Base Commit**: `4378408` (`origin/main`)
- **Fix Branch**: `solution257-admin-d1-sync-constant-time-and-route-scope` (`c745e74`)
- **PR**: https://github.com/NamanSoni78/pollinationsai/pull/272

## Root Cause
In `enter.pollinations.ai/src/routes/admin.ts`:
1. Line 46 compared `(await sha256(providedKey)) === exportTokenHash` using non-constant-time `===` instead of `secretEquals(...)` (which is already imported on line 5 and used for `PLN_ENTER_TOKEN`).
2. Line 45 authorized the low-privilege D1 export token whenever `c.req.path.endsWith("/trigger-d1-sync")` without checking `c.req.method === "POST"` or exact route path, allowing non-POST requests or any nested/parameterized admin path ending in `/trigger-d1-sync` to pass admin auth with the export token.

## Safe Offline Reproduction
Run an isolated `node --test` harness against the middleware in `enter.pollinations.ai/src/routes/admin.ts`:
- Before patch (RED): `exportTokenHash` bypassed `secretEquals`, and both `GET /api/admin/trigger-d1-sync` and `POST /api/admin/sites/trigger-d1-sync` were authorized by the export token.
- After patch (GREEN): Export token uses constant-time `secretEquals`, is rejected with `401` on non-POST and nested paths, and continues to authorize exact `POST /api/admin/trigger-d1-sync` (and `/trigger-d1-sync`).

## Fix
- Scoped `D1_EXPORT_TOKEN_SHA256` strictly to `c.req.method === "POST"` and exact `D1_SYNC_PATHS` (`/api/admin/trigger-d1-sync`, `/trigger-d1-sync`).
- Switched digest comparison to `await secretEquals(await sha256(providedKey), exportTokenHash.toLowerCase())`.
- Added regression tests in `enter.pollinations.ai/test/admin-auth.test.ts`.
