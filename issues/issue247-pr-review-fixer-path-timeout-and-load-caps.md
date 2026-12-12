# Issue 247 — `apps/agents/pr-review-fixer`: GitHub Repo Path-Segment Traversal, Unbounded Streamed Loads, and Missing Fetch Timeouts

- **Severity:** Medium–High (authenticated GitHub API path traversal with caller `Bearer` token + unbounded memory consumption + worker hang DoS)
- **Affected File:** `apps/agents/pr-review-fixer/agent.ts`
- **Fix Branch:** `solution247-pr-review-fixer-path-timeout-and-load-caps` (`5c75fa6`)
- **Fork PR:** https://github.com/NamanSoni78/pollinationsai/pull/291

## Root Cause
1. **Path-segment traversal on PR and fork URLs:** `parseRequest()` matched `owner` and `repo` via `[\w.-]+`, allowing `.` and `..` segments (and `.git` stripping to an empty string) to be interpolated directly into:
   - `api.github.com/repos/${fork.owner}/${fork.repo}/git/...` requests carrying the caller's `Authorization: Bearer github_pat_...` header in `pushFix()`,
   - `api.github.com/repos/${request.owner}/${request.repo}/pulls/...` in `loadPull()`, and
   - `raw.githubusercontent.com/${repo}/${sha}/...` in `loadText()`.
2. **Unbounded response buffering:** `loadText()` awaited the full `await raw.text()` response into memory before checking `text.length > MAX_LOAD_CHARS` (`400_000`) or binary NUL bytes, and `github()` buffered unbounded error and JSON responses.
3. **Missing fetch timeouts:** Outbound `github()` and `loadText()` fetches had no `AbortSignal.timeout`, allowing stalled upstream connections to hang invocations indefinitely.

## Defensive Fix
- Added `isSafeRepoSegment()` and `isSafeRepoFullName()` validation (rejecting empty strings, `.`, `..`, and segments > 100 chars) in `parseRequest()`, `loadPull()`, `loadText()`, and `pushFix()`.
- Added `readBoundedText()` to pre-check `Content-Length`, incrementally decode `ReadableStream` chunks with byte/char/NUL caps, and cancel the stream immediately on overflow or non-OK status; applied `4 MiB` JSON and `200`-char error caps in `github()`.
- Attached `AbortSignal.timeout(15_000)` (composed via `AbortSignal.any` when a caller signal is provided) to all outbound `github()` and `loadText()` requests.

## Offline Verification
- `tsx --test apps/agents/pr-review-fixer/agent.test.ts`: **14/14 passing** (zero live requests; `$0` spend), including new regression tests verifying:
  - `.`/`..`/`.git` traversal URLs are rejected in `parseRequest()`, `loadPull()`, and `pushFix()` with 0 fetches issued,
  - `AbortSignal` is attached to every outbound GitHub API and raw content request, and
  - oversized `Content-Length` and chunked `ReadableStream` bodies are cancelled early (`chunksPulled < 15`) without draining the full stream.
