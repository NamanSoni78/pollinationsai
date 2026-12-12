# Issue #262: Cloudflare Sites & Dispatch-Script `fetch()` Missing Timeouts, `redirect: "manual"`, 502 Wrapping, and Bounded Error Reads

- **Severity:** High (Credential-Bearing Redirect Risk / Worker Hang / Unbounded Error-Body Memory Exhaustion / 404 Stream Leak)
- **Affected Files:**
  - `enter.pollinations.ai/src/services/dispatch-script.ts` (`cloudflareFetch`, `readBoundedText`, `requireCloudflareSuccess`)
  - `enter.pollinations.ai/src/services/sites.ts` (`startSiteUpload`, `uploadSiteFiles`, `publishSite`, `deleteSite`, `removeUserSites`)
- **Base Commit:** `upstream/main` @ `437840881` (`chore: release SDK 5.1.0-alpha.50 and CLI 0.1.108 (#22023)`)
- **Fix Branch:** `solution262-sites-dispatch-fetch-timeouts-redirects-and-error-cap` (`74782cf31`)
- **Pull Request:** https://github.com/NamanSoni78/pollinationsai/pull/281

## Root Cause
All five Cloudflare Workers for Platforms API calls in `enter.pollinations.ai/src/services/sites.ts` carry privileged bearer credentials (`CODE_AGENT_DEPLOY_API_TOKEN` or upload session JWTs) via raw `fetch()`, and error handling delegates to `requireCloudflareSuccess` in `dispatch-script.ts`:
1. **Default redirect following (no `redirect: "manual"`)**: 3xx responses could redirect outbound requests while carrying `Authorization: Bearer <token|jwt>`.
2. **No `AbortSignal.timeout(...)`**: Stalled Cloudflare API calls could hold Worker connections open indefinitely.
3. **Unhandled network/timeout rejections**: Raw `fetch()` errors propagated without normalizing to `HTTPException(502)`.
4. **Unbounded `await response.json()` in `requireCloudflareSuccess`**: Oversized or streaming error bodies were buffered without a byte cap inside the 128 MB Cloudflare Worker isolate before `.slice(0, 1000)` was applied.
5. **Undrained 404 body in `deleteSite`**: Returning early on `response.status === 404` without cancelling `response.body` leaked the upstream connection.

## Safe Offline Verification (RED → GREEN)
Verification was performed strictly offline in Node 18 (`$0` live API spend):
- **RED:** Confirmed 5 raw `await fetch()` calls in `sites.ts` lacked `redirect: "manual"` and `AbortSignal.timeout`, `deleteSite` did not cancel 404 bodies, and `dispatch-script.ts` invoked unbounded `await response.json()`.
- **GREEN:** Added Vitest regression suite `enter.pollinations.ai/test/sites-dispatch-hardening.test.ts` and ran offline assertions verifying all 5 `sites.ts` calls route through `cloudflareFetch` (`redirect: "manual"`, `AbortSignal`), timeout/network errors wrap into `HTTPException(502)`, `deleteSite` cancels 404 response streams, and `readBoundedText` caps an infinite `ReadableStream` at `65,536` bytes (`64 KiB`) and cancels the stream (`cancelled === true`, `chunks === 4`).

## Remediation
- **`dispatch-script.ts`**: Added `CLOUDFLARE_API_TIMEOUT_MS = 30_000`, `MAX_CLOUDFLARE_ERROR_BODY_BYTES = 64 * 1024`, `cloudflareFetch()` (`redirect: "manual"`, `AbortSignal.timeout`, `HTTPException(502)` wrapping), and `readBoundedText()` (`64 KiB` cap + `reader.cancel()` in `finally`); updated `requireCloudflareSuccess` to parse JSON from bounded text.
- **`sites.ts`**: Routed all 5 Cloudflare API calls through `cloudflareFetch` (with `SITE_UPLOAD_TIMEOUT_MS = 60_000` for asset bucket uploads) and cancelled `response.body` on 404 in `deleteSite`.
- **`enter.pollinations.ai/test/sites-dispatch-hardening.test.ts`**: Added regression tests covering all controls.
