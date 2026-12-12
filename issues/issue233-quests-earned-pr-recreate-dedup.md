# Issue 233 — Account delete-and-recreate bypasses `earnedPrRewards` deduplication for orphaned `grant:*`, `merged_pr`, and non-`rewardPerPr` issue rewards

- **Severity:** High (billing / reward integrity — repeatable double-payouts up to 50 Pollen/PR after deleting and recreating an account with the same GitHub identity)
- **Affected (`upstream/main` `55c52b27f`):**
  - `enter.pollinations.ai/src/services/quests/groups/github-contributions.ts:845-856` (`earnedPrRewards`) and `946-962` (`legacyIds`, `earned`, `earnedUrls`)
  - `shared/db/better-auth.ts:629-630` (`rewards.user_id` uses `ON DELETE SET NULL`)
- **Fix branch:** `solution217-quests-earned-pr-recreate-dedup` (`036be2862`, off `upstream/main` `55c52b27f`) — fork PR [#239](https://github.com/NamanSoni78/pollinationsai/pull/239)
- **Dedup:** Issue 116 covered editing a merged PR's body closing references post-payout; issue 198 covered GitHub unlink guards and promo dedup. No prior issue covers `earnedPrRewards` missing orphaned (`user_id IS NULL`) `grant:*`, legacy `merged_pr`, and non-`rewardPerPr` rows after account deletion and recreation.

## Root cause

When a user deletes their account, `rewards.user_id` is set to `NULL` (`ON DELETE SET NULL`), preserving each row's GitHub-scoped `idempotency_key` (`quest:<questId>:github:<githubId>`). When the user re-registers with the same `githubId`:
1. `legacyIds` in `evaluateUser` skips every candidate PR that does not close a `rewardPerPr` quest (`if (!closes.some((number) => quests.get(number)?.rewardPerPr)) continue;`), so orphaned `merged_pr` (first-PR credit) and non-`rewardPerPr` `github:issue:<N>` rows are never loaded into `earned`.
2. `earnedPrRewards` only queries `WHERE user_id = :userId OR idempotency_key IN (:legacyKeys)`, never matching orphaned `grant:*` rows (whose keys are `quest:grant:<campaignId>:github:<githubId>`), so `earnedUrls` misses PRs previously paid via manual grants (including fragment/query URLs).

As a result, `evaluateUser` proposes and records fresh `github:merged_pr:<N>` payouts for already-compensated PRs.

## Safe verification (deterministic offline; live probes $0)

Added regression test `"account deletion and recreation does not allow re-earning PR grants, first-PR legacy credits, or issue rewards"` in `enter.pollinations.ai/test/quests.test.ts` using the Cloudflare Workers vitest harness:
- **RED (`55c52b27f`):** With orphaned (`userId: null`) `grant:manual-pr-recreate` (PR #19801), legacy `merged_pr` (PR #19800), and `github:issue:19900` (PR #19802) rows in D1, `checkPrRewards(user.id)` recorded **2 duplicate payouts** (`github:merged_pr:19800` and `github:merged_pr:19801`).
- **GREEN (`036be2862`):** `checkPrRewards(user.id)` returns `[]` (`0` duplicate rewards recorded); existing PR bounty backfill test passes; `npm run typecheck` (`tsc --noEmit`) clean.

## Fix

1. Always populate `legacyIds` with `mergedPrQuest.id`, `github:merged_pr:${pr.number}`, and all `github:issue:${number}` across every candidate PR (removing the `rewardPerPr`-only skip).
2. Extend `earnedPrRewards` to also load orphaned rows for the same GitHub identity with a non-null `url` (`user_id IS NULL AND idempotency_key LIKE '%:github:<githubId>' AND url IS NOT NULL`), preserving `grant:*` PR URL deduplication across account recreation.
