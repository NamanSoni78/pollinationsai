# Issue #264: Unbounded GitHub Repo Pagination and Unhardened Fetches in GitHub Profile Quests

- **Severity**: Medium-High (Rate-Limit / Subrequest Exhaustion)
- **Target**: `enter.pollinations.ai/src/services/quests/groups/github-profile.ts`
- **Base Commit**: `4378408` (`origin/main`)
- **Fix Branch**: `solution264-github-profile-quest-pagination-timeout-and-drain` (`8168251`)
- **PR**: https://github.com/NamanSoni78/pollinationsai/pull/283

## Root Cause
1. `fetchPublicRepoStars()` ran an unbounded `while (true)` pagination loop over `/users/<login>/repos?per_page=100` with neither a page cap nor an early exit once `stars > PUBLIC_REPO_STAR_THRESHOLD` (20), allowing accounts with many repositories to burn GitHub API quota and Cloudflare Worker subrequest limits per quest check.
2. Both `fetchGitHubProfile()` and `fetchPublicRepoStars()` sent authenticated GitHub API requests without `redirect: "manual"`, without `AbortSignal.timeout(...)`, and without cancelling `response.body` on non-OK responses.

## Safe Offline Reproduction
Run an isolated `node --test` harness against `enter.pollinations.ai/src/services/quests/groups/github-profile.ts`:
- Before patch (RED): `fetchPublicRepoStars` looped indefinitely past 25 pages when star threshold was unmet, did not stop after page 1 when stars already exceeded 20, and omitted `redirect: "manual"`, timeout signal, and error-body cancel.
- After patch (GREEN): Stops after page 1 once `stars > 20`, caps at `MAX_REPO_PAGES = 10`, validates `githubId`, sets `redirect: "manual"` + `AbortSignal.timeout(10_000)`, and cancels non-OK bodies.

## Fix
- Added `MAX_REPO_PAGES = 10` and early exit once `stars > PUBLIC_REPO_STAR_THRESHOLD`.
- Validated `Number.isSafeInteger(githubId) && githubId > 0`.
- Added `redirect: "manual"`, `AbortSignal.timeout(10_000)`, and `await response.body?.cancel()` on `!response.ok`.
