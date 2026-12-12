# Issue 214 — `requireAccountFunds` Missing Atomic `apikey.pollen_balance` Reservation (`e2b.ts` & `mcp.ts`)

- **Severity:** High
- **Target:** `gen.pollinations.ai/src/utils/generation-access.ts` (`lines 149-164`), `gen.pollinations.ai/src/routes/e2b.ts`, `gen.pollinations.ai/src/routes/mcp.ts`
- **Branch:** `solution214-require-account-funds-apikey-reserve`
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/246

## Root Cause
`requireAccountFunds` checked only the in-memory `c.var.auth.apiKey.pollenBalance` snapshot (cached for `VALID_KEY_CACHE_SECONDS = 10` seconds in `valid-api-keys`) and reserved a `wallet_hold` on the user's `pack_balance`, but never called `atomicReserveApiKeyBalance`. Both `e2b.ts` and `mcp.ts` then settled via `handleBalanceDeduction` with hardcoded `apiKeyReservedAmount: 0`, allowing budget-capped API keys (including x402 prepaid and BYOP keys) to bypass their budget cap concurrently or sequentially within the 10-second cache window and drain the underlying account's `pack_balance`.

## Fix
- Extended `requireAccountFunds` to atomically reserve `apikey.pollen_balance` via `atomicReserveApiKeyBalance`, releasing the `wallet_hold` and throwing `keyReservationFailed` on failure, and returning `AccountFundsHold` (`WalletHold & { apiKeyReservedAmount: number }`).
- Added `releaseAccountFundsHold` to release both the wallet hold and any unused API key reservation cleanly without double-refunding.
- Updated `e2b.ts` and `mcp.ts` to pass `hold?.apiKeyReservedAmount ?? 0` into `handleBalanceDeduction` and zero it after settlement.

## Offline Verification
- Verified TypeScript transpile cleanly via `esbuild` on `generation-access.ts`, `e2b.ts`, and `mcp.ts` ($0 live spend, no production probes).
