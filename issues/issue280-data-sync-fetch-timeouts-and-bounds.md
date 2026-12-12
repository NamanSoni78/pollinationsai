# Issue 280: Missing fetch timeouts, unbounded response reads, and unbounded pagination in `operations/data-sync/`

- **Severity:** Medium–High (CI sync job hang / memory exhaustion / infinite pagination loop)
- **Base:** `upstream/main` (`437840881`)
- **Fix Branch:** `solution280-data-sync-fetch-timeouts-and-bounds` (`0424a4ca7`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/310

## Root Cause
All four Node scripts in `operations/data-sync/` (`google-search-console-to-tinybird.mjs`, `cloudflare-traffic-to-tinybird.mjs`, `github-traffic-to-tinybird.mjs`, `app-catalog-to-tinybird.js`) called `fetch()` without `AbortSignal.timeout`, buffered full `res.text()` / `res.json()` responses with no byte cap, and `report()` in `google-search-console-to-tinybird.mjs` paginated with an unbounded `for (let start_row = 0; ; start_row += ROW_LIMIT)` loop.

## Safe Offline Reproduction
Invoke `fetchWithTimeout`, `readBoundedText`, and `report()` with a mock `fetch` returning an oversized stream and an unending `ROW_LIMIT`-sized page sequence:
- **Before fix (RED):** No `AbortSignal` was attached, oversized streams buffered without cancellation, and `report()` had no `maxPages` cap.
- **After fix (GREEN):** `fetchWithTimeout` attaches a 30s `AbortSignal`, `readBoundedText` cancels streams exceeding `16 MiB` (`4 KiB` for error bodies), and `report()` throws after `MAX_GSC_PAGES` (`200`).

## Fix
- Added `operations/data-sync/http-utils.mjs` and wired it across all four data-sync scripts, plus `MAX_GSC_PAGES = 200` in `google-search-console-to-tinybird.mjs`.
- Added offline unit tests in `operations/data-sync/http-utils.test.mjs` (`tsx --test` — 3/3 passed).
