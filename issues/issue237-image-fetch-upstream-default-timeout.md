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
