# Issue #264: App-Review `model-proxy.js` Unbounded Request Body OOM Before Auth/Quota Gate & Missing Upstream Timeout/Redirect Guards (`operations/app-management/ingestion/model-proxy.js`)

- **Severity:** Medium–High
- **Target:** `operations/app-management/ingestion/model-proxy.js`
- **Base Commit:** `upstream/main` @ `4378408`
- **Fix Branch:** `solution264-app-review-model-proxy-body-cap-and-fetch-guards` (`dec6963`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/293

## Root Cause

`operations/app-management/ingestion/model-proxy.js` is the host-side security boundary proxy protecting `POLLINATIONS_API_KEY` from a potentially prompt-injected review agent running inside the Docker container:

1. **Unbounded body buffering before method/path/quota gating:** The handler executed `for await (const chunk of req) chunks.push(chunk)` *before* checking `req.method !== "POST"`, `pathname !== "/v1/messages"`, or `++requests > MAX_REQUESTS`, and without any byte limit. A prompt-injected container could OOM-kill the host proxy with an oversized payload even on disallowed routes or after exhausting the 60-request quota.
2. **Missing JSON plain-object validation:** `JSON.parse(Buffer.concat(chunks))` was spread directly (`{ ...JSON.parse(...), model: MODEL }`) without verifying the payload is a non-null plain object.
3. **Missing upstream fetch timeout and redirect pinning:** `fetch("https://gen.pollinations.ai/v1/messages", ...)` had no `AbortSignal.timeout(...)` and no `redirect: "error"`, allowing hung connections to stall the workflow job indefinitely or redirects to leak `Authorization: Bearer ${POLLINATIONS_API_KEY}`.

## Safe Offline Verification

- Ran `node --test operations/app-management/ingestion/model-proxy.test.js`: **4/4 passed** (`$0` live spend), including new regression tests verifying:
  - oversized request bodies (> 2 MiB) return `413` without calling upstream
  - invalid JSON, arrays, and `null` return `400` without calling upstream
  - `redirect: "error"` and an `AbortSignal` are passed to upstream `fetch`.

## Fix Summary

- Moved `req.method`, `pathname`, and `++requests > MAX_REQUESTS` validation ahead of reading `req`.
- Added `readBoundedBody(req, 2 * 1024 * 1024)` returning `413` and destroying oversized streams.
- Validated parsed JSON as a non-null plain object (`400` otherwise).
- Added `redirect: "error"` and `signal: AbortSignal.timeout(120_000)` to the upstream `fetch`.
