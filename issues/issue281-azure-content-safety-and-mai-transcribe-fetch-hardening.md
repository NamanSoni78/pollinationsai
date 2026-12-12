# Issue #281: Azure Content Safety & MAI Transcription Outbound Fetch Hardening

- **Branch**: `solution281-azure-content-safety-and-mai-transcribe-fetch-hardening` (`35d7a50`)
- **PR**: [#311](https://github.com/NamanSoni78/pollinationsai/pull/311)
- **Affected Files**:
  - `gen.pollinations.ai/src/image/utils/azureContentSafety.ts`
  - `gen.pollinations.ai/src/audio/mai-transcription.ts`

## Vulnerability / Bug
1. `analyzeContent()` in `gen.pollinations.ai/src/image/utils/azureContentSafety.ts` issued an outbound `fetch()` carrying `Ocp-Apim-Subscription-Key` without `redirect: "manual"` or an abort timeout, and buffered error responses via unbounded `response.text()`.
2. `callMaiTranscription()` in `gen.pollinations.ai/src/audio/mai-transcription.ts` issued an outbound `fetch()` carrying `Ocp-Apim-Subscription-Key` / `Authorization` without `redirect: "manual"` or `AbortSignal.timeout`.

## Impact
- Hung upstream sockets could stall Worker invocations indefinitely.
- Automatic HTTP redirect following on authenticated upstream calls risks forwarding subscription/bearer headers on unexpected 3xx responses.
- Oversized error payloads from Azure Content Safety could exhaust Worker memory before logging.

## Fix
- Added `redirect: "manual"` and `AbortSignal.timeout(10_000)` to `azureContentSafety.ts`, plus a 512-byte bounded `readErrorPreview()` helper that cancels the unread response stream tail.
- Added `redirect: "manual"` and `AbortSignal.timeout(120_000)` to `mai-transcription.ts`.

## Verification
- Offline `node --test` harness (`2/2` RED → GREEN, `$0` live spend).
