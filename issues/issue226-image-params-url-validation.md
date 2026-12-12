# Issue 226: Unvalidated `params.image` URL Forwarding Across Image and Video Models

- **Severity:** High
- **Affected Files:**
  - `gen.pollinations.ai/src/image/params.ts` (`ImageParamsSchema`)
- **Fix Branch:** `solution226-image-params-url-validation` (`0fbb9a7`)
- **Base Commit:** `origin/main` (`c936d1f`)

## Root Cause
`ImageParamsSchema` validates `reference_images`, `reference_videos`, and `reference_audios` through `validateUserMediaUrl()`, but `params.image` only split and trimmed input strings without checking scheme, credentials, or private/loopback/literal IP hosts. Downstream image and video handlers forward `params.image` entries directly to external providers or fetch them.

## Impact
Callers could pass `file://`, loopback (`127.0.0.1`, `[::1]`, `localhost`), RFC1918/link-local (`169.254.169.254`, `10.0.0.1`), or credential-bearing URLs through `image` into 16+ image/video model handlers, bypassing the SSRF and URL hygiene policy already enforced on `reference_images`.

## Fix
Added `isValidImageInput()` in `gen.pollinations.ai/src/image/params.ts` allowing valid base64 `data:` URIs or URLs passing `validateUserMediaUrl(entry).ok`, and validated every entry in `data.image` inside `ImageParamsSchema.superRefine`.

## Offline Verification
- Bundled `gen.pollinations.ai/src/image/params.ts` with `esbuild` and verified in Node 24 (`test_220.mjs`):
  - **Before (RED):** `ImageParamsSchema.safeParse` accepted `http://169.254.169.254/latest/meta-data/`, `http://127.0.0.1:8080/admin`, `http://[::1]/secret`, `http://user:pass@example.com/a.png`, and `file:///etc/passwd`.
  - **After (GREEN):** All unsafe/private/credential/non-HTTP(S) URLs fail validation while public HTTPS URLs and base64 `data:image/png;base64,...` URIs pass.
- **Live-probe spend:** `$0` (strictly offline).
