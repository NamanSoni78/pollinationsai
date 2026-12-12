# Issue 249 — `operations/dashboards/economics`: Un-Normalized Path Prefix Check Allows Unauthenticated Bypass of `/private/*` Admin Asset Gate & Missing Tinybird Fetch Timeout

- **Severity:** High (Unauthenticated access to admin-only financial dashboard assets + availability)
- **Affected:** `operations/dashboards/economics/web/worker/index.ts`, `operations/dashboards/economics/web/wrangler.toml`, `operations/dashboards/economics/web/worker/economics.ts` at upstream `pollinations/pollinations` HEAD `15c191d`
- **Fix branch:** `solution249-economics-private-asset-auth-bypass` (based on `upstream/main` `15c191d`)
- **PR:** fork [#267](https://github.com/NamanSoni78/pollinationsai/pull/267)

## Root Cause

1. **Path-normalization bypass on `/private/*` static asset gate:** `operations/dashboards/economics/web/vite.config.ts` bundles the confidential `provider-registry` chunk into `dist/private/provider-registry-*.js`, gated behind admin OAuth in `worker/index.ts`. However, `worker/index.ts` checked raw un-decoded `c.req.path.startsWith("/private/")`. Unauthenticated requests using leading double slashes (`//private/...`), percent-encoding (`/%70rivate/...`), dot-segments (`/%2e/private/...`), or uppercase (`/PRIVATE/...`) failed `startsWith("/private/")`, bypassed `auth.getUser()`, and forwarded directly to `c.env.ASSETS.fetch(c.req.raw)` without `Cache-Control: private, no-store`. Additionally, `wrangler.toml` used `run_worker_first = ["/auth/*", "/api/*", "/private/*"]` instead of `true`.
2. **Missing fetch deadline on Tinybird pipe proxy:** `operations/dashboards/economics/web/worker/economics.ts` called `fetch(url.toString(), ...)` with no `AbortSignal.timeout(...)` (unlike `planning.ts`, which enforces 15s deadlines).

## Offline Verification (Unit Tests, $0 Live Spend)

- **RED on pristine `15c191d`:** Sending unauthenticated `GET //private/provider-registry.js`, `GET /%70rivate/provider-registry.js`, and `GET /PRIVATE/provider-registry.js` to `worker/index.ts` bypassed the auth middleware and returned `200` from mocked `ASSETS.fetch`.
- **GREEN on `solution249-economics-private-asset-auth-bypass`:** All encoded, double-slash, dot-segment, and case variants return `401` with `0` `ASSETS.fetch` calls; malformed percent-encoding returns `400`; public assets (`/assets/app.js`) still serve normally (`200`). Regression tests added in `operations/dashboards/economics/web/worker/auth-gate.test.ts`.

## Fix

- Added `normalizeRequestPath()` in `worker/index.ts` to iteratively percent-decode (rejecting malformed encoding and NUL bytes with `400`), normalize backslashes/duplicate slashes, resolve dot-segments, and case-fold before checking `/private`, `/api`, and `/auth` prefixes.
- Set `run_worker_first = true` in `wrangler.toml`.
- Added `signal: AbortSignal.timeout(15_000)` to Tinybird pipe `fetch()` in `worker/economics.ts`.
