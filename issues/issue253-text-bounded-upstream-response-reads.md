# Issue 253: Unbounded `response.text()` Reads on External & Community Text Endpoints (`genericOpenAIClient` & `responses/client`)

- **Severity:** High (Worker Isolate OOM DoS on `gen.pollinations.ai`)
- **Component:** `gen.pollinations.ai/src/text/boundedTextRead.ts`, `gen.pollinations.ai/src/text/genericOpenAIClient.ts`, `gen.pollinations.ai/src/text/responses/client.ts`
- **Base Commit:** `upstream/main` `4378408`
- **Fix Branch:** `solution253-text-bounded-upstream-response-reads` (`7f2bb77`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/276

## Root Cause
`communityEndpointFetch` clears its timeout as soon as response headers arrive. Both `genericOpenAIClient.ts` (`!response.ok` error path and non-streaming 2xx JSON path) and `responses/client.ts` (`!response.ok` error path and non-streaming SSE path) called unbounded `await response.text()`, allowing a malicious or misconfigured external/community endpoint to return headers immediately and stream >128 MiB into shared Worker RAM.

## Safe Offline Verification (Unit Test)
Verified strictly offline (`$0` live spend; no live endpoints probed) in Node 18 and added regression tests in `gen.pollinations.ai/test/text/bounded-text-read.test.ts`:
- Confirmed `readBoundedText(..., { truncate: true })` caps error bodies at `maxBytes` and cancels the upstream `ReadableStream` immediately.
- Confirmed `readBoundedText(...)` rejects oversized 2xx bodies with HTTP `502` and cancels the stream.
- Confirmed valid payloads within the byte limit decode intact.

## Remediation
- Added `gen.pollinations.ai/src/text/boundedTextRead.ts` (`MAX_UPSTREAM_ERROR_BYTES = 64 KiB`, `MAX_UPSTREAM_BODY_BYTES = 16 MiB`).
- Replaced all four unbounded `response.text()` calls in `genericOpenAIClient.ts` and `responses/client.ts` with `readBoundedText()`.
