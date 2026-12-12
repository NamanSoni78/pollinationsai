# Issue 232: Unpinned Credentialed Polling URLs & Redirect Following Across Replicate, Fal 3D, and OpenRouter Video Clients

- **Severity:** High
- **Affected Files:**
  - `gen.pollinations.ai/src/image/utils/replicateClient.ts` (`runReplicatePrediction`, `replicateFetch`)
  - `gen.pollinations.ai/src/model3d/models/falClient.ts` (`runFalJobResponse`, `falFetch`)
  - `gen.pollinations.ai/src/image/models/openRouterVideoModel.ts` (`pollVideo`)
- **Fix Branch:** `solution232-provider-polling-url-origin-and-redirect-pinning` (`100b773`)
- **Base Commit:** `origin/main` (`4090ef7`)

## Root Cause
All three asynchronous generation clients trusted provider-returned polling/status/cancel URLs (`prediction.urls.get`/`cancel`, `submission.status_url`/`response_url`, and `submitted.polling_url`) and forwarded `Authorization` headers carrying server-side provider secrets (`REPLICATE_API_TOKEN`, `FAL_KEY`, `OPENROUTER_API_KEY`) without verifying the URL origin or disabling automatic redirects (`redirect: "manual"`). Additionally, `falFetch` and `pollVideo` omitted per-request `AbortSignal.timeout`.

## Impact
A compromised upstream response, proxy, or HTTP 3xx redirect could redirect credentialed polling requests to an arbitrary host and exfiltrate `REPLICATE_API_TOKEN`, `FAL_KEY`, or `OPENROUTER_API_KEY`, or stall a Worker indefinitely on an unresponsive polling endpoint.

## Fix
1. In `replicateClient.ts`: pinned `pollUrl` and `cancelUrl` to `new URL(API_BASE).origin` (`https://api.replicate.com`, falling back to canonical `${API_BASE}/predictions/${prediction.id}` paths on mismatch) and set `redirect: "manual"` in `replicateFetch`.
2. In `falClient.ts`: added `assertFalQueueUrl()` requiring `https:`, no embedded credentials, and `queue.fal.run` / `*.fal.run` hostnames for `status_url` and `response_url`, plus `redirect: "manual"` and `AbortSignal.timeout(30_000)` in `falFetch`.
3. In `openRouterVideoModel.ts`: verified `pollingUrl` resolves to `new URL(OPENROUTER_VIDEO_URL).origin` with no credentials, and set `redirect: "manual"` and `AbortSignal.timeout(30_000)` in `pollVideo`.

## Offline Verification
- Bundled all 3 modules with `esbuild` and verified in Node 24 (`test_232.mjs`):
  - **Before (RED):** Off-origin `urls.get`, `status_url`, and `polling_url` received credentialed requests.
  - **After (GREEN):** Off-origin polling/cancel URLs never receive `Authorization` headers, and all credentialed fetches pass `redirect: "manual"`.
- **Live-probe spend:** `$0` (strictly offline).
