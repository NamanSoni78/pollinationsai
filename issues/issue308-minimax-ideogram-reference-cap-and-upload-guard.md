# Issue 308 — Pre-Upstream Worker OOM DoS via Unbounded Reference Buffering (`falMiniMaxH3Image` & `ideogramVectorModel`) and Unvalidated Fal Upload/Output URLs

- **Severity:** High (zero-cost Cloudflare Worker isolate OOM crash >128 MiB + unvalidated `PUT`/`GET` upload/output URLs without redirect or timeout guards)
- **Affected:**
  - `gen.pollinations.ai/src/image/models/falMiniMaxH3Image.ts`
  - `gen.pollinations.ai/src/image/models/ideogramVectorModel.ts`
- **Base commit:** `pollinations/pollinations` `main` @ `4378408` (2026-12-12)
- **Fix branch:** `solution308-minimax-ideogram-reference-cap-and-upload-guard` (`92537cf`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/338

## Root Cause

1. `MINIMAX_H3_IMAGE` allows up to 16 reference images, and `callFalMiniMaxH3Image` downloaded all 16 concurrently via `Promise.all(params.image.map(toDataUri))` with no cumulative byte cap (16 × 20 MiB = 320 MiB raw + ~427 MiB base64 + ~427 MiB `JSON.stringify` copy, plus an extra full base64 decode for `aspectRatio === "adaptive"`), exceeding the 128 MiB Worker isolate ceiling before any paid upstream call. `callIdeogramVectorAPI` similarly decoded up to 5 concurrent `data:` references without an aggregate cap.
2. `ideogramVectorModel.ts` issued `PUT` to `upload_url` and `GET` to `image.url` without validating HTTPS scheme or fal storage/CDN hostnames, without `redirect: "manual"`, and without `AbortSignal.timeout`.

## Safe Offline Verification (`$0` live spend)

- Offline `esbuild` transpile + isolated `node --test` suite (`4/4` passing) verifying `413` early rejection above 20 MiB aggregate references, rejection of disallowed `upload_url` and output `image.url`, and enforcement of `redirect: "manual"` and `AbortSignal`.

## Fix

- Replaced unbounded `Promise.all` downloads with sequential bounded downloads enforcing `MAX_TOTAL_REFERENCE_BYTES = 20 MiB` (`413`), and read adaptive dimensions directly from the first buffer in `falMiniMaxH3Image.ts`.
- Added `assertFalMediaUrl()` (HTTPS-only, no credentials, explicit `fal.media` / `fal.ai` / `storage.googleapis.com` allowlist), `redirect: "manual"`, and `AbortSignal.timeout(30_000)` in `ideogramVectorModel.ts`.
