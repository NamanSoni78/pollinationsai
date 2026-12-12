# Issue 287: OAuth Device Token Exchange Client-ID Binding Bypass and Non-Atomic Single-Use Redemption

- **Severity:** High
- **Branch:** `solution287-device-token-client-id-binding-and-atomic-redemption`
- **Commit:** `2bd736596`
- **Affected File:** `enter.pollinations.ai/src/routes/device.ts` (`exchangeDeviceCode`)

## Summary
1. `exchangeDeviceCode` only checked `body.client_id !== device.clientId` when both values were truthy, allowing callers to omit `client_id` (or pass `""`) on a client-bound device code and bypass RFC 8628 §3.4 client binding.
2. When redeeming an `approved` device code, `exchangeDeviceCode` performed an unconditioned `DELETE` on `device_code` without `RETURNING` or status verification, allowing concurrent token polls to observe the same KV payload and return the plaintext `access_token` more than once.

## Defensive Fix
- Enforce exact bidirectional `client_id` equality: `(body.client_id ?? "") !== (device.clientId ?? "")`.
- Atomically consume the `approved` row in D1 via `DELETE ... WHERE id = ? AND status = 'approved' RETURNING id`, returning `400 invalid_grant` if already consumed, before deleting the KV key and returning the token.

## Offline Verification
- Bundled `device.ts` with `esbuild` and tested `exchangeDeviceCode` against mocked D1/KV:
  - **RED:** Omitted `client_id` returned `200` with `access_token`; two concurrent polls both returned `200`.
  - **GREEN:** Omitted `client_id` returns `400 invalid_client`; concurrent polls yield exactly one `200` and one `400 invalid_grant`.
