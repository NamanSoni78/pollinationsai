# Issue 320 — GitHub API Path Traversal (`GITHUB_TOKEN`) and Unbounded Response Buffering in App Metrics Updater

- **Severity:** High (authenticated `api.github.com` path/query manipulation from community `repositoryUrl` entries + runner OOM/stall)
- **Affected:** `operations/app-management/performance/update-metrics.js`
- **Base commit:** `pollinations/pollinations` `main` @ `4378408` (2026-12-12)
- **Fix branch:** `solution320-update-metrics-github-path-and-body-caps` (`e4a14be`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/360

## Root Cause

`loadApps()` parsed community `repositoryUrl` values using an unanchored regex `/github\.com\/([^/]+)\/([^/\s]+)/` without host, scheme, or identifier validation, and `fetchRepoStars()` interpolated raw `owner`/`repo` into `/repos/${owner}/${repo}` with `Authorization: token ${GITHUB_TOKEN}`. Both `fetchRepoStars()` and `fetchTinybirdPipe()` also buffered response chunks without a byte cap or wall-clock deadline.

## Safe Offline Verification (`$0` live spend)

- Offline `node --test` (`3/3` passing) verifying `parseGitHubRepo()` rejects non-GitHub hosts, `http://`, credentials, dot-segments, and encoded slashes, and `readBoundedStream()` destroys the request immediately on byte-cap overflow.

## Fix

- Added strict `parseGitHubRepo()` validation + `encodeURIComponent()` in `fetchRepoStars()`, and added `readBoundedStream()` (`1 MiB` GitHub / `16 MiB` Tinybird) with wall-clock deadlines.
