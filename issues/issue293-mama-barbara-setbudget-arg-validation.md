# Issue 293: Unvalidated `setbudget` Callback Argument Silently Removes Sandbox Spending Cap (`NaN` -> `null`)

- **Severity:** High
- **Branch:** `solution293-mama-barbara-setbudget-arg-validation`
- **Commit:** `9b2511b2d`
- **Affected File:** `apps/mama-barbara/mama.ts` (`setbudget` callback handler)

## Summary
Unlike `size` and `setmodel`, the `setbudget` Telegram callback handler converted `arg` directly via `Number(arg)` without validating against `BUDGETS`. A missing or non-numeric `arg` produced `NaN`, which `JSON.stringify({ pollenBudget: NaN })` serialized as `{"pollenBudget":null}`, silently removing the sandbox key's spending cap.

## Defensive Fix
- Validated `amount` against `BUDGETS` (`if (amount !== null && !BUDGETS.includes(amount)) return;`) before calling `setBudget`.

## Offline Verification
- Verified TypeScript compilation via `esbuild` and tested missing, non-numeric, negative, valid (`10`), and `"none"` callback arguments:
  - **RED:** Missing/non-numeric args produced `{"pollenBudget":null}` and negative args passed `-5`.
  - **GREEN:** Invalid args are ignored; `"10"` and `"none"` still update the budget cleanly.
