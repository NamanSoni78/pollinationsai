# Issue #296 — `/models/status` and `/models/stats`: Deadline-less Tinybird Fetches with Unbounded Body Reads on an Unauthenticated Route

- **Severity:** Medium (availability of a public diagnostic route; unbounded buffering)
- **Target:** `gen.pollinations.ai/src/routes/model-status.ts`, `shared/utils/model-stats.ts`
- **Base Commit:** `upstream/main` `4378408810`
- **Fix Branch:** `solution286-model-status-fetch-deadline-and-cap` (`b74c4d48b4`)
- **Pull Request:** https://github.com/NamanSoni78/pollinationsai/pull/316

## Root Cause

1. `gen.pollinations.ai/src/routes/model-status.ts` — the `/models/status` route handler's **own** Tinybird pipe fetch (line ~125) carries **no `AbortSignal`** while the sibling `fetchHealthRows` in the *same file* (line ~18) already uses `signal: AbortSignal.timeout(5_000)`:
   ```ts
   const upstream = await fetch(url, {
       cf: { cacheTtl: 60, cacheEverything: true },
   });
   ...
   const body = (await upstream.json()) as { data?: ... };   // unbounded read
   ```
   The route is unauthenticated (`security: []`) and, on this baseline, mounted with no limiter (`src/index.ts:330`; issue 97's limiter fix is fork-only). `minutes` (1–10080) and `traffic` are validated, so no URL injection — the failure is purely the missing deadline/pinning and the unbounded body read. A slow or blackholed Tinybird pipe query — the file's own comment notes "Tinybird runs the query on every call", on a 24-hour scan, and `minutes=10080` is a week-wide window — pins each Worker request until platform eviction with no clean 504, and a large response buffers fully in memory.
2. `shared/utils/model-stats.ts` — `fetchModelStats` (the `/models/stats` leg; KV-cached 1 h) issues the same class of Tinybird fetch with no deadline and no redirect pinning.

## Safe Offline Verification

- **RED (unpatched `4378408810`):** isolated esbuild+Node tests (audit harness, `$0` live spend): the handler's Tinybird fetch init has `signal === undefined` and `redirect === undefined`; with a never-resolving fetch the route handler is still pending after 300 ms.
- **GREEN (patched `b74c4d48b4`):** new suite `gen.pollinations.ai/test/model-status-hardening.test.ts` (5 vitest tests): the handler fetch init carries `signal` (recorded `AbortSignal.timeout(5_000)`) + `redirect: "manual"` with the `cf` edge-cache intact and community-row filtering intact; a >2 MiB never-ending stream (no content-length, endless 1 MiB chunks) is rejected as `502 BAD_GATEWAY` within a bounded read (stream pulled ≤4 chunks) via the shared `readResponseText` cap; a never-settling pipe produces an error instead of hanging; `fetchModelStats` gets the same pinned/deadline treatment and still degrades to its documented empty feed on failure.
- **Regression:** `model-status-hardening` + `models-retrieve` + `model-registry` suites 70/70 green; `biome check` clean.
- **`tsc --noEmit`:** no new errors (pre-existing 32 baseline-verified identical).
- **Live API spend:** `$0`.

## Remediation

- `model-status.ts`: `signal: AbortSignal.timeout(5_000)` (exact match of `fetchHealthRows`) + `redirect: "manual"`; success-path body read through the shared `readResponseText` helper (`@shared/response-bytes.ts`) capped at `MAX_MODEL_STATUS_BYTES = 2 MiB` (≈10× a legitimate rollup), overrun throwing `UpstreamError.fromProvider(502)`.
- `model-stats.ts` `fetchModelStats`: same 5 s deadline + `redirect: "manual"`; KV-cache failure semantics unchanged.

## Dedup

Issue 97 (rate limiting of `/models/status` only — its text never mentions deadlines; the fix is fork-only), issue 68 (`/openapi.json` fan-out limiting), issue 250 (KPI *worker* Tinybird fetches — different worker/file), issue 125 (assemblyai deadlines), issue 3 (the filed class precedent). No issue or open PR covers these fetch sites (`git log --all -- routes/model-status.ts` shows no signal-adding branch). New.
