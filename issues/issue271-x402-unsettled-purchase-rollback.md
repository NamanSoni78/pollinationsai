# Issue 271 — Unsettled `x402` Payment Failures Leak Orphaned `$0` API Keys & Permanently Brick Valid Retries (`409 Conflict`)

- **Severity:** High (unauthenticated D1/holding-account exhaustion + permanent `409` lockout of unsettled payments)
- **Affected:** `enter.pollinations.ai/src/routes/x402-keys.ts:215-236` and `enter.pollinations.ai/src/services/x402-key-purchases.ts:109-147`
- **Base commit:** `pollinations/pollinations` `main` @ `4378408` (2026-12-12)
- **Fix branch:** `solution255-x402-unsettled-purchase-rollback` (`d06a9c7`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/298

## Root Cause

`weftPaymentMiddlewareHono` invokes `next()` (which calls `preparePurchase()`, creating a `$0` `apikey` under `X402_HOLDING_USER_ID` and inserting an uncredited `x402_key_purchase` row) before calling the facilitator's `/settle` endpoint. When `/settle` fails (`402` or missing `payment-response`), `x402-keys.ts` returns without deleting either row. Because lines `168-175` reject any existing `x402_key_purchase` row regardless of `credited_at`, that `payment_id` is permanently burned.

## Impact

1. Unauthenticated callers whose authorization fails `/settle` permanently leak orphaned `$0` `apikey` rows on the shared holding account and uncredited `x402_key_purchase` rows.
2. Legitimate buyers hitting a transient facilitator/RPC settlement error cannot retry the unsettled authorization (`409 PAYMENT_USED`).

## Safe Offline Verification (`$0` live spend)

- Offline `esbuild` transpile of both modified TypeScript files (`0` errors).
- Offline `node --test` (`1/1` pass) verifying `abortUnsettledPurchase` deletes only `credited_at IS NULL` purchases and `pollen_balance = 0` keys, preserving settled rows.

## Fix

- Add `abortUnsettledPurchase(db, id, keyId)` in `x402-key-purchases.ts` using `db.batch`.
- Call it in `x402-keys.ts` when `issued` is set and `!c.res.ok || !c.res.headers.has("payment-response")`, strictly preserving the post-settlement `503`/`409` invariant.
