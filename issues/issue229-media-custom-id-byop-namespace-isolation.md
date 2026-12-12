# Issue 229: Account-Wide Custom-ID Namespace Hashing Breaks BYOP App Isolation

- **Severity:** High
- **Affected Files:**
  - `media.pollinations.ai/src/index.ts` (`POST /upload` custom ID namespace derivation)
- **Fix Branch:** `solution229-media-custom-id-byop-namespace-isolation` (`6e9b95a`)
- **Base Commit:** `origin/main` (`c936d1f`)

## Root Cause
In `media.pollinations.ai/src/index.ts`, custom upload IDs (`u_<namespace>_<requestedId>`) derived `<namespace>` by hashing only `authResult.userId` with SHA-256, omitting `authResult.byopClientKeyId`.

## Impact
Because `GET /:id` serves media by ID without authentication, any third-party BYOP app granted a user's BYOP key could compute the exact same `u_<sha256(userId)>_<customId>` prefix as the user's own first-party keys and every other BYOP app the user authorized—enabling cross-app enumeration/retrieval of unlisted custom-ID uploads and `409 Conflict` ID squatting.

## Fix
Scoped the SHA-256 namespace input to `${authResult.userId}\0${authResult.byopClientKeyId}` whenever `authResult.byopClientKeyId !== null`, while preserving exact backwards compatibility (`authResult.userId`) for first-party user keys (`byopClientKeyId === null`).

## Offline Verification
- Verified in Node 24 (`test_223.mjs`):
  - **Before (RED):** First-party user key, BYOP App A, and BYOP App B all derived the identical namespace hash for the same `userId`.
  - **After (GREEN):** First-party user key retains `SHA-256(userId)`, while BYOP App A and BYOP App B derive distinct, isolated namespaces.
- **Live-probe spend:** `$0` (strictly offline).
