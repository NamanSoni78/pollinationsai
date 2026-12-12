# Issue 200 — API key budget cap (`pollenBalance`) bypassed during active realtime WebSocket sessions

- **Severity:** High (billing isolation bypass: a budget-limited delegated/BYOP API key can spend past its `pollenBalance` cap against the owner's full account wallet)
- **Affected (HEAD `55c52b2`):**
  - `gen.pollinations.ai/src/routes/realtime.ts:915-934, 967-1007, 1594, 1624-1641`
  - `shared/billing/track-helpers.ts:284-365`
- **Fix branch:** `solution200-realtime-apikey-budget-cap` (`6a36a16`, off `origin/main` `55c52b2`) — fork PR [#228](https://github.com/NamanSoni78/pollinationsai/pull/228)
- **Dedup:** Checked `issues/` through #199; #31 covered negative-balance settlement floor and #101 covered initial reservation leaks — neither enforced `apiKeyPollenBalance` inside `fundSession()` during active realtime sessions.

## Root cause

`reserveSessionFunds` places an initial `walletHold` (`$0.25`) on the user's wallet and reserves only the initial preflight estimate against the API key's `pollenBalance`. During the session, `fundSession` (`realtime.ts:967-1007`) only checks `spent <= hold.amount` and calls `raiseWalletHold(...)` — it never checks `tracking.apiKeyPollenBalance` and never calls `atomicReserveApiKeyBalance` to grow `tracking.apiKeyReservedAmount`. At session close, `handleBalanceDeduction` settles the entire accumulated `totalPrice` from the user's account wallet before clamping the API key balance to `0`.

## Safe offline verification ($0 live spend)

Verified statically and via offline Node `node --test` check (`test_200.mjs`) against `gen.pollinations.ai/src/routes/realtime.ts`:
- **RED on pristine `55c52b2`:** `fundSession` neither imports nor invokes `atomicReserveApiKeyBalance` and returns early whenever `spent <= hold.amount` even if the API key cap is smaller than `UNSIZED_HOLD`.
- **GREEN on `solution200-realtime-apikey-budget-cap` (`6a36a16`):** `fundSession` checks `tracking.apiKeyPollenBalance` before the `spent <= hold.amount` early return, reserves the incremental delta via `atomicReserveApiKeyBalance`, stops the session immediately on `!keyRes.ok`, and updates both `tracking.apiKeyReservedAmount` and `c.var.balance.apiKeyReservation.amount`.

## Fix

In `gen.pollinations.ai/src/routes/realtime.ts`, import `atomicReserveApiKeyBalance` from `@shared/billing/deduction.ts` and enforce incremental API key budget reservations in `fundSession()` ahead of `raiseWalletHold()`.
