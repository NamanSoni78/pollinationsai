# Issue 198 — GitHub account unlink guard bypass enables `githubId`/`githubUsername` rotation and repeated promo code redemption

- **Severity:** High (account-identity integrity & billing/promo multi-redemption into a single wallet)
- **Affected (HEAD `b2595be`):**
  - `enter.pollinations.ai/src/auth.ts:274-298` (`hooks.before` on `/unlink-account`)
  - `enter.pollinations.ai/src/routes/promo-codes.ts:127-161`
- **Fix branch:** `solution198-github-unlink-guard-and-promo-dedup` (`b8eceda`, off `origin/main` `b2595be`) — fork PR [#225](https://github.com/NamanSoni78/pollinationsai/pull/225)
- **Dedup:** Checked `issues/` through #194; none cover `/unlink-account` GitHub disconnect bypass or per-user promo code multi-redemption (#118 is MCP agent GitHub isolation; #128 is Flux promo expiry).

## Root cause

1. **`/unlink-account` guard bypass (`enter.pollinations.ai/src/auth.ts:276-298`):**
   - Better Auth's `POST /api/auth/unlink-account` accepts `{ providerId: "github" }` without `accountId` (unlinking the provider when the user has ≥2 linked providers). Because line 279 gates the guard on `typeof accountId === "string"`, omitting `accountId` skips the guard completely.
   - When `accountId` is supplied, Better Auth matches against the external provider `account.accountId` column (GitHub numeric ID), whereas line 285 only checks `eq(accountTable.id, accountId)` (Better Auth's internal row ID). Passing `{ providerId: "github", accountId: "<github_numeric_id>" }` returns zero rows from the guard and deletes the GitHub link.
2. **Repeated promo redemption (`enter.pollinations.ai/src/routes/promo-codes.ts:140-161`):**
   - Promo redemption deduplicates solely via `rewardKey("promo:" + promo.eventId, user)` (`quest:promo:${eventId}:github:${user.githubId}`) without checking whether `user.id` already redeemed that `questId`. After unlinking and relinking a different GitHub account (which overwrites `user.githubId` and `user.githubUsername` in `databaseHooks.account.create.after`), the same Pollinations account can redeem the same event promo code again into one wallet and mutate its published community namespace.

## Safe offline verification ($0 live spend)

Verified statically and via offline Node 22 unit check (`test_198.mjs`):
- **RED on pristine `b2595be`:** `auth.ts` has no `providerId === "github"` check and queries only `eq(accountTable.id, accountId)`; `promo-codes.ts` does not check `(userId, questId)` before `recordRewards`.
- **GREEN on `solution198-github-unlink-guard-and-promo-dedup` (`b8eceda`):** `/unlink-account` unconditionally rejects `providerId === "github"` and matches both `accountTable.id` and `accountTable.accountId`; `promo-codes.ts` enforces per-`user.id` deduplication for `questId` with HTTP 409.

## Fix

1. In `enter.pollinations.ai/src/auth.ts:276-298`, reject `authContext.body?.providerId === "github"` directly and match `or(eq(accountTable.id, accountId), eq(accountTable.accountId, accountId))` when `accountId` is provided.
2. In `enter.pollinations.ai/src/routes/promo-codes.ts`, check for an existing `(userId, questId)` row in `schema.rewards` before `recordRewards` and return `409` if already redeemed.
