# Issue 243 — Missing Fetch Deadlines, Unbounded Reads, and Default Redirect Following with Bearer Auth in Shared MCP `coreUtils.js` / `models.js`

- **Severity:** Medium–High (hanging subrequests, isolate memory exhaustion, and redirect forwarding with caller Bearer token across `pollinations`, `ask-jev`, and `code-mode` MCP workers)
- **Affected:** `packages/mcp/src/utils/coreUtils.js:89-114, 181-194`, `packages/mcp/src/utils/models.js:14-23`, `apps/mcp/code-mode/worker.js:84-135`
- **Base commit:** `pollinations/pollinations` `main` @ `15c191d` (2026-12-12)
- **Fix branch:** `solution243-mcp-coreutils-deadlines-redirects-and-caps` (`28dc13a`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/266

## Root Cause

1. `fetchWithAuth` (`coreUtils.js`) and `fetchModels` (`models.js`) attach the caller's `Authorization: Bearer` header without setting `redirect: "manual"` or `signal: AbortSignal.timeout(...)`.
2. `fetchResponseWithAuth`, `fetchJsonWithAuth`, `requestMedia`, and `fetchModels` buffer responses via unbounded `.text()`/`.json()`, and `fetchModels` throws on `!response.ok` without cancelling `response.body`.
3. `runCode` in `apps/mcp/code-mode/worker.js` races `executor.execute` against a `setTimeout` deadline without propagating an `AbortController` signal to cancel in-flight upstream fetches on timeout.

## Impact

Stalled upstream responses hang Worker requests indefinitely (or keep background fetches running after `code-mode` times out), oversized upstream responses can OOM the 128 MB Cloudflare Worker isolate, and unexpected 3xx redirects are followed automatically instead of failing closed.

## Safe Offline Verification (`$0` live spend)

- `node --check apps/mcp/code-mode/worker.js` passed.
- Offline `node --test` directly importing `packages/mcp/src/utils/coreUtils.js` and `packages/mcp/src/utils/models.js` (`3/3` pass): verified `redirect: "manual"` + `AbortSignal` wiring with `302` rejection & body cancel, `readBoundedText` streaming early abort + cancel on oversized bodies, and `getModels` non-2xx body cancel + `context.signal` forwarding.

## Fix

- Add `readBoundedText(response, maxBytes, label)` in `packages/mcp/src/utils/coreUtils.js` with `Content-Length` pre-check and streaming cancellation.
- Default `redirect: "manual"` (rejecting 3xx after body cancel) and `signal: options.signal ?? context?.signal ?? AbortSignal.timeout(DEFAULT_UPSTREAM_TIMEOUT_MS)` in `fetchWithAuth`, and bound error/JSON reads.
- Route `fetchModels` in `packages/mcp/src/utils/models.js` through `fetchWithAuth`, cancelling non-2xx bodies and bounding JSON reads.
- Propagate an `AbortController` signal from `runCode` in `apps/mcp/code-mode/worker.js` and abort it on timeout and in `finally`.
