# Issue 273: Device-Flow TOCTOU Races (`/approve` vs `/deny` & Double-Redemption), Optional `client_id` Binding Bypass, and Non-Constant-Time PKCE

- **Severity:** High (AuthN/AuthZ Race Condition & RFC 8628 Client Binding Bypass)
- **Component:** `enter.pollinations.ai/src/routes/device.ts`, `enter.pollinations.ai/src/routes/oauth.ts`
- **Base Commit:** `upstream/main` `4378408`
- **Fix Branch:** `solution273-device-flow-atomic-state-and-client-binding` (`e3cd639`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/341

## Root Cause
1. `POST /approve` updated `deviceCode` without `AND status = 'pending'` and wrote the minted API key to KV concurrently, allowing a race with `POST /deny` to overwrite a denied row back to approved.
2. `exchangeDeviceCode` skipped `client_id` validation when `body.client_id` was omitted (`device.clientId && body.client_id && ...`), violating RFC 8628 §3.4, and deleted `deviceCode` without checking affected rows, allowing concurrent `/token` polls to double-redeem `access_token`.
3. `verifyPkceS256` in `oauth.ts` compared `computed === challenge` non-constant-time.

## Safe Offline Verification (Unit Test)
Verified strictly offline (`$0` live spend) in Node 18 and added regression tests in `enter.pollinations.ai/test/device-and-oauth-hardening.test.ts`.

## Remediation
- Gated `/approve` and `/deny` with atomic `WHERE id = ? AND status = 'pending' RETURNING id` (returning `409` on conflict) and wrote to KV only after the atomic transition.
- Required `body.client_id === device.clientId` whenever `device.clientId` is set, and atomically consumed approved rows via `DELETE ... WHERE id = ? AND status = 'approved' RETURNING id`.
- Replaced `computed === challenge` with constant-time byte XOR comparison in `oauth.ts`.
