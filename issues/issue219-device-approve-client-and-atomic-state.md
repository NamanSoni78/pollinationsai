# Issue 219 — `POST /api/device/approve` Skips `clientId` Re-Validation and Uses Non-Atomic Status/KV Transitions

- **Severity:** Medium–High (revoked/banned app approval bypass + approve/deny TOCTOU race)
- **Affected:** `enter.pollinations.ai/src/routes/device.ts:37-39, 110-145, 391-469`
- **Base commit:** `pollinations/pollinations` `main` @ `c936d1f` (2026-12-12)
- **Fix branch:** `solution219-device-approve-client-and-atomic-state` (`8459cd0`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/242

## Root Cause

1. **Missing Live Client Check on Approval:** Although `device.ts:38` justifies caching `isKnownDeviceClient()` for 60 seconds at `/code` issuance on the premise that *"Approval checks the app again"*, `POST /api/device/approve` never checks `device.clientId`.
2. **Non-Atomic State Updates & Premature KV Write:** Both `/approve` and `/deny` read the row via `requirePendingDevice` and then run `UPDATE device_code SET status = ... WHERE id = device.id` without guarding `status = 'pending'` and `expires_at > now`. In addition, `/approve` writes `device-key:<deviceCode>` to KV inside `Promise.all` concurrently with the D1 update rather than after confirming the transition won.

## Impact

1. **Revoked/Banned Client Approval Window:** A `device_code` issued before an app's `pk_` was revoked/disabled or its owner was banned (or during the 60s cache window) remains approvable for the full 30-minute code lifetime.
2. **Approve/Deny TOCTOU Race:** Concurrent `/approve` and `/deny` calls can both pass `requirePendingDevice`, allowing a racing `/approve` to overwrite a `denied` row back to `approved` or leave a live `sk_` in KV.

## Safe Offline Verification (`$0` live spend)

- Transpiled `enter.pollinations.ai/src/routes/device.ts` with `esbuild` (`0` errors).
- Verified via offline `node --test` (`2/2` pass) that live client re-validation precedes the atomic D1 `pending` claim, `KV.put` executes only when `meta.changes === 1`, and concurrent `/approve` vs `/deny` allows at most one winner with zero orphan KV entries.

## Fix

- Extract `isActiveDeviceClient(env, clientId)` (uncached D1 check for active `pk_` and unbanned owner) and enforce it in `POST /api/device/approve` when `device.clientId` is present.
- Guard both `/approve` and `/deny` updates with `and(eq(deviceCode.id, device.id), eq(deviceCode.status, "pending"), gt(deviceCode.expiresAt, new Date()))` and reject with `400` when `meta.changes !== 1`.
- Perform `KV.put` in `/approve` strictly after the atomic D1 update succeeds.
