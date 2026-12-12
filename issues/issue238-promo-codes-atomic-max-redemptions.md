# Issue #238: Concurrent TOCTOU Race Condition Bypasses Promo Code `maxRedemptions` Cap

- **Severity:** High (Financial / Billing Race Condition)
- **Affected Files:**
  - `enter.pollinations.ai/src/routes/promo-codes.ts` (lines 127–155)
  - `shared/billing/rewards.ts` (new atomic `recordCappedReward` helper)
- **Fix Branch:** `solution238-promo-codes-atomic-max-redemptions` (`40508693`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/257
- **Base Commit:** `pollinations/pollinations@4090ef71`

## Root Cause
`POST /api/account/promo-codes/redeem` checked the current redemption count (`SELECT COUNT(*) FROM rewards WHERE quest_id = ?`) and inserted the reward (`recordRewards()`) in two separate D1 round-trips without transactional locking or an atomic SQL predicate. Because `promo.pollenAmount` can be up to `10,000` and `promo.maxRedemptions` can be `1`, concurrent redemption requests from distinct GitHub-linked accounts could all observe `count < maxRedemptions`, insert distinct `idempotency_key` rows, and immediately credit `tier_balance` via `claimReward`, overshooting `maxRedemptions`.

## Fix
- Added `recordCappedReward(db, input, maxRedemptions)` in `shared/billing/rewards.ts`, executing a single atomic SQLite/D1 conditional insert:
  `INSERT INTO rewards (...) SELECT ... WHERE (SELECT COUNT(*) FROM rewards WHERE quest_id = ?) < ? ON CONFLICT(idempotency_key) DO NOTHING`.
- Replaced the non-atomic `SELECT COUNT(*)` + `recordRewards()` pair in `enter.pollinations.ai/src/routes/promo-codes.ts` with `recordCappedReward()`, distinguishing `duplicate` (`409`) vs `exhausted` (`410`) when `meta.changes === 0`.

## Isolated Unit Test Verification
Verified offline with Vitest (`shared/billing/rewards-capped.test.ts` backed by real `node:sqlite`): **2/2 passing**:
1. Firing 5 concurrent `recordCappedReward` calls for 5 distinct GitHub-linked users with `maxRedemptions = 1` produces exactly 1 winner, 4 `exhausted` results, and 1 row in `rewards`; retrying the winning user returns `reason: "duplicate"`.
2. With `maxRedemptions = 2`, exactly 2 distinct users succeed and the 3rd receives `reason: "exhausted"`.
3. `esbuild` transpile check on `shared/billing/rewards.ts` and `enter.pollinations.ai/src/routes/promo-codes.ts` passed cleanly.
4. Live spend: `$0` (100% offline unit tests).
