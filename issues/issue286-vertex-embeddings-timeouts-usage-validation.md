# Issue #286 — Vertex Gemini Embeddings Leg: Missing Fetch Timeout, Implicit Redirect Following, Unbounded Body Read, and Negative/Fractional Usage Acceptance

- **Severity:** High (availability / reservation lock / credential redirect / billing telemetry integrity — the one provider file issue 254's scope excluded)
- **Target:** `gen.pollinations.ai/src/embeddings/{vertex.ts,limits.ts}`
- **Base Commit:** `upstream/main` `4378408810`
- **Fix Branch:** `solution284-vertex-embeddings-timeouts-usage-validation` (`5fe96fa207`)
- **Pull Request:** https://github.com/NamanSoni78/pollinationsai/pull/314

## Root Cause

Issue 254 / PR #270 hardened exactly four "non-Gemini embedding providers" (`openai.ts`, `cohereAzure.ts`, `cohereBedrock.ts`, `hosted.ts`) with `AbortSignal.timeout(30_000)` + `redirect: "manual"` + `UpstreamError` wrapping + finite usage validation. The fifth client — the Gemini/Vertex `:embedContent` leg in `vertex.ts` — was the file 254's title/scope excluded, and on `4378408810` it still:

1. Issues the credentialed POST (`Authorization: Bearer <GCP service-account token>`) to `https://aiplatform.../models/<model>:embedContent` with **no `signal` and no `redirect: "manual"`** (`vertex.ts:60-75`): a stalling/blackholed Vertex endpoint pins the Worker request — and its API-key budget reservation, plus the `GenerationCoordinator` slot for `respond-async`/detached runs (`routes/generation-executor.ts:150-160`) — per input, with up to 32 concurrent fetches per request (`embeddings/handler.ts:223-261`, `Promise.all` over `MAX_EMBEDDING_BATCH_SIZE = 32`), until the ~125 s platform eviction; an unexpected 3xx is followed implicitly with the GCP access token attached (the exact credential-leak-on-redirect posture 254 eliminated on the sibling legs).
2. Reads the response with an **unbounded `response.json()`** (oversized responses buffer into the isolate).
3. `extractModalityUsage` (billing usage extraction) uses `if (!modality || !tokenCount) continue`, which **accepts `tokenCount: -500`, `1.5`, `NaN`, `Infinity`** into billing usage headers (a falsy check never rejects negative/fractional values).

## Safe Offline Verification

- **RED (unpatched `4378408810`):** isolated esbuild+Node 24 tests (audit harness, `$0` live spend): captured Vertex fetch init has `signal === undefined` and `redirect === undefined` while carrying `Authorization: Bearer …`; `extractModalityUsage` accepts `-500` / `1.5` / `NaN` into usage; a never-resolving fetch leaves `callGeminiEmbed` still pending after 500 ms.
- **GREEN (patched `5fe96fa207`):** new suite `gen.pollinations.ai/test/embeddings/vertex-hardening.test.ts` (8 tests, house vitest style with `vi.spyOn(globalThis, "fetch")` and `vi.spyOn(googleCloudAuth, "getAccessToken")`): fetch init pins `redirect: "manual"` + `signal` with the recorded 30_000 deadline and host pinning; `extractModalityUsage` rejects `-500`, `1.5`, `NaN`, `Infinity` as `UpstreamError(502)` and accepts valid non-negative integers (incl. 0, accumulation); a never-resolving fetch is aborted by the deadline and wrapped as `UpstreamError(502)`.
- **Regression:** whole `test/embeddings/` directory 6 files / 90 tests green.
- **`tsc --noEmit`:** no new errors (pre-existing 32 baseline-verified identical); `biome check` clean.
- **Live API spend:** `$0`.

## Remediation

- `EMBEDDING_UPSTREAM_TIMEOUT_MS = 30_000` added to `embeddings/limits.ts` (the 254 constant, which upstream does not carry on this baseline).
- `callGeminiEmbed`: `signal: AbortSignal.timeout(EMBEDDING_UPSTREAM_TIMEOUT_MS)` + `redirect: "manual"` + fetch rejections wrapped as `UpstreamError(502, { requestUrl, cause })`, exactly mirroring the four sibling provider files post-254.
- `extractModalityUsage`: `Number.isSafeInteger(tokenCount) && tokenCount >= 0` enforced (throwing `UpstreamError(502)` otherwise); the falsy-skip reduced to a modality-only skip.

## Dedup

Issue 254/PR #270 (four non-Gemini providers only — title and Affected list exclude `vertex.ts`; `git log --all -- embeddings/vertex.ts` shows the only branch touching it is issue 244's MIME-allowlist fix), issues 244/245 (Gemini embedding *billing* modality/partial-batch settlement — different defects), 55 (multimodal input caps), 20 (user-URL input fetches), 124 (Vertex *transcription* legs). New.
