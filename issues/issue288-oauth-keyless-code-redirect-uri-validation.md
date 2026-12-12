# Issue 288: Keyless OAuth `/api/oauth/code` Skips `redirectUri` Scheme and Format Validation

- **Severity:** High
- **Branch:** `solution288-oauth-keyless-code-redirect-uri-validation`
- **Commit:** `02528719a`
- **Affected File:** `enter.pollinations.ai/src/routes/oauth.ts` (`POST /code`)

## Summary
When `body.clientId` was omitted in `POST /api/oauth/code`, the handler skipped all `redirectUri` validation beyond `z.string().min(1)`, allowing authorization codes to be minted for unsafe schemes (`javascript:`, non-loopback `http://`) or URIs containing `#` fragments or embedded URLs.

## Defensive Fix
- Added an `else` branch in `POST /code` that calls `validateRedirectUriFormat(body.redirectUri)` from `@shared/auth/api-key-creation.ts`, enforcing the same `https://` / loopback `http://` and fragment-free rules used by registered clients.

## Offline Verification
- Bundled `oauth.ts` with `esbuild` and tested keyless `POST /code`:
  - **RED:** `javascript:alert(1)`, `http://evil.example/cb`, and `https://good.example/cb#frag` all returned `200` with a code.
  - **GREEN:** All three return `400`, while `https://good.example/cb` and `http://127.0.0.1:8080/cb` return `200`.
