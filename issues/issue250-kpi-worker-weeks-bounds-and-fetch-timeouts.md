# Issue 250 — `operations/dashboards/kpi`: Negative `weeks_back` Bypass, Missing Fetch Deadlines/Error Caps, and Un-Normalized Auth Path Gate

- **Severity:** Medium-High (Availability / cache pollution / Worker stall & auth path normalization)
- **Affected:** `operations/dashboards/kpi/worker/kpi.ts` and `operations/dashboards/kpi/worker/index.ts` at upstream `pollinations/pollinations` HEAD `15c191d`
- **Fix branch:** `solution250-kpi-worker-weeks-bounds-and-fetch-timeouts` (based on `upstream/main` `15c191d`)
- **PR:** fork [#268](https://github.com/NamanSoni78/pollinationsai/pull/268)

## Root Cause

1. **Unclamped lower bound in `parseWeeksBack()`:** `kpi.ts` capped the upper bound (`MAX_WEEKS_BACK = 20`) via `Math.min(...)` but never clamped negative numbers. Passing `?weeks_back=-500` forwarded negative `weeks_back`/`days_back` values to Tinybird (`weekly_retention`, `daily_stripe_revenue`) and cached arbitrary negative query keys in Cloudflare's `admin-kpi` edge cache.
2. **Missing fetch timeouts and unbounded error body reads:** Both `fetchTinybird()` (which can loop across up to 21 weeks × 2 retries in `fetchTinybirdByWeek`) and `fetchPublicGithub()` called `fetch()` with no `AbortSignal.timeout(...)`, and `fetchTinybird()` buffered unbounded error bodies via `await res.text()`.
3. **Un-normalized auth prefix gate:** `kpi/worker/index.ts` checked raw `c.req.path.startsWith("/api/")` and `startsWith("/auth/")` without decoding or collapsing slashes.

## Offline Verification (Unit Tests, $0 Live Spend)

- **RED on pristine `15c191d`:** `GET /retention?weeks_back=-500` forwarded `weeks_back=-500` to Tinybird with `init.signal === undefined`.
- **GREEN on `solution250-kpi-worker-weeks-bounds-and-fetch-timeouts`:** `parseWeeksBack` clamps negative values to `0` and oversized values to `20`; `GET /retention?weeks_back=-500` forwards `weeks_back=0` with an `AbortSignal` timeout attached. Regression tests added in `operations/dashboards/kpi/test/worker-bounds.test.ts`.

## Fix

- Clamped `parseWeeksBack()` to `[0, MAX_WEEKS_BACK]` and exported it for direct testing.
- Attached `AbortSignal.timeout(15_000)` to `fetchTinybird()` (with a 4 KiB streaming `readBoundedErrorText` cap) and `AbortSignal.timeout(10_000)` to `fetchPublicGithub()`.
- Added `normalizeRequestPath()` in `operations/dashboards/kpi/worker/index.ts` ahead of `/api` and `/auth` gating.
