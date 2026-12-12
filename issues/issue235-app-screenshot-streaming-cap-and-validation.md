# Issue 235: Unbounded Screenshot Buffering & Missing Pre-Conversion Validation in App Ingestion

- **Severity:** Medium
- **Affected Files:**
  - `operations/app-management/ingestion/screenshot.js` (`downloadScreenshot`)
  - `operations/app-management/ingestion/upload-screenshot.js` (`main`)
- **Fix Branch:** `solution235-app-screenshot-streaming-cap-and-validation` (`ee1df5c`)
- **Base Commit:** `origin/main` (`4090ef7`)

## Root Cause
`downloadScreenshot()` called `await response.arrayBuffer()` without checking `Content-Length` or streaming byte counts against `MAX_BYTES` (5 MB), buffering arbitrarily large responses into memory before `screenshotErrors()` ever ran. Moreover, `upload-screenshot.js` skipped `screenshotErrors()` entirely and passed raw downloaded bytes directly to `toCatalogWebp()` (Sharp).

## Impact
A malicious or oversized attachment/raw GitHub URL could exhaust GitHub Actions runner memory during `downloadScreenshot()` or feed non-PNG/JPEG/WebP payloads directly into Sharp and `media.pollinations.ai` during publication.

## Fix
1. Updated `downloadScreenshot()` in `screenshot.js` to reject `Content-Length > MAX_BYTES` up front and read `response.body` via `getReader()`, canceling the stream and throwing as soon as cumulative bytes exceed `MAX_BYTES`.
2. Added `screenshotErrors(buffer)` validation in `upload-screenshot.js` before calling `toCatalogWebp(buffer)`.

## Offline Verification
- Verified in Node 24 (`test_235.mjs`):
  - **Before (RED):** A 12 MiB mock stream was buffered completely without error.
  - **After (GREEN):** `downloadScreenshot()` cancels the stream and throws as soon as 5 MB is exceeded, valid <5 MB responses succeed, and `upload-screenshot.js` enforces `screenshotErrors()` before conversion.
- **Live-probe spend:** `$0` (strictly offline).
