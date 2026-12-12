# Issue 311: Integrations Route Dot-Segment Path Traversal, Missing Body/Error Caps & Composio Timeout

- **Severity:** Medium–High
- **Affected Files:** `enter.pollinations.ai/src/routes/integrations.ts`
- **Fix Branch:** `solution311-integrations-id-validation-and-error-caps` (`b5c0742`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/348

## Root Cause
1. `DELETE /api/integrations/:id` interpolated unvalidated `c.req.param("id")` into `/connections/${encodeURIComponent(id)}`; dot-segments `.` and `..` survive `encodeURIComponent` unchanged and normalize `https://composio.internal/connections/..` to `DELETE https://composio.internal/`.
2. `POST /api/integrations` lacked a pre-parse `bodyLimit` before JSON parsing.
3. `composioRequest()` omitted an `AbortSignal.timeout`, and `forwardComposioResponse()` buffered unbounded non-2xx upstream JSON bodies without canceling `response.body` on parse failure or clamping invalid upstream HTTP statuses.

## Offline Verification
- `esbuild` transpile + `node --test` (`2/2` passing): verified dot-segment rejection, `bodyLimit`, `AbortSignal.timeout(15_000)`, and early abort + stream cancellation of oversized error bodies (`/usr/bin/bash` live spend).

## Fix
- Added `ConnectionIdParamSchema` rejecting `.` and `..`, `bodyLimit` (16 KiB) on `POST /`, `AbortSignal.timeout(15_000)` on `composioRequest()`, and bounded 8 KiB `readResponseText()` + `finally` body cancel + 4xx/5xx status clamping in `forwardComposioResponse()`.
