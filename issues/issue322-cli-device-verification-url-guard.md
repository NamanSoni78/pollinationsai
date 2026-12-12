# Issue 322 — Unvalidated `verification_uri_complete` Passed Directly to OS Launcher `open()` (`packages/polli-cli`)

- **Severity:** High (Arbitrary OS protocol/URI launch and cross-origin phishing via unvalidated device-flow response)
- **Affected:**
  - `packages/polli-cli/src/commands/auth.ts:81-90` (`pollForToken` fetch follows redirects by default)
  - `packages/polli-cli/src/commands/auth.ts:187-225` (`loginWithDeviceFlow` fetch lacks `redirect: "manual"` / timeout and passes `deviceResp.verification_uri_complete` directly to `open(url)`)
- **Base commit:** `pollinations/pollinations` `main` @ `43784088` (2026-12-12)
- **Fix branch:** `solution322-cli-device-verification-url-guard` (`c32fed3f`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/368

## Root Cause

`loginWithDeviceFlow()` trusts `deviceResp.verification_uri_complete` verbatim from `/api/device/code` and passes it straight to `open(url)` without checking string type, ASCII control characters, URL scheme, embedded credentials, or origin equality with `ENTER_URL`. Both `/api/device/code` and `/api/device/token` fetches also follow redirects by default, and `/api/device/code` lacked a timeout.

## Impact

If `POLLINATIONS_ENTER_URL` points to an untrusted endpoint or an upstream/redirect response is tampered with, `open(url)` can invoke arbitrary OS protocol handlers (`file://`, `smb://`, `ms-msdt:`, etc.) or open a cross-origin phishing page during `polli auth login`.

## Safe Offline Verification (`$0` live spend)

- Appended regression tests to `packages/polli-cli/src/commands/auth.test.ts` and verified offline via `esbuild` + `node --test`:
  - Accepts same-origin `https://` URLs and loopback `http://` URLs only when `ENTER_URL` itself is loopback `http://`.
  - Rejects `file:`, `javascript:`, `smb:`, `ms-msdt:`, non-loopback `http:`, cross-origin URLs, embedded credentials, control characters, and non-strings.

## Fix

- Exported `validateVerificationUrl(rawUrl, enterUrl)` in `packages/polli-cli/src/commands/auth.ts` and enforced it before printing or calling `open(url)`.
- Added `redirect: "manual"` to both `/api/device/code` and `/api/device/token` fetches and `signal: AbortSignal.timeout(15_000)` to `/api/device/code`.
- Added unit tests in `packages/polli-cli/src/commands/auth.test.ts`.
