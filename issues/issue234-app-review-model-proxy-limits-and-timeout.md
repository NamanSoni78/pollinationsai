# Issue 234: Unbounded Request Buffering, Uncapped `max_tokens`, and Missing Upstream Timeout in App-Review `model-proxy.js`

- **Severity:** High
- **Affected Files:**
  - `operations/app-management/ingestion/model-proxy.js`
- **Fix Branch:** `solution234-app-review-model-proxy-limits-and-timeout` (`9268001`)
- **Base Commit:** `origin/main` (`4090ef7`)

## Root Cause
`model-proxy.js` buffered the entire incoming HTTP request body before checking `req.method` or `pathname`, imposed no maximum request size, forwarded caller-supplied `max_tokens` verbatim without an upper bound, and called `fetch("https://gen.pollinations.ai/v1/messages", ...)` without an `AbortSignal.timeout`.

## Impact
A prompt-injected review-agent container could OOM the host-side proxy process via an unbounded POST body (even on rejected paths), inflate per-review token spend with huge `max_tokens`, or hang proxy slots indefinitely on stalled upstream responses.

## Fix
1. Checked `req.method !== "POST" || pathname !== "/v1/messages"` before reading any body bytes.
2. Enforced a 1 MiB streaming cap (`MAX_BODY_BYTES = 1024 * 1024`), returning `413` with `connection: close` and calling `req.destroy()` immediately on overflow.
3. Validated the JSON body is a plain object, clamped `max_tokens` to `[1, 8192]`, and added `signal: AbortSignal.timeout(120_000)` to the upstream fetch.

## Offline Verification
- Executed `model-proxy.js` against an ephemeral localhost port in Node 24 (`test_234.mjs`):
  - **Before (RED):** 1.5 MiB body was buffered completely and hit JSON parse (`502`) instead of `413`; `max_tokens: 999999` and missing `AbortSignal` were forwarded verbatim.
  - **After (GREEN):** Disallowed paths return `403`, >1 MiB bodies return `413` without reaching upstream, `max_tokens` is clamped to `8192`, and upstream `fetch` receives an `AbortSignal`.
- **Live-probe spend:** `$0` (strictly offline).
