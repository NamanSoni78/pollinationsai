# Issue 228: Dot-Segment Path Traversal in MCP Account Tools & Cross-Origin Bearer Forwarding in `getGenerationJob`

- **Severity:** High
- **Affected Files:**
  - `packages/mcp/src/services/accountService.js` (`siteName`, `sitePath`, `revokeKey`)
  - `packages/mcp/src/services/jobService.js` (`getGenerationJob`)
  - `packages/mcp/src/utils/coreUtils.js` (`assertSameApiOrigin`)
- **Fix Branch:** `solution228-mcp-account-path-traversal-and-job-origin` (`fffc15f`)
- **Base Commit:** `origin/main` (`c936d1f`)

## Root Cause
1. `accountService.js` accepted arbitrary strings for `siteName` and `revokeKey.id` and passed them through `encodeURIComponent()` into `new URL()`. Because `encodeURIComponent("..")` returns `".."` unchanged, `new URL()` normalizes dot segments, allowing `deploySite`, `deleteSite`, and `revokeKey` to traverse out of `/account/sites/` or `/account/keys/`.
2. `jobService.js` passed `job.result_url` directly to `fetchMediaLink(..., context)` (which attaches `Authorization: Bearer <apiKey>`) without verifying that `job.result_url` shares the `API_BASE_URL` origin, without `redirect: "manual"`, and without a request timeout.

## Impact
Prompt-injected or malformed MCP tool arguments could issue `PUT`/`DELETE` requests to unintended `/account` paths, and a tampered or redirected `job.result_url` could exfiltrate the caller's `Authorization: Bearer` API key to a third-party origin.

## Fix
1. Enforced strict regex validation on `siteName` (`/^[a-z][a-z0-9-]{1,30}[a-z0-9]$/` plus no `--`) and `revokeKey` `id` (`/^[A-Za-z0-9_-]+$/`) in both Zod schemas and runtime helper guards.
2. Added `assertSameApiOrigin()` in `packages/mcp/src/utils/coreUtils.js` and enforced it on `job.result_url` in `jobService.js` alongside `redirect: "manual"` and `signal: AbortSignal.timeout(30_000)`.

## Offline Verification
- Bundled `accountService.js` and `jobService.js` with `esbuild` and verified in Node 24 (`test_222.mjs`):
  - **Before (RED):** `deploySite.name` and `revokeKey.id` accepted `".."`, and `getGenerationJob` fetched cross-origin `result_url` with the caller's bearer token.
  - **After (GREEN):** Dot-segment and invalid names/IDs are rejected; cross-origin `result_url` is rejected before any `fetch` occurs; valid same-origin `result_url` fetches with `redirect: "manual"` and an `AbortSignal`.
- **Live-probe spend:** `$0` (strictly offline).
