# Issue 291: Unbounded Polling Loops Across Six Video Clients and Zero/NaN Kling Duration Billing Fallback

- **Severity:** High
- **Branch:** `solution291-video-polling-deadlines-and-kling-duration-guard`
- **Commit:** `98822649d`
- **Affected Files:**
  - `gen.pollinations.ai/src/image/utils/azureFalVideo.ts`
  - `gen.pollinations.ai/src/image/utils/alibabaClient.ts`
  - `gen.pollinations.ai/src/image/models/klingVideoModel.ts`
  - `gen.pollinations.ai/src/image/models/fluxMaxVideoModel.ts`
  - `gen.pollinations.ai/src/image/models/happyWanVideoModel.ts`
  - `gen.pollinations.ai/src/image/models/wan3FalVideoModel.ts`

## Summary
1. Six video/image generation polling loops used unbounded `while (true)` / `for (;;)` loops with no overall job deadline, risking Worker subrequest exhaustion and stranded wallet holds when an upstream job stalls in `IN_QUEUE`/`IN_PROGRESS`/`PENDING`/`RUNNING`.
2. In `klingVideoModel.ts`, `result.video.duration ?? duration` accepted `0`, negative numbers, or `NaN` when Azure omitted `x-fal-billable-units`, allowing zero or `NaN` video billing.

## Defensive Fix
- Added a 10-minute overall polling deadline (`Date.now() + 10 * 60 * 1_000`) across all six clients, clamping sleep intervals to remaining time and throwing `UpstreamError.fromProvider(504, ...)` on expiry.
- Validated `result.video.duration` in `klingVideoModel.ts` with `Number.isFinite(reportedDuration) && reportedDuration > 0` before overriding `duration`.

## Offline Verification
- Bundled `azureFalVideo.ts` and `alibabaClient.ts` with `esbuild` and simulated stalled `IN_QUEUE`/`RUNNING` polls with virtual time:
  - **RED:** Polled past 250/350 iterations without terminating.
  - **GREEN:** Terminated deterministically with `504` once the 10-minute deadline elapsed.
