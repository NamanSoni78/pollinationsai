# Issue 274 — Unbounded Upstream Error-Body Reads (Worker OOM) & Missing Inline Base64 Image Cap (`shared/community-media.ts`)

- **Severity:** High (Worker isolate memory exhaustion via untrusted community endpoints)
- **Affected:** `shared/community-media.ts:60-66, 170-177, 205-212` (`firstCommunityImageBytes`, `fetchCommunityImageBytes`, `fetchCommunityVideoBytes`)
- **Base commit:** `pollinations/pollinations` `main` @ `4378408` (2026-12-12)
- **Fix branch:** `solution258-community-media-error-body-and-b64-caps` (`37a95e2`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/301

## Root Cause

1. On any non-`2xx` status (including `3xx` redirects with `redirect: "manual"`), both `fetchCommunityImageBytes()` and `fetchCommunityVideoBytes()` call unbounded `await response.text()` instead of a bounded stream reader.
2. `firstCommunityImageBytes()` decodes inline `b64_json` without the pre-decode string length cap (`Math.ceil((MAX_COMMUNITY_IMAGE_BYTES * 4) / 3) + 128`) and post-decode byte cap enforced by `firstCommunityVideoBytes()`.

## Impact

An untrusted community media endpoint can return a non-`2xx` response streaming >128 MB (or an oversized inline `b64_json` image) to exhaust the Cloudflare Worker isolate's memory limit and crash co-located requests on `gen.pollinations.ai` or `enter.pollinations.ai`.

## Safe Offline Verification (`$0` live spend)

- Offline `esbuild` transpile of `shared/community-media.ts` (`0` errors).
- Offline `node --test` (`1/1` pass) verifying `readTruncatedErrorBody()` cancels an infinite stream at `16 KiB` (`<= 3` pulls) and `firstCommunityImageBytes` enforces the `20 MB` base64 cap.

## Fix

- Add `readTruncatedErrorBody()` (`16 KiB` cap with immediate stream cancellation) and replace unbounded `response.text()` in both `fetchCommunityImageBytes()` and `fetchCommunityVideoBytes()`.
- Mirror the pre-decode and post-decode `MAX_COMMUNITY_IMAGE_BYTES` guard from `firstCommunityVideoBytes()` into `firstCommunityImageBytes()`.
