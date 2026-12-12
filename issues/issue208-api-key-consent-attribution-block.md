# Issue 208: Unauthorized `consent` Attribution by API Keys in `POST /api/account/keys`

- **Severity:** High (unauthorized 25% BYOP markup & referral hijacking)
- **Target:** `enter.pollinations.ai/src/routes/account.ts:2086-2191`
- **Fix Branch:** `solution208-api-key-consent-attribution-block` (`5a34bcc`, based on `upstream/main` `55c52b2`)

## Root Cause
`POST /api/account/keys` accepts both dashboard session tokens and API keys (`allowApiKey: true`), but never blocked API-key callers (`c.var.auth.apiKey !== undefined`) from supplying the dashboard-only `consent` field (`{ requestedClientId, redirectUri }`). Because `validateClientRedirectBinding` only checks that `redirectUri` belongs to `requestedClientId`'s own allowlist, any API key with `account:keys` could bind newly created child keys to an arbitrary third-party publishable key (`byopClientKeyId`) and trigger `attributeAppSignup`.

## Impact
An API key with `account:keys` can silently mint keys that charge the victim an unauthorized 25% BYOP markup credited to another app owner, hijack `user.referred_by` on newly created accounts, and spoof `createdVia: "redirect-auth"`.

## Offline Verification
- Code-verified against `enter.pollinations.ai/src/routes/account.ts:2099-2191` and `shared/auth/api-key-creation.ts:173-230, 330-332`.
- Updated `enter.pollinations.ai/test/integration/account-keys.test.ts` to expect `403` with caller budget preserved; `esbuild` transpile clean.

## Fix
Rejected `consent` with HTTP `403` whenever `c.var.auth.apiKey` is present (`"App authorization consent requires a dashboard session"`).
