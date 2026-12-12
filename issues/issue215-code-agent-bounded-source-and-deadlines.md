# Issue 215: Code-Agent GitHub Loader Buffers Unbounded Decompressed Body & Omits Fetch Deadlines

- **Severity:** High (Worker isolate OOM DoS & hung fetches via unauthenticated `/sync`)
- **Target:** `enter.pollinations.ai/src/services/code-agent.ts:49-52, 104-131`
- **Fix Branch:** `solution215-code-agent-bounded-source-and-deadlines` (`4c0f895`, based on `upstream/main` `55c52b2`)

## Root Cause
`loadCodeAgentSource` checked only the declared `content-length` header before calling `await sourceResponse.text()` and validating the byte length afterward. Chunked or gzip-compressed responses from `raw.githubusercontent.com` bypassed the header check and buffered the full decompressed payload into Worker memory. In addition, none of the three GitHub `fetch()` calls in `resolveCodeAgentRepository` or `loadCodeAgentSource` passed an `AbortSignal.timeout`.

## Offline Verification (RED -> GREEN)
Tested offline via Node 18 + `esbuild` bundle directly importing `loadCodeAgentSource` with a chunked 1 MiB `ReadableStream` (64 × 16 KiB chunks, no `content-length`):
- **RED (`55c52b2`):** Buffered all **64 chunks** (1 MiB) before throwing `400`; `hasSignal = false`.
- **GREEN (`4c0f895`):** Stopped after **6 chunks** (<= 64 KiB + stream pre-pull) with HTTP `400`; `hasSignal = true` (`AbortSignal.timeout(10_000)`).

## Fix
Replaced `sourceResponse.text()` with `readResponseText(sourceResponse, MAX_SOURCE_BYTES, ...)` from `@shared/response-bytes.ts` and passed `signal: AbortSignal.timeout(10_000)` to all three GitHub fetches.
