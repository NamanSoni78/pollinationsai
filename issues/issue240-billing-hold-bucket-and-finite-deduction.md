# Issue 240: Cross-Bucket `raiseWalletHold` Update, Mid-Session Quest-Restriction Bypass, and `NaN` Balance Wipe in `shared/billing`

- **Severity:** Critical (Financial / Billing Integrity — balance corruption & hold/restriction bypass)
- **Component:** `shared/billing/wallet-holds.ts` (`raiseWalletHold`), `shared/billing/deduction.ts` (`atomicDeductUserBalance`, `atomicReserveApiKeyBalance`, `atomicAdjustApiKeyBalance`, `atomicCreditUserBalance`)
- **Base Commit:** `upstream/main` `15c191d`
- **Fix Branch:** `solution240-billing-hold-bucket-and-finite-deduction` (`d34f2f5`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/260

## Root Cause
1. **Missing `bucket` predicate & Quest-restriction check in `raiseWalletHold` (`shared/billing/wallet-holds.ts:84-104`):**
   `UPDATE wallet_hold ... WHERE id = ${holdId} AND user_id = ${userId} AND status = 'active'` did not constrain `AND bucket = ${bucket}`, allowing a caller to inflate a hold against the wrong bucket's balance check. For `tier` holds, the `FROM user` balance-sufficiency subquery also omitted `AND COALESCE(quest_pollen_restricted, 0) = 0`, allowing an active session to continue raising a `tier` hold even after the user's account became Quest-restricted.
2. **Missing finiteness guards in atomic SQL balance mutations (`shared/billing/deduction.ts:50, 121, 144, 167`):**
   `atomicDeductUserBalance`, `atomicReserveApiKeyBalance`, `atomicAdjustApiKeyBalance`, and `atomicCreditUserBalance` only checked `<= 0` or `=== 0`, which evaluates to `false` for `NaN` (and allows `Infinity`). In SQLite/D1, binding `NaN` as a parameter coerces to SQL `NULL`, causing arithmetic like `pollen_balance - NULL` to evaluate to `NULL` — wiping user balances or turning a capped API key's `pollen_balance` into `NULL` (unlimited).

## Safe Offline Verification (Unit Test)
Verified strictly offline (`$0` live spend; no live endpoints probed) with isolated unit tests in `shared/billing/billing-guards.test.ts`:
- Confirmed `raiseWalletHold` SQL enforces `AND bucket = ${bucket}` and `AND COALESCE(quest_pollen_restricted, 0) = 0` for `tier` holds.
- Confirmed `NaN`, `Infinity`, and `-Infinity` throw `RangeError` before any SQL execution across all four atomic balance mutation functions.

## Remediation
- Added `AND bucket = ${bucket}` to the `UPDATE wallet_hold ... WHERE` clause and `AND COALESCE(quest_pollen_restricted, 0) = 0` for `tier` holds in `shared/billing/wallet-holds.ts`.
- Added `!Number.isFinite(amount)` `RangeError` guards to `atomicDeductUserBalance`, `atomicReserveApiKeyBalance`, `atomicAdjustApiKeyBalance`, and `atomicCreditUserBalance` in `shared/billing/deduction.ts`.
- Added regression tests in `shared/billing/billing-guards.test.ts`.
