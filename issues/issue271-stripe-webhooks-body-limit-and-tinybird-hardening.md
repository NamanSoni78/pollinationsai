# Issue #271: Unauthenticated Stripe Webhook Pre-Signature Body Buffering DoS & Unhardened Tinybird Ingest Fetch

- **Severity:** High (Unauthenticated Worker Memory Exhaustion / DoS / Credential & PII Redirect Risk / Unbounded Error-Body Read)
- **Affected Files:**
  - `enter.pollinations.ai/src/routes/stripe-webhooks.ts` (`POST /webhooks/stripe`, `sendStripeEventToTinybird`)
- **Base Commit:** `upstream/main` @ `437840881` (`chore: release SDK 5.1.0-alpha.50 and CLI 0.1.108 (#22023)`)
- **Fix Branch:** `solution271-stripe-webhooks-body-limit-and-tinybird-hardening` (`89269cadf`)
- **Pull Request:** https://github.com/NamanSoni78/pollinationsai/pull/302

## Root Cause
1. **Unbounded pre-signature body buffering on public `POST /webhooks/stripe`**: Mounted directly on `api.ts` without any `bodyLimit` middleware, `POST /webhooks/stripe` invoked `const payload = await c.req.text();` *before* checking for the `stripe-signature` header. Any unauthenticated caller could send a multi-megabyte request (even without a `stripe-signature` header) and force the 128 MB Cloudflare Worker isolate to buffer the full body in memory.
2. **Unhardened `sendStripeEventToTinybird()`**: The outbound `fetch(tinybirdUrl, ...)` carried `Authorization: Bearer ${TINYBIRD_INGEST_TOKEN}` and full Stripe payment/customer PII with no `redirect: "manual"`, no `AbortSignal.timeout(...)`, unbounded `await response.text()` on error responses, and no `response.body?.cancel()` on OK responses.

## Safe Offline Verification (RED → GREEN)
Verification was performed strictly offline in Node 18 (`$0` live API spend):
- **RED:** Confirmed `stripe-webhooks.ts` lacked `bodyLimit`, called `await c.req.text()` before reading `c.req.header("stripe-signature")`, lacked `redirect: "manual"` and `AbortSignal.timeout` on `sendStripeEventToTinybird`, and called unbounded `await response.text()`.
- **GREEN:** Added Vitest regression suite `enter.pollinations.ai/test/stripe-webhooks-hardening.test.ts` and verified offline in Node 18:
  - `bodyLimit` enforces `MAX_STRIPE_WEBHOOK_BODY_BYTES = 1 MiB` (returns `413`).
  - `stripe-signature` is validated before `await c.req.text()` (returns `400` without buffering).
  - `sendStripeEventToTinybird` passes `redirect: "manual"` and `AbortSignal.timeout(5_000)`, cancels OK bodies, and `readBoundedStripeTinybirdError` caps an infinite `ReadableStream` at `16,384` bytes (`16 KiB`) and cancels the stream (`cancelled === true`, `chunks === 4`).

## Remediation
- Added `bodyLimit({ maxSize: MAX_STRIPE_WEBHOOK_BODY_BYTES, onError: (c) => c.json({ error: "Payload too large" }, 413) })` (`1 MiB`) to `POST /webhooks/stripe`.
- Moved `c.req.header("stripe-signature")` check ahead of `await c.req.text()`.
- Added `redirect: "manual"`, `signal: AbortSignal.timeout(STRIPE_TINYBIRD_INGEST_TIMEOUT_MS)` (`5_000` ms), `readBoundedStripeTinybirdError` (`16 KiB` cap + `reader.cancel()` in `finally`), and `response.body?.cancel()` on OK responses in `sendStripeEventToTinybird`.
- Added regression suite in `enter.pollinations.ai/test/stripe-webhooks-hardening.test.ts`.
