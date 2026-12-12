# Issue 213: `requireAccountFunds` Omits `apiKey.pollenBalance` Reservation on `/e2b` and `/mcp`

- **Severity:** High (concurrent API-key budget bypass)
- **Target:** `gen.pollinations.ai/src/utils/generation-access.ts:149-164`, `gen.pollinations.ai/src/utils/wallet-hold.ts`, `gen.pollinations.ai/src/routes/e2b.ts:415, 456`, `gen.pollinations.ai/src/routes/mcp.ts:148, 360`
- **Fix Branch:** `solution213-require-account-funds-apikey-reservation` (`aae4677`, based on `upstream/main` `55c52b2`)

## Root Cause
Unlike model generation routes, `requireAccountFunds` only performed a read-only check on `apiKey.pollenBalance` and reserved a `wallet_hold` on `user`, never calling `atomicReserveApiKeyBalance`. Both `e2b.ts` and `mcp.ts` passed `apiKeyReservedAmount: 0` into `handleBalanceDeduction`, allowing concurrent `/sandboxes` or `/mcp` requests on a budgeted API key to observe the same un-decremented budget at preflight and overspend the key's cap.

## Fix
- In `requireAccountFunds`, atomically reserve `keyTarget` via `atomicReserveApiKeyBalance` whenever `apiKey.pollenBalance` is finite (releasing the wallet hold and throwing `keyReservationFailed` if the key budget cannot cover it), returning `apiKeyReservedAmount` on the `WalletHold`.
- Exported `releaseAccountFunds` to refund both the wallet hold and reserved key budget on rollback, and wired `e2b.ts` and `mcp.ts` to use it and pass `hold?.apiKeyReservedAmount ?? 0` into `handleBalanceDeduction`.
- Verified syntax via `esbuild` across all four modified files.
