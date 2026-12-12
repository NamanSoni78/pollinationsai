# Issue 252: Unbounded SSE `pending` Buffer in `validatedSSEStream` and Unguarded Credentialed `fetch` in `systemOneClient`

- **Severity:** High (Worker Isolate OOM DoS & Credential-Leak Redirect / Hang in `gen.pollinations.ai`)
- **Component:** `gen.pollinations.ai/src/text/validatedSSEStream.ts`, `gen.pollinations.ai/src/text/systemOneClient.ts`
- **Base Commit:** `upstream/main` `4378408`
- **Fix Branch:** `solution252-text-sse-buffer-and-system-one-hardening` (`41ee3ea`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/275

## Root Cause
1. **Unbounded `pending` SSE buffer (`gen.pollinations.ai/src/text/validatedSSEStream.ts:14-40`):** `validatedSSEStream` appended every decoded chunk to `pending` without any upper bound when no SSE event delimiter (`\n\n`, `\r\n\r\n`, `\r\r`) arrived, allowing a rogue or broken upstream/community SSE stream to exhaust the shared Cloudflare Worker's 128 MiB isolate memory limit.
2. **Unguarded credentialed `fetch()` (`gen.pollinations.ai/src/text/systemOneClient.ts:481-509`):** `requestDecision()` sent `x-goog-api-key` / `api-key` / `Authorization: Bearer ${apiKey}` via `fetch()` with neither `redirect: "manual"` nor `AbortSignal.timeout`.

## Safe Offline Verification (Unit Test)
Verified strictly offline (`$0` live spend; no live endpoints probed) in Node 18 and added regression tests in `gen.pollinations.ai/test/text/validated-sse-and-system-one-hardening.test.ts`:
- Confirmed delimiter-less streams exceeding `maxEventChars` emit the error event and terminate cleanly.
- Confirmed valid SSE streams within the cap forward all events and call `validator.finish()`.
- Confirmed `systemOneClient.ts` sets `redirect: "manual"` and `AbortSignal.timeout(60_000)`.

## Remediation
- Added `MAX_SSE_EVENT_CHARS = 4 * 1024 * 1024` (with configurable optional `maxEventChars` parameter) to `validatedSSEStream()` and enforced it in both `transform()` and `flush()`.
- Added `redirect: "manual"` and `signal: AbortSignal.timeout(60_000)` to `requestDecision()` in `systemOneClient.ts`.
