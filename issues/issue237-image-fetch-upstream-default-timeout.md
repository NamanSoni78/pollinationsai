# Issue 237: Missing Default `AbortSignal.timeout` in Shared Image/Video `fetchUpstream` Helper

- **Severity:** Medium
- **Affected Files:**
  - `gen.pollinations.ai/src/image/utils/fetchUpstream.ts` (`fetchUpstream`)
- **Fix Branch:** `solution237-image-fetch-upstream-default-timeout` (`ab7ab81`)
- **Base Commit:** `origin/main` (`4090ef7`)

## Root Cause
`fetchUpstream()` passed caller `options` directly to `fetcher(url, init)` without supplying a default `AbortSignal.timeout`, leaving dozens of image/video model callers vulnerable to indefinite hangs when an upstream provider accepts a TCP connection and stalls.

## Impact
A stalled upstream provider connection can hold Cloudflare Worker isolates and durable generation slots open indefinitely until hard platform eviction, degrading availability and preventing clean 502/504 error reporting.

## Fix
Added `DEFAULT_UPSTREAM_TIMEOUT_MS = 120_000` in `gen.pollinations.ai/src/image/utils/fetchUpstream.ts` and defaulted `signal` to `init.signal ?? AbortSignal.timeout(DEFAULT_UPSTREAM_TIMEOUT_MS)` while preserving any caller-supplied `AbortSignal`.

## Offline Verification
- Bundled `fetchUpstream.ts` with `esbuild` and verified in Node 24 (`test_237.mjs`):
  - **Before (RED):** `fetchUpstream()` forwarded `signal: undefined` when omitted.
  - **After (GREEN):** `fetchUpstream()` supplies a default `AbortSignal` when omitted and preserves caller-supplied signals when provided.
- **Live-probe spend:** `$0` (strictly offline).

## Addendum — 2026-12-14 (round 170, session web-fabbafb3): bug still live upstream; first PR leg delivered (fork PR #426)

The original fix branch (`ab7ab81`, base `4090ef7`, 2026-11-18) never received a PR of any kind. Re-verified at upstream HEAD `f211b184ad`: `gen.pollinations.ai/src/image/utils/fetchUpstream.ts` contains zero `AbortSignal`/`timeout`/`signal` references — every image/video caller without its own deadline still hangs indefinitely on a stalled provider connection (the sibling landed guards elsewhere, but this shared helper is untouched).

**Re-delivery + first PR:** branch [`reland237-image-fetch-upstream-timeout`](https://github.com/NamanSoni78/pollinationsai/tree/reland237-image-fetch-upstream-timeout) (`217a46cffe`, off `upstream/main` `f211b184ad`) — fork PR [#426](https://github.com/NamanSoni78/pollinationsai/pull/426) (base `main`). **Verification:** `test/image/fetchUpstream.test.ts` 10/10 (2 new tests pin the default signal + caller-signal preservation; the existing health-probe assertion now expects a signal), `tsc --noEmit` clean, biome clean. Upstream PR creation 403 (token scope, re-tested); the reland branch doubles as the upstream-ready head.
