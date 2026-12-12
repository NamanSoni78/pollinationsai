# Issue 218 — `packages/auth`: Unsigned OAuth Flow Cookie (`pollinations_oauth_flow`) Allows Cross-Subdomain State Forgery & Missing Token-Exchange Timeout

- **Severity:** High (Authentication / OAuth CSRF & session fixation on Pollinations admin dashboards + availability)
- **Affected:** `packages/auth/src/server.ts` (`startLogin`, `finishLogin`, `Flow`) at upstream `pollinations/pollinations` HEAD `c936d1f`
- **Fix branch:** `solution218-auth-signed-oauth-flow-cookie` (based on `upstream/main` `c936d1f`)
- **PR:** fork [#253](https://github.com/NamanSoni78/pollinationsai/pull/253)

## Root Cause

1. **`pollinations_oauth_flow` is unsigned and unbound to origin or expiry.** While `packages/auth/src/server.ts` signs `pollinations_session` with HMAC-SHA256 (`${payload}.${await sign(payload)}`) and binds `aud` and `exp`, `startLogin()` wrote `pollinations_oauth_flow` as raw unsigned base64url JSON (`encodeJson(flow)`). `finishLogin()` decoded `storedFlow` without verifying any HMAC signature, origin (`aud`), or expiry (`exp`). Any sibling origin able to set a cookie scoped to the dashboard callback path can supply a forged `state`, `verifier`, and `returnTo`, bypassing OAuth `state` CSRF validation.
2. **Unbounded token-exchange fetch.** `currentUser()` passes `signal: AbortSignal.timeout(10_000)` and catches network errors into `AuthUnavailableError`, whereas `finishLogin()` called `requestFetch(tokenUrl, ...)` with no `AbortSignal.timeout` and no `try/catch`, allowing an upstream stall to hang the callback or surface an unhandled 500.

## Offline Verification (Unit Tests, $0 Live Spend)

- **RED on pristine `c936d1f`:** Sending a callback request carrying an unsigned base64url JSON `pollinations_oauth_flow` cookie matching `state` bypassed validation and invoked the mocked `/api/auth/oauth2/token` endpoint (`tokenCalls === 1`).
- **GREEN on `solution218-auth-signed-oauth-flow-cookie`:** Unsigned, tampered-signature, and cross-origin (`aud` mismatch) flow cookies all redirect to `/?auth_error=invalid_state` with `tokenCalls === 0`; valid signed flows complete normally, pass an `AbortSignal` to `/api/auth/oauth2/token`, and map fetch/timeout errors to `/?auth_error=unavailable`. Regression tests added to `packages/auth/test/server.test.ts`.

## Fix

- Added `aud: requestUrl.origin` and `exp: now + FLOW_MAX_AGE_SECONDS` to `Flow`.
- HMAC-signed `pollinations_oauth_flow` in `startLogin()` and verified `[payload, signature, extra]`, `aud`, and `exp` in `finishLogin()` before calling the token endpoint.
- Added `signal: AbortSignal.timeout(10_000)` and `try/catch` error mapping to `requestFetch(tokenUrl, ...)`.
