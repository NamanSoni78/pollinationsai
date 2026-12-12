# Issue 259: Unbounded `res.text()` read on untrusted community model probes can OOM-crash `infra-watch` `Watch` Durable Object

- **Severity:** High (DoS / OOM crash of singleton monitoring Durable Object + backoff bypass)
- **Base:** `upstream/main` (`437840881`)
- **Fix Branch:** `solution259-infra-watch-bounded-probe-reads` (`9071913f0`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/294

## Root Cause
In `operations/monitoring/infra-watch/src/probes.js`, `probe()` buffered the entire HTTP response body from untrusted public community model endpoints into a single JS string via `await res.text()` with no byte limit, running up to `PROBE_POOL = 4` probes concurrently inside the singleton `Watch` Durable Object (128 MB memory limit). Because `recordProbe()` only runs after `probe()` resolves, an OOM crash also prevents the offending model's failure backoff from ever incrementing.

## Safe Offline Reproduction
Mock `fetch` returning a `200 OK` `ReadableStream` producing 40 x 16 KiB chunks (640 KiB) for a text probe:
- **Before fix (RED):** `probe()` consumed all 40 chunks (`cancelled: false`), buffering the entire response in memory.
- **After fix (GREEN):** `probe()` cancels the stream as soon as `MAX_TEXT_PROBE_BYTES` (256 KiB) is exceeded and returns `{ ok: false, status: "PROTOCOL", protocolError: "stream exceeded size limit" }`.

## Fix
- Added `readBoundedText(res, maxBytes)` in `operations/monitoring/infra-watch/src/probes.js` enforcing `MAX_TEXT_PROBE_BYTES = 256 * 1024` and `MAX_IMAGE_PROBE_BYTES = 16 * 1024 * 1024`, cancelling streams on overflow or `!res.ok`.
- Added offline regression tests in `operations/monitoring/infra-watch/src/probes.test.js` (`node --experimental-global-webcrypto --test src/probes.test.js` — 20/20 passed).
