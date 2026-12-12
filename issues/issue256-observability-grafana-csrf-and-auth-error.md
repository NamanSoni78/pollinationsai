# Issue #256: Same-Site CSRF on Observability Grafana Editor Proxy and Unhandled `AuthUnavailableError`

- **Severity**: High
- **Target**: `operations/dashboards/observability/src/app.ts`
- **Base Commit**: `4378408` (`origin/main`)
- **Fix Branch**: `solution256-observability-grafana-csrf-and-auth-error` (`7bb4aee`)
- **PR**: https://github.com/NamanSoni78/pollinationsai/pull/271

## Root Cause
1. `createObservabilityApp` authenticates admins via the `SameSite=Lax` `pollinations_session` cookie, strips `Cookie`/`Authorization`/`X-WEBAUTH-*`, injects `X-WEBAUTH-USER: <sub >` and `X-WEBAUTH-ROLE: Editor`, and forwards all HTTP methods (`POST`, `PUT`, `PATCH`, `DELETE`) to the private Grafana container without checking `Origin` or `Sec-Fetch-Site`. Because `SameSite=Lax` cookies are sent on same-site cross-origin requests (e.g., from sibling `*.pollinations.ai` origins), a malicious or compromised sibling subdomain can forge state-changing Grafana Editor requests as a signed-in admin.
2. `auth.getUser(...)` throws `AuthUnavailableError` when `enter`'s `/userinfo` check is temporarily unavailable, and `observability/src/app.ts` did not catch it, converting a graceful `503` (`Retry-After: 10`) into an unhandled `500`.

## Safe Offline Reproduction
Run an isolated `node --test` harness against `operations/dashboards/observability/src/app.ts`:
- Before patch (RED): `POST https://observability.pollinations.ai/grafana/api/dashboards/db` with `Origin: https://evil-subdomain.pollinations.ai` and `Sec-Fetch-Site: same-site` (or missing `Origin`) returned `200` and reached `forward` with `X-WEBAUTH-ROLE: Editor`; `AuthUnavailableError` threw unhandled.
- After patch (GREEN): Cross-origin and missing-`Origin` state-changing requests return `403` without calling `forward`; same-origin `POST` succeeds (`200`) with `X-WEBAUTH-ROLE: Editor`; `AuthUnavailableError` returns `503` with `Retry-After: 10`.

## Fix
- Enforced `Origin === new URL(c.req.url).origin` and `Sec-Fetch-Site` (`same-origin` / `none` when present) on non-safe (`!GET/HEAD/OPTIONS`) requests to `/grafana/*`.
- Caught `AuthUnavailableError` around `auth.getUser(...)` and returned `error.getResponse()`.
- Added regression tests in `operations/dashboards/observability/test/app.test.ts`.
