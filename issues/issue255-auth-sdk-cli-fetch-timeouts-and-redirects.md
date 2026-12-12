# Issue 255: Missing Fetch Timeouts & `redirect: "manual"` in OAuth Flows (`@pollinations/auth`, SDK, `PolliProvider`) and `polli-cli` API Clients

- **Severity:** Medium (Indefinite Hang DoS & OAuth Credential/Code Redirect Hardening)
- **Component:** `packages/auth/src/server.ts`, `packages/sdk/src/client.ts`, `packages/sdk/src/react/PolliProvider.tsx`, `packages/polli-cli/src/lib/{api,errors}.ts`
- **Base Commit:** `upstream/main` `4378408`
- **Fix Branch:** `solution255-auth-sdk-cli-fetch-timeouts-and-redirects` (`45c816b`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/278

## Root Cause
1. `packages/auth/src/server.ts`: `finishLogin()` omitted `AbortSignal.timeout(10_000)` on OAuth token exchange (unlike sibling `currentUser()`), and both `currentUser()` and `finishLogin()` omitted `redirect: "manual"` while sending bearer tokens / authorization codes + PKCE verifiers.
2. `packages/sdk/src/client.ts` (`authorizeDevice`) & `packages/sdk/src/react/PolliProvider.tsx` (`exchangeAuthorizationCode`): OAuth device/token fetches omitted `redirect: "manual"` and per-request timeouts.
3. `packages/polli-cli/src/lib/api.ts` (`gen`) & `packages/polli-cli/src/lib/errors.ts` (`genFetch`): defaulted to no request timeout when callers omitted `signal`.

## Safe Offline Verification (Unit Test)
Verified strictly offline (`$0` live spend; no live endpoints probed) in Node 18 and added regression test in `packages/auth/test/fetch-hardening.test.ts`.

## Remediation
- Enforced `redirect: "manual"` and `AbortSignal.timeout(10_000)` in `packages/auth/src/server.ts`.
- Enforced `redirect: "manual"` and per-request `15_000 ms` timeout (composed via `AbortSignal.any`) in `authorizeDevice()` and `exchangeAuthorizationCode()`.
- Enforced default `60_000 ms` (`api.ts`) and `120_000 ms` (`errors.ts`) timeouts composed with caller `signal` via `AbortSignal.any`.
