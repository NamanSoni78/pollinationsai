# Issue 212: Cross-Account Refusal Leakage & Stale `ownerIds` in Async Jobs (`GenerationCoordinatorV2`)

- **Severity:** High (cross-tenant billing/account error disclosure & stale ownership)
- **Target:** `gen.pollinations.ai/src/durable-objects/GenerationCoordinator.ts:182-184, 210-213, 390-410`, `gen.pollinations.ai/src/middleware/generation-deduplication.ts:70-78`
- **Fix Branch:** `solution212-async-job-cross-account-refusal-isolation` (`65a2e96`, based on `upstream/main` `55c52b2`)

## Root Cause
1. `submit()` unconditionally unioned `previous?.ownerIds` into `ownerIds` even when `!sameRun`, letting a prior user whose run failed observe a subsequent user's fresh async run status and errors.
2. `finish()` wrote account-specific refusals (`402` or `429 CONCURRENCY_LIMIT`) verbatim into the shared `ASYNC_KEY` record for every user in `ownerIds`, leaking the executing account's private billing/account error message to other users who joined the same cache key.

## Fix
- Reset `ownerIds` to `[job.auth.user.id]` whenever `!sameRun`.
- Record `failedForUserId` on `AsyncJobRecord` when a failure is an account-specific refusal (`402` or `429 CONCURRENCY_LIMIT`), and in `status(userId)` return a sanitized retryable `503` error to any caller whose `userId !== failedForUserId`.
- Verified syntax via `esbuild`.
