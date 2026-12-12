# Issue 245: Unbilled Partial-Batch Upstream Spend in `generateGeminiEmbeddings`

- **Severity:** High
- **Affected Files:**
  - `gen.pollinations.ai/src/embeddings/handler.ts` (`generateGeminiEmbeddings`)
- **Fix Branch:** `solution245-gemini-embeddings-partial-batch-spend-settlement` (`9a05f8a`)
- **Base Commit:** `origin/main` (`15c191d`)

## Root Cause
`generateGeminiEmbeddings` fanned out up to 32 independent paid `callGeminiEmbed` HTTP calls concurrently via `Promise.all()`. When any single item in the batch failed (e.g., item 31 triggering Vertex `400 INVALID_ARGUMENT` or a client-side media validation error), `Promise.all` rejected without attaching `billedUsage` to the thrown `UpstreamError`. In `middleware/track.ts`, failed responses are only billed when `error instanceof UpstreamError` carries `billedUsage`.

## Impact
A caller could repeatedly pair up to 31 valid maximum-length inputs with 1 failing input, executing up to 31 paid Vertex AI `embedContent` requests per HTTP call while being billed **0 pollen**.

## Fix
1. Prepared and validated all batch inputs (`inputToGeminiParts` + `applyGeminiTaskInstruction`) before dispatching any paid `callGeminiEmbed` calls.
2. Switched the upstream fan-out to `Promise.allSettled`, accumulating `aggregatedUsage` across all fulfilled Vertex responses and attaching `billedUsage: aggregatedUsage` to the thrown `UpstreamError` whenever any item fails after incurring upstream spend.

## Offline Verification
- Bundled `handler.ts` with `esbuild` and verified in Node (`test_242.mjs`):
  - **Before (RED):** 2 successful Vertex calls (`100` tokens each) + 1 failing `400` call threw with `billedUsage === undefined`.
  - **After (GREEN):** Partial-batch failure throws `UpstreamError` with `billedUsage: { promptTextTokens: 200 }`.
- **Live-probe spend:** `$0` (strictly offline).
