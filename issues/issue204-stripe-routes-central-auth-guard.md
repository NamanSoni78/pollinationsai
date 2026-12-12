# Issue 204 — `stripeRoutes` Bypasses Central `auth()` Middleware (CSRF, Banned-User, & Staging Lockdown)

- **Severity:** High
- **Target:** `enter.pollinations.ai/src/routes/stripe.ts`
- **Branch:** `solution204-stripe-routes-central-auth-guard`
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/232

## Root Cause
`stripeRoutes` bypassed the central `auth({ allowSessionCookie: true, allowApiKey: false })` middleware (`enter.pollinations.ai/src/middleware/auth.ts`) and called `createAuth(c.env, c.executionCtx).api.getSession(...)` directly inside `requireSessionUser` (`stripe.ts:553-566`) and `createPackCheckoutSession` (`stripe.ts:339-346`). This skipped three central security invariants:
1. `sentByAnotherOrigin(c.req.raw)` — cross-subdomain CSRF protection for `SameSite=Lax` cookies across `*.pollinations.ai` on `PATCH /api/stripe/auto-top-up`, `POST /api/stripe/billing/portal`, and `POST /api/stripe/checkout/:packKey/session`.
2. `assertNotBanned(result.user)` — banned users retained access to `/auto-top-up`, `/billing`, `/billing/portal`, and `/checkout/sessions/:sessionId`.
3. `assertStagingAccess(c.env, result.user)` — staging allowlist enforcement.

## Fix
- Mounted `const sessionAuth = auth({ allowSessionCookie: true, allowApiKey: false })` on all 6 session-authenticated Stripe routes while keeping `GET /products` public and `POST /auto-top-up/trigger` internal-token-only.
- Replaced `requireSessionUser` and inline `getSession` with `c.var.auth.requireUser()` / `c.var.auth.user`.
- Added regression tests in `enter.pollinations.ai/test/stripe-auth.test.ts`.

## Offline Verification
- Verified TypeScript transpile cleanly via `esbuild` for both `stripe.ts` and `stripe-auth.test.ts` ($0 live spend, no production probes).
