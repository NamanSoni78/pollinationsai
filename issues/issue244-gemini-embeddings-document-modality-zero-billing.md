# Issue 244: Zero-Billing Bypass on `google/gemini-embedding-2` via Unmapped Vertex Modalities (`DOCUMENT` / PDF)

- **Severity:** Critical
- **Affected Files:**
  - `gen.pollinations.ai/src/embeddings/input.ts` (`urlToInlineData`, `inputToGeminiParts`)
  - `gen.pollinations.ai/src/embeddings/vertex.ts` (`extractModalityUsage`)
- **Fix Branch:** `solution244-gemini-embeddings-document-modality-zero-billing` (`ac03565`)
- **Base Commit:** `origin/main` (`15c191d`)

## Root Cause
1. `inputToGeminiParts` passed `video_url.mime_type` (or a `data:` URI MIME type) verbatim into Vertex `inlineData` without enforcing a `video/*` allowlist, allowing callers to submit `application/pdf` documents.
2. Vertex AI `gemini-embedding-2` embeds PDFs and reports token usage under `modality: "DOCUMENT"`. `extractModalityUsage` only mapped `TEXT`, `IMAGE`, `AUDIO`, and `VIDEO` and silently skipped any unmapped modality, returning `{}` (`0` billed tokens) on HTTP `200`.

## Impact
Callers on the paid `google/gemini-embedding-2` model could embed PDF payloads via `video_url` and receive valid embeddings while being billed **0 pollen**, shifting Vertex AI GCP spend onto Pollinations.

## Fix
1. Added `ALLOWED_VIDEO_MIME_TYPES` (`video/mp4`, `video/mpeg`) and `validateAllowedMimeType()` in `gen.pollinations.ai/src/embeddings/input.ts`, rejecting disallowed MIME types on `video_url` with HTTP `400`.
2. Hardened `extractModalityUsage()` in `gen.pollinations.ai/src/embeddings/vertex.ts` to fail closed with `UpstreamError(502)` whenever Vertex reports positive tokens for an unmapped modality or zero total billable tokens.

## Offline Verification
- Bundled `input.ts` and `vertex.ts` with `esbuild` and verified in Node (`test_241.mjs`):
  - **Before (RED):** `application/pdf` via `video_url` was accepted and `DOCUMENT` usage returned `{}`.
  - **After (GREEN):** `application/pdf` rejects with HTTP `400`, `video/mp4` passes, and unmapped `DOCUMENT` modalities (alone or mixed with `TEXT`) throw `UpstreamError(502)`.
- **Live-probe spend:** `$0` (strictly offline).
