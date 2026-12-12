# Issue 233: Leaked `beforeStore: true` Repair Markers on Failed Uploads Starve Global Catalog Repair

- **Severity:** High
- **Affected Files:**
  - `media.pollinations.ai/src/index.ts` (raw upload path & buffered/multipart upload path)
  - `media.pollinations.ai/src/media-upload.ts` (`MediaUploadService.upload`)
- **Fix Branch:** `solution233-media-beforestore-marker-cleanup-on-failure` (`18ba7ba`)
- **Base Commit:** `origin/main` (`4090ef7`)

## Root Cause
All three upload paths write a `_pending_catalog/<storedAt>/<uuid>` repair marker with `beforeStore: true` before storing bytes in R2, but none of them dropped the marker in a `catch` block when `uploadUnlistedMedia()`, `putStagedMultipartUpload()`, or `MEDIA_BUCKET.put()` threw an error. In `catalog-maintenance.ts`, `retryUploadRecords()` treats any `beforeStore: true` marker whose object does not exist as `"waiting"` for 1 hour (`3_600_000` ms) and scans at most 100 keys (2 pages x 50) per cron run.

## Impact
100 aborted or failing uploads leave 100 orphaned `beforeStore: true` markers at the front of `_pending_catalog/` for up to an hour, starving `retryUploadRecords()` from repairing legitimate deferred catalog records for all users.

## Fix
Wrapped the R2 storage steps in `media.pollinations.ai/src/index.ts` (both raw streaming and buffered/multipart paths) and `media.pollinations.ai/src/media-upload.ts` in `try/catch` blocks that call `dropUploadMarker()` whenever storage fails before rethrowing.

## Offline Verification
- Verified in Node 24 (`test_233.mjs`):
  - **Before (RED):** All three upload paths lacked failure-path `dropUploadMarker()` cleanup.
  - **After (GREEN):** All three upload paths deterministically drop their `beforeStore` repair marker on storage failure.
- **Live-probe spend:** `$0` (strictly offline).
