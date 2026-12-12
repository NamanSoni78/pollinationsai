# Issue 326 — Unthrottled Stripe API amplification on the session-authenticated read routes: one cookie spends the account's Stripe API quota

- **Severity:** High — money-path availability (billing UI, checkout polling, webhook crediting, auto top-up) + platform quota burn
- **Target:** `enter.pollinations.ai/src/routes/stripe.ts` @ `origin/main` `4378408` (routes at :100/:175/:247; fan-out helpers in `src/utils/stripe-billing/{billing-overview,auto-top-up}.ts` and `src/utils/stripe-billing/customer.ts`)
- **Base Commit:** `43784088107b9af211337ad930a1a113ddd15287`
- **Status:** Confirmed offline (mock-based differential against the repo's own integration harness; $0, no live API calls — the bounty key was never needed)
- **Fix Branch:** `solution326-stripe-read-route-limiters` (`2b13734c9f`, off `origin/main`) — fork PR [#374](https://github.com/NamanSoni78/pollinationsai/pull/374)
- **Dedup:** #204 covers the *auth/CSRF/banned/staging* class on these exact routes (its fix mounts central auth, no limiter); #312 is Tinybird analytics ingest; #148/#121/#311/#97/#275/#295 are other routes'/IPv6 limiter gaps; #23/#271/#282 are refunds/webhook hardening. No ledger entry covers Stripe API *quota* amplification — verified against the full 358-issue ledger.

## Root cause

Three session-authenticated routes each trigger live Stripe API calls with no route-level rate limit:

- **`GET /api/stripe/checkout/sessions/:sessionId`** (`stripe.ts:100`): `requireSessionUser` (better-auth session cookie only — no API-key path on this router), then a D1 credit check, then `stripe.checkout.sessions.retrieve` fires for the **attacker-chosen** `cs_*` id *before* the ownership check (`:126`), plus `stripe.paymentIntents.retrieve` (`:142`) on complete/unpaid sessions → 1–2 live reads per request, even for garbage ids.
- **`GET /api/stripe/billing`** (`stripe.ts:175`): `getBillingOverview` = `customers.retrieve` + `paymentMethods.retrieve` + `customers.listPaymentMethods(limit 20)` + `customers.listTaxIds(limit 10)` (+ `invoices.retrieve` when a pending attempt exists) → 3–5 live reads per request.
- **`PATCH /api/stripe/auto-top-up`** (`stripe.ts:247`): the disable path is idempotent and side-effect-free (D1 update + full `getBillingOverview` = 3–5 reads); the enable path adds `customers.create` (write) + `customers.retrieve` + `paymentMethods.retrieve` + overview → up to 1 write + 7 reads per request, infinitely replayable.

The only generic layers that bound them are `SESSION_COOKIE_RATE_LIMITER` (300 req/min **per session token** — each sign-in mints a fresh token, so the limiter is keyed per-token, not per-user) and `EDGE_RATE_LIMITER` (600/10s per IP per Cloudflare location — multi-IP rotation defeats it). The file's own `limitStripeSession` (`:537`, `ACTION_RATE_LIMITER` 10/60s, key `stripe-session:user:<id>`) is called **only** on checkout-session creation (`:349`) and `POST /billing/portal` (`:192`).

Amplification: one session token at 5 req/s sustained → `/billing` ×4–5 = **20–25 Stripe reads/s per cookie** (20–25% of Stripe's default 100 read/s live-mode quota from a single account); mint ≥12 parallel session tokens from one IP → per-IP edge cap 60 req/s ×4–5 = **240–300 Stripe reads/s ≈ 2.4–3× the account's entire live read quota**, sustained. The reads are shared with checkout creation, the billing portal, webhook-side `saveCheckoutCardAsDefault`, and the internal auto-top-up reconciliation — so quota exhaustion 429s the **money path platform-wide**. The Stripe client sets no `maxNetworkRetries` (no retry amplification, verified `src/utils/stripe.ts:6-10`).

## Safe repro (offline, $0 — mock differential on the repo's own harness)

New integration test `enter.pollinations.ai/test/integration/stripe.test.ts` ("throttles Stripe API amplification on the session-authenticated read routes"), using the existing `test/mocks/stripe.ts` Hono mock (which records every API call in `state.requests`) and a counting limiter mirroring production (first 10 per key succeed):

- Seed the test user with a Stripe customer + default payment method (the repo's own pattern), then fire a 15-burst per route.
- **RED on pristine `4378408`:** all 15 `GET /billing` pass (200), **zero 429s**, ≥60 mock Stripe API calls; all 15 status-poll probes with attacker-chosen `cs_probe_amplification` reach the live retrieve (404 after the API call); all 15 `PATCH /auto-top-up` (disable) trigger the full overview fan-out. Fails exactly as `expected 15 to be 10`.
- **GREEN on the fix branch:** exactly 10 pass + 5×429 per route; billing fan-out ≤ 50 mock calls (10 allowed × 3–5); status fan-out ≤ 30 (10 × 1–2); `Retry-After: 60` on every 429.

## Fix

`solution326-stripe-read-route-limiters` (2 files, +138/−4):

1. New `limitStripeRead(c, userId)` helper in `stripe.ts`, mirroring `limitStripeSession` exactly (same limiter binding, refusal telemetry, 429 + `Retry-After: 60` shape) but keyed `stripe-read:user:${userId}` — a **dedicated allowance**, so purchase-status polling neither rides nor exhausts the session-creation bucket and vice versa.
2. All three routes claim it right after `requireSessionUser`.
3. The existing separation test ("limits all billing session creation … while purchase status stays accessible") is updated to pin the bucket split explicitly: its injected limiter now fails only `stripe-session:*` keys, and the expected call log gains the `stripe-read:user:` entry — proving the status route stays accessible when only the creation bucket is exhausted.

**Tests:** 102/102 in `test/integration/stripe.test.ts` green on the branch; enter `tsc --noEmit` unchanged from the pristine baseline (202 pre-existing `@pollinations/ui` workspace-artifact errors on both sides, zero in `src/`).
