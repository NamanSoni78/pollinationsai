# Issue 225: Unsigned, Unbound, Non-Expiring OAuth Flow Cookie & Unbounded Token Exchange Fetch

- **Severity:** High
- **Affected Files:**
  - `packages/auth/src/server.ts` (`Flow`, `startLogin`, `finishLogin`)
- **Fix Branch:** `solution225-auth-oauth-flow-cookie-signing-and-aud` (`4b0dfea`)
- **Base Commit:** `origin/main` (`c936d1f`)

## Root Cause
Unlike `pollinations_session`, the `pollinations_oauth_flow` cookie in `packages/auth/src/server.ts` was stored as raw unsigned base64url JSON (`encodeJson(flow)`) without an HMAC signature, `aud` origin binding, or server-side `exp` timestamp check. Additionally, the `POST` to `tokenUrl` in `finishLogin` omitted `AbortSignal.timeout(10_000)` and uncaught network/timeout errors escaped without clearing the flow cookie.

## Impact
Any sibling `*.pollinations.ai` subdomain or cookie-tossing vector could forge a valid `pollinations_oauth_flow` cookie with attacker-chosen `state` and PKCE `verifier` to mount Login CSRF against admin dashboards (`kpi`, `economics`, `observability`), or replay a captured flow cookie across origins or past its intended 10-minute window. A stalled upstream token endpoint could also hang the Worker indefinitely.

## Fix
1. Extended `Flow` with `aud: string` and `exp: number`.
2. In `startLogin`, populated `aud: requestUrl.origin` and `exp: now + FLOW_MAX_AGE_SECONDS` and stored `${flowPayload}.${await sign(flowPayload)}`.
3. In `finishLogin`, required a valid HMAC signature via `verify()`, verified `flow.aud === requestUrl.origin` and `flow.exp > now`, and added `signal: AbortSignal.timeout(10_000)` with a `try/catch` returning `authError("OAuth token exchange failed", 502, clearFlow)`.

## Offline Verification
- Bundled `packages/auth/src/server.ts` with `esbuild` and verified in Node 24 (`test_219.mjs`):
  - **Before (RED):** Forged unsigned `pollinations_oauth_flow` cookie was accepted and redirected to `https://kpi.pollinations.ai/`.
  - **After (GREEN):** Forged unsigned cookies and cross-origin replayed signed cookies redirect with `auth_error=invalid_state`; valid same-origin flows succeed and pass an `AbortSignal` to `tokenUrl`.
- **Live-probe spend:** `$0` (strictly offline).
