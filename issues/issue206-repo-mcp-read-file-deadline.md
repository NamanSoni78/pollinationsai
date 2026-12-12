# Issue 206 — `apps/mcp/repo` `read_file` Missing Fetch Deadline & Uncancelled Non-OK Streams

- **Severity:** High
- **Target:** `apps/mcp/repo/worker.js` (`lines 69-88`)
- **Branch:** `solution206-repo-mcp-read-file-deadline`
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/237

## Root Cause
`readFile()` called `fetch(...)` with no `AbortSignal.timeout(...)` deadline (`worker.test.js:84` explicitly asserted `init === undefined`) and threw on `404` / `!response.ok` before entering `try { ... } finally { await response.body?.cancel(); }`. Because `read_file` is unbilled and bypasses `REPO_SEARCH_RATE_LIMITER`, stalled upstream fetches could pin Worker requests indefinitely and non-OK responses leaked uncancelled subrequest streams.

## Fix
- Added `FETCH_TIMEOUT_MS = 10_000` with `{ signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) }`.
- Moved `404` / `!response.ok` checks inside `try { ... } finally { await response.body?.cancel(); }`.
- Updated `apps/mcp/repo/worker.test.js` and added two regression tests covering timeout aborts and body cancellation on `404`/`502`.

## Offline Verification
- Executed official `node --test apps/mcp/repo/worker.test.js` suite offline: **10/10 passing** (8 existing + 2 new regression tests, $0 live spend).
