# Issue 207: Negative API Key Debt Erasure via `extendsExpiry` in `PATCH /api/account/keys/:id`

- **Severity:** High (billing isolation / delegated key budget bypass)
- **Target:** `enter.pollinations.ai/src/routes/account.ts:2344-2373`
- **Fix Branch:** `solution207-patch-key-extends-expiry-debt-erasure` (`08a874e`, based on `upstream/main` `55c52b2`)

## Root Cause
When a settled charge exceeds a budgeted key's reservation, `atomicAdjustApiKeyBalance` leaves `apikey.pollen_balance < 0`. In `PATCH /api/account/keys/:id`, when `extendsExpiry` is `true`, line 2369 passed `extendsExpiry ? (updatedBudget ?? 0) : budgetChange` to `grantFromCallerKey`. When `key.pollenBalance < 0`, `budgetChange = pollenBudget - key.pollenBalance` is strictly greater than `updatedBudget`, so extending `expiresAt` while setting `pollenBudget: 0` evaluated the reservation amount to `0` and overwrote negative debt back to `0` at `$0` cost to the calling key.

## Impact
A budgeted API key with `account:keys` can repeatedly forgive unlimited negative balance debt on child keys without paying from its own budget, breaking child-key spend isolation.

## Offline Verification (RED -> GREEN)
- **RED (`55c52b2`):** `key.pollenBalance = -10, pollenBudget = 0, extendsExpiry = true` evaluated to `0` instead of `10`.
- **GREEN (`08a874e`):** `Math.max(updatedBudget ?? 0, budgetChange)` evaluates to `10` for `(-10, 0, true)`, `15` for `(-10, 5, true)`, `2` for `(3, 2, true)`, and `2` for `(3, 5, false)`; `esbuild` transpile clean.

## Fix
Updated line 2369 in `enter.pollinations.ai/src/routes/account.ts` to `extendsExpiry ? Math.max(updatedBudget ?? 0, budgetChange) : budgetChange`.
