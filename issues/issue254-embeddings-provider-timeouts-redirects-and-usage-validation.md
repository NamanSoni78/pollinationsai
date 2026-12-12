# Issue #254 — Non-Gemini Embedding Providers: Missing Fetch Timeouts, Implicit Redirect Following, and Non-Finite/Negative Usage Acceptance

- **Severity:** High (Availability / Resource Lock / Credential Redirect Hardening / Billing Telemetry Integrity)
- **Target:** `gen.pollinations.ai/src/embeddings/{limits.ts,openai.ts,cohereAzure.ts,cohereBedrock.ts,hosted.ts}`
- **Base Commit:** `upstream/main` `15c191d72` (`docs: update README — 2026-12-12 (#22026)`)
- **Fix Branch:** `solution254-embeddings-provider-timeouts-redirects-and-usage-validation` (`9eacc0248`)
- **Pull Request:** https://github.com/NamanSoni78/pollinationsai/pull/270

## Root Cause

1. **Unbounded upstream `fetch()` hangs and implicit `redirect: "follow"` on credentialed requests:**
   All four non-Gemini embedding clients (`openai.ts`, `cohereAzure.ts`, `cohereBedrock.ts`, `hosted.ts`) issued outbound `POST` calls carrying provider credentials (`OPENAI_API_KEY`, `AZURE_MYCELI_PROD_API_KEY`, AWS SigV4 `Authorization`, `DEEPINFRA_API_KEY`, `FIREWORKS_NEO_API_KEY`) without an `AbortSignal.timeout(...)` or `redirect: "manual"`.
   - A stalled primary provider (Azure OpenAI, Cohere Azure, DeepInfra) hung the Worker isolate and held the caller's billing reservation open indefinitely instead of failing fast and triggering the configured fallback leg (`:openai`, `:aws`, `:fireworks`).
   - Implicit `redirect: "follow"` allowed unexpected 3xx redirects to be followed automatically instead of failing closed through `ensureUpstreamOk`.
   - `callOpenAIEmbed` and `callHostedEmbed` did not wrap `fetch()` rejections in `UpstreamError(502, { requestUrl, cause })`, surfacing raw `TypeError`/`DOMException` errors instead of structured 502 upstream errors.
2. **Non-finite / negative / fractional `prompt_tokens` accepted into billing headers:**
   `extractOpenAIUsage` (`openai.ts`), `extractCohereAzureUsage` (`cohereAzure.ts`), and `extractHostedUsage` (`hosted.ts`) only checked `typeof promptTokens !== "number"`, permitting `NaN`, `Infinity`, `-Infinity`, negative numbers, and fractional floats to pass into `buildUsageHeaders()` and downstream billing settlement (unlike `cohereBedrock.ts`, which already required `Number.isSafeInteger(promptTokens) && promptTokens >= 0`).
3. **Unchecked `result.embeddings` in Bedrock response parsing:**
   `callCohereBedrockEmbed` indexed `result.embeddings.float` without verifying `result?.embeddings` existed, risking an unhandled `TypeError` instead of a clean `UpstreamError(502)` on malformed JSON.

## Safe Offline Verification

- **RED (unpatched `15c191d72`):** Verified via isolated Node 18 script that none of the four clients set `AbortSignal.timeout` or `redirect: "manual"`, and that `extractOpenAIUsage` / `extractCohereAzureUsage` / `extractHostedUsage` accepted `NaN`, `Infinity`, `-Infinity`, `-500`, and `1.5`.
- **GREEN (patched `9eacc0248`):** Verified all four clients enforce `redirect: "manual"` and `AbortSignal.timeout(EMBEDDING_UPSTREAM_TIMEOUT_MS)` (`30_000` ms), wrap fetch failures in `UpstreamError(502)`, validate Bedrock `embeddings` shape, and reject `undefined`/`NaN`/`Infinity`/`-Infinity`/negative/non-integer `prompt_tokens` with `UpstreamError(502)`.
- Added Vitest regression suite in `gen.pollinations.ai/test/embeddings/provider-hardening.test.ts`.
- **Live API Spend:** `$0` (strictly offline audit and isolated unit verification).

## Remediation

- Added `EMBEDDING_UPSTREAM_TIMEOUT_MS = 30_000` in `gen.pollinations.ai/src/embeddings/limits.ts`.
- Added `redirect: "manual"` and `signal: AbortSignal.timeout(EMBEDDING_UPSTREAM_TIMEOUT_MS)` to `callOpenAIEmbed`, `callCohereAzure`, `callCohereBedrockEmbed`, and `callHostedEmbed`, and wrapped network/timeout errors in `callOpenAIEmbed` and `callHostedEmbed` as `UpstreamError(502)`.
- Hardened `extractOpenAIUsage`, `extractCohereAzureUsage`, and `extractHostedUsage` to enforce `typeof promptTokens === "number" && Number.isSafeInteger(promptTokens) && promptTokens >= 0`, throwing `UpstreamError(502)` otherwise.
- Guarded `callCohereBedrockEmbed` against missing/non-array `embeddings` payloads with `UpstreamError(502)`.
