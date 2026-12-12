# Issue 278: Missing fetch timeout and unbounded stream consumption in `operations/app-management/keepalive-screenshots.js`

- **Severity:** Medium–High (CI job hang / unbounded response drain)
- **Base:** `upstream/main` (`437840881`)
- **Fix Branch:** `solution278-app-management-keepalive-timeout-and-cap` (`a52d07b3f`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/308

## Root Cause
In `operations/app-management/keepalive-screenshots.js`, `fetchMedia()` was invoked without an `AbortSignal.timeout`, `consume(response)` drained `response.body` into a `WritableStream` with no byte limit, and `!response.ok` branches did not cancel unread response bodies.

## Safe Offline Reproduction
Pass a mock `fetchMedia` returning a `200 OK` `ReadableStream` emitting 40 x 1 MiB chunks:
- **Before fix (RED):** `options.signal` was `undefined`, and all 40 chunks were drained without cancellation (`cancelled: false`).
- **After fix (GREEN):** `options.signal` is an `AbortSignal` timeout, oversized streams are cancelled immediately past `maxBytes` (`MAX_SCREENSHOT_BYTES = 15 MiB`), and non-OK response streams are cancelled.

## Fix
- Added `AbortSignal.timeout(REQUEST_TIMEOUT_MS)` (`15_000` ms), bounded `consume(response, maxBytes)`, and `!response.ok` body cancellation in `operations/app-management/keepalive-screenshots.js`.
- Added offline regression test in `operations/app-management/keepalive-screenshots.test.js` (`node --test` — 3/3 passed).
