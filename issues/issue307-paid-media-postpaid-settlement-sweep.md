# Issue 307 — Post-Paid Settlement Loss (`billedUsage` Dropped on Post-Billing Failures Across 6 Newly Added Paid Media Adapters)

- **Severity:** High (direct uncollected provider spend up to $4.80/request on `paidOnly` video/image routes)
- **Affected:**
  - `gen.pollinations.ai/src/image/models/ltxFastVideoModel.ts`
  - `gen.pollinations.ai/src/image/models/ltxVideoModel.ts`
  - `gen.pollinations.ai/src/image/models/falMiniMaxH3Image.ts`
  - `gen.pollinations.ai/src/image/models/ideogramVectorModel.ts`
  - `gen.pollinations.ai/src/image/models/heygenAvatar6Model.ts`
  - `gen.pollinations.ai/src/image/models/seedanceFlashVercelModel.ts`
- **Base commit:** `pollinations/pollinations` `main` @ `4378408` (2026-12-12)
- **Fix branch:** `solution307-paid-media-postpaid-settlement-sweep` (`a0dc757`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/337

## Root Cause

Each of these 6 `paidOnly: true` adapters executes a paid upstream generation (`runFalJobResponse`, `runReplicatePrediction`, `runAzureFalVideo`, `fal.run` POST, or Vercel AI Gateway `generateVideo`) that succeeds and bills Pollinations, then parses output metadata and downloads the generated asset. If any post-billing step throws (JSON parse error, missing/invalid output URL or non-SVG `content_type`, missing token metadata, or CDN download failure), each adapter threw a bare `UpstreamError` without `billedUsage`. Because `gen.pollinations.ai/src/middleware/track.ts` only settles failed requests when `UpstreamError.billedUsage` is present, the wallet hold was released at `$0`.

## Safe Offline Verification (`$0` live spend)

- Offline `esbuild` transpile of all 7 modified/added `.ts` files (`0` errors).
- Isolated offline `node --test` suite (`6/6` passing) verifying all 6 adapters attach non-zero `billedUsage` on post-billing validation and CDN download failures.

## Fix

- Added shared `withBilledUsage()` helper in `gen.pollinations.ai/src/image/utils/billedError.ts`.
- Computed `billedUsage` immediately after provider metering (before JSON parsing, URL/content-type validation, and asset download) and wrapped post-billing operations so `UpstreamError` always carries `billedUsage`.
