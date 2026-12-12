# Issue #282: Stripe Tinybird Webhook & GitHub Profile Sync Fetch Hardening

- **Branch**: `solution282-enter-stripe-webhook-and-auth-sync-fetch-hardening` (`0ae87ac`)
- **PR**: [#312](https://github.com/NamanSoni78/pollinationsai/pull/312)
- **Affected Files**:
  - `enter.pollinations.ai/src/routes/stripe-webhooks.ts`
  - `enter.pollinations.ai/src/auth.ts`

## Vulnerability / Bug
1. `sendStripeEventToTinybird()` in `enter.pollinations.ai/src/routes/stripe-webhooks.ts` sent authenticated Tinybird ingestion requests without `redirect: "manual"` or a timeout, read error bodies via unbounded `response.text()`, and never drained/cancelled OK response bodies in Cloudflare Workers.
2. `[github-profile-sync]` in `enter.pollinations.ai/src/auth.ts` interpolated `githubId` directly into the GitHub API URL without numeric validation, lacked `redirect: "manual"` and a timeout, and left non-OK response bodies uncancelled.

## Impact
- Unbounded error reads or leaked/unclosed response streams can stall Cloudflare Workers connections during webhook or OAuth sign-in flows.
- Missing `redirect: "manual"` on authenticated Tinybird/GitHub calls risks credential leakage on unexpected redirects, and unvalidated `githubId` interpolation permits path-segment injection if malformed data reaches the sync hook.

## Fix
- Added `redirect: "manual"`, `AbortSignal.timeout(10_000)`, a 1024-byte `readBoundedErrorText()` helper cancelling unread tails, and `await response.body?.cancel()` on OK responses in `stripe-webhooks.ts`.
- Added positive safe-integer validation on `githubId`, `redirect: "manual"`, `AbortSignal.timeout(10_000)`, and `await res.body?.cancel()` on non-OK responses in `auth.ts`.

## Verification
- Offline `node --test` harness (`2/2` RED → GREEN, `$0` live spend).
