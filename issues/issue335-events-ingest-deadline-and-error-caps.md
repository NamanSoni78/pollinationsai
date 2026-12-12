# Issue 335 — `sendToTinybird` ingest fetch: no deadline, redirect following, unbounded error read; uncapped `errorMessage` persisted forever

- **Severity:** Medium–High (ingest-integrity/availability on the highest-volume analytics sink — realtime settlement blocking and event drops; unbounded worker-memory read; unbounded no-TTL persistence. Class precedent: issues 271/313/275)
- **Affected:** `shared/events.ts:32-75` (`sendToTinybird`), `gen.pollinations.ai/src/middleware/track.ts:1887` (`errorMessage` persistence), `gen.pollinations.ai/src/routes/realtime.ts:937` (awaited inside settlement)
- **Base commit:** `pollinations/pollinations` `main` @ `4378408`
- **Fix branch:** `solution335-events-ingest-deadline-and-error-caps` (`81fd2b48c`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/387

## Root Cause

`sendToTinybird` is the primary generation-event ingest (all modalities, MCP calls, sandbox leases, realtime sessions) and was the **only unhardened Tinybird ingest fetch left**:

```ts
const response = await fetch(tinybirdIngestUrl, {
    method: "POST",
    headers: { Authorization: `Bearer ${tinybirdIngestToken}`, ... },
    body,
});                                            // no signal, no redirect pinning
if (!response.ok) {
    log.error("Tinybird API error: status={status} error={error}", {
        status: response.status,
        error: await response.text(),          // unbounded read into worker memory
    });
}
```

1. **No deadline** — `routes/realtime.ts:937` **awaits** it inside `settleRealtimeSession`, so a stalled Tinybird connection blocks realtime session settlement; everywhere else (`track.ts:306`, `mcp.ts:199`, `e2b.ts:471`) it runs in `waitUntil` — a hang pins the worker and silently drops the event. The sibling `sendErrorEventToTinybird` in the same file already carries `signal: AbortSignal.timeout(5000)`.
2. **Redirect following on a credentialed POST** to an env-configured URL.
3. **Unbounded error-body read** (`await response.text()`) and OK bodies never cancelled (socket pinning).
4. **Companion persistence gap:** `track.ts:1887` persisted `errorMessage` (for `UpstreamError`, extracted from the **raw upstream body**, which a community publisher controls on failed, unbilled calls) with no cap into `generation_event_v2.error_message String` — a column with **no TTL** (the `error_event` sink caps the same field at 2000 chars via `MAX_ERROR_MESSAGE_LENGTH`).

## Safe Offline Verification (`$0` live spend)

- New `shared/events.test.ts` (registered in `shared/vitest.config.ts`): fetch deadline signal present + `redirect: "manual"` asserted on the init; unused success body **cancelled** (stream `cancel()` spy fires); small 401 body logged verbatim; 64 KiB error body → `"(unreadable error body)"` marker (never fully buffered). Shared suite **838/838**.
- New gen regression test: a 5000-char thrown error message persists capped at 2003 chars (`E×2000 + "..."`). Gen tracking suite **122/122**.
- `tsc --noEmit` deltas 0 (gen 25=25, shared 83=83).
- **Runtime discovery during verification:** Workers fetch **rejects `redirect: "error"`** at request time (`TypeError: Invalid redirect value, must be one of "follow" or "manual"`) — first observed as 53 suite failures, root-caused via the workerd error log. The fix therefore uses `"manual"` (opaque 3xx → non-ok → bounded error read, fail-closed). This same finding applies to upstream PR #22062's `envd.ts` — amended as issue 336.
- Bounty key unused; strictly offline.

## Fix

Port the sibling hardening to `sendToTinybird`: `AbortSignal.timeout(5000)`, `redirect: "manual"`, error body read bounded to 16 KiB via `readResponseText` (`shared/response-bytes.ts`, Content-Length pre-check + running cap) with a fail-closed marker, and `response.body?.cancel()` on success. `capErrorMessage` in `track.ts` mirrors the error_event sink's `MAX_ERROR_MESSAGE_LENGTH` (2000 + `"..."`).
