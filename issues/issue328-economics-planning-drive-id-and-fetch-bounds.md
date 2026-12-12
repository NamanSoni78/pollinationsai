# Issue 328 — Economics Planning Worker Unvalidated Drive `file.id` Path Interpolation, Credentialed Redirects, and Unbounded Reads/Pagination

- **Severity:** High (authenticated Google Drive API path injection via `file.id`, credentialed 3xx redirect following, Worker OOM via unbounded JSON reads, and unbounded pagination loop)
- **Affected:** `operations/dashboards/economics/web/worker/planning.ts`
- **Base commit:** `pollinations/pollinations` `main` @ `4378408`
- **Fix branch:** `solution328-economics-planning-drive-id-and-fetch-bounds` (`3ca6364`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/378

## Root Cause

1. `loadVendorJournals()` interpolated `file.id` raw into `https://www.googleapis.com/drive/v3/files/${file.id}?alt=media&supportsAllDrives=true` while sending the Google service-account `Authorization: Bearer` token. Any `..`, `/`, or `?` in `file.id` altered the authenticated Drive API path.
2. All three credentialed `fetch()` calls (`oauth2.googleapis.com/token`, Drive `files` listing, and Drive media downloads) omitted `redirect: "error"`, parsed unbounded `response.json()` bodies (up to 8 concurrent journal reads per dashboard refresh), and never cancelled `response.body` in `finally` on errors.
3. The Drive listing pagination loop (`do { ... } while (pageToken)`) had no page cap or repeated-token guard, allowing a repeated `nextPageToken` to loop until the 60 s timeout.

## Safe Offline Verification (`$0` live spend)

- **RED (unpatched `4378408`):** Verified via `esbuild` + Node 18 mock `fetch` that `file.id = "../permissions/secret"` caused an authenticated `fetch` to `https://www.googleapis.com/drive/v3/files/../permissions/secret?alt=media&supportsAllDrives=true` with `redirect: undefined`.
- **GREEN (patched `3ca6364`):** Added regression test in `operations/dashboards/economics/web/worker/planning.test.ts` and ran isolated `esbuild` + Node 18 verification (`3/3` passing) confirming traversal `file.id` is rejected with `HTTPException(502)` before any media fetch, `redirect: "error"` is enforced on every call, repeated `nextPageToken` aborts, and oversized (>4 MiB) journal streams are rejected and cancelled.

## Fix

- Added strict `DRIVE_FILE_ID_RE = /^[A-Za-z0-9_-]+$/` validation and `encodeURIComponent(file.id)` before fetching Drive media.
- Added `redirect: "error"` to all three credentialed `fetch()` calls and added `readBoundedJson()` with streaming byte limits (`64 KiB` OAuth token, `2 MiB` file list, `4 MiB` journal) plus `finally` body cancellation.
- Bounded Drive listing to `MAX_DRIVE_LIST_PAGES = 20` and rejected repeated `nextPageToken` values.
