# Issue 332 — Credentialed Redirect Following, Unbounded Pagination/Bodies, and Unvalidated Upload URL in App Ingestion Scripts

- **Severity:** Medium–High (credentialed 3xx redirect following with `GH_TOKEN` / `POLLINATIONS_API_KEY`, unbounded GitHub pagination/response reads, and unvalidated stdout upload URL consumed by workflows)
- **Affected:** `operations/app-management/ingestion/post-review.py:26-39,78-88,126`, `operations/app-management/ingestion/upload-screenshot.js:19-30`
- **Base commit:** `pollinations/pollinations` `main` @ `4378408`
- **Fix branch:** `solution332-app-ingestion-redirect-pagination-and-body-caps` (`a4590db`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/382

## Root Cause

1. `github_api()` in `post-review.py` sent `Authorization: Bearer {GH_TOKEN}` via `requests.request()` with default `allow_redirects=True`, lacked path-traversal checks and response byte caps, and `github_api_all()` looped indefinitely (`while True:`) without a page cap. `main()` also used `.isdigit()`, which accepts non-ASCII Unicode digits.
2. `upload-screenshot.js` posted `Authorization: Bearer ${POLLINATIONS_API_KEY}` to `https://media.pollinations.ai/upload` with default `redirect: "follow"`, buffered error/JSON bodies without a size cap, and wrote the returned `url` directly to stdout without verifying scheme or host.

## Safe Offline Verification (`$0` live spend)

- Offline Python `unittest` (`5/5` pass) on `post-review.py`: verified `allow_redirects=False` + 302 refusal, `..` path-traversal rejection, `2 MiB` streaming body cap, 20-page pagination cap, and strict ASCII digit regex.
- `node --check` + offline `node --test` (`2/2` pass) on `upload-screenshot.js`: verified `https://media.pollinations.ai` URL validation and streaming body cancellation on oversized responses.

## Fix

- Hardened `post-review.py` with `allow_redirects=False` + explicit 3xx refusal, path validation, `2 MiB` streaming response cap, `MAX_GITHUB_PAGES = 20`, and ASCII-only digit regexes.
- Hardened `upload-screenshot.js` with `redirect: "error"`, `64 KiB` streaming response cap (`readBoundedText`), and `validateUploadedUrl()` enforcing `https://media.pollinations.ai` with no URL credentials.
