# Issue 195 — Media cache key safety-guardrail poisoning & deduplication collision via unsanitized `__*` query parameters

- **Severity:** High (cross-tenant safety-guardrail bypass via shared R2 media cache & in-flight deduplication hijack)
- **Affected (HEAD `b2595be`):**
  - `gen.pollinations.ai/src/utils/media-cache.ts:27-70` (`generateCacheKey`)
  - `gen.pollinations.ai/src/middleware/media-cache.ts:46-86` (`mediaCacheAdapter.getKey`)
  - `gen.pollinations.ai/src/middleware/safety.ts:338-346` (`resolveSafeValue`)
- **Fix branch:** `solution195-media-cache-internal-param-spoof` (`fb16815`, off `origin/main` `b2595be`) — fork PR [#222](https://github.com/NamanSoni78/pollinationsai/pull/222)
- **Dedup:** Checked `issues/` through #194; prior cache entries (#1, #40, #71, #179) cover pre-auth text cache, error completions, content-filter refusals, and baseline policy epoch — none cover caller-supplied `__*` query-parameter spoofing in `generateCacheKey` / `mediaCacheAdapter`.

## Root cause

`generateCacheKey` sorts all incoming URL query parameters (excluding only `EXCLUDED_PARAMS = ["nofeed", "no-cache", "key", "stream"]`) and then appends synthetic internal keys (`__safe_header`, `__required_safety`, `__safety`, `__model_cache`). Meanwhile, `mediaCacheAdapter.getKey` reads `c.req.url` and appends `__caller_list_key`, `__request_body`, and `__flux_png` without stripping caller-supplied `__*` query parameters.

Because `resolveSafeValue` inspects only `safe` or `X-Safety`, a request without `X-Safety` that supplies `?__safe_header=true&__safety=bedrock-input-v1` bypasses safety guardrails yet hashes to the exact same SHA-256 media cache key (and `GenerationCoordinatorV2` deduplication identity) as a subsequent caller sending `X-Safety: true`.

## Safe offline verification ($0 live spend)

Isolated Node 22 unit test directly importing `generateCacheKey` from `gen.pollinations.ai/src/utils/media-cache.ts`:
- **RED on pristine `b2595be`:**
  - `generateCacheKey(new URL("https://gen.pollinations.ai/image/test-prompt"), "true", [], undefined)` and `generateCacheKey(new URL("https://gen.pollinations.ai/image/test-prompt?__safe_header=true&__safety=bedrock-input-v1"), null, [], undefined)` both produced identical digest `305e18a0f66593df8f2ac1d7db6c233a6fe0e3696dee0404e453dd40b7fd0cbb`.
  - `generateCacheKey(new URL("https://gen.pollinations.ai/image/test-prompt"), null, [], "v2")` and `generateCacheKey(new URL("https://gen.pollinations.ai/image/test-prompt?__model_cache=v2"), null, [], undefined)` both produced identical digest `26a5b2b6ba42fd3d303778cd526c1dd716628d807b9d843faaf6170c1bb90a28`.
- **GREEN on `solution195-media-cache-internal-param-spoof` (`fb16815`):** 2/2 assertions pass; both spoofed URLs produce distinct hashes from the legitimate safety-enabled and versioned keys.

## Fix

1. In `gen.pollinations.ai/src/utils/media-cache.ts`, filter out `RESERVED_CACHE_PARAMS` (`__safe_header`, `__required_safety`, `__safety`, `__model_cache`) from incoming URL query parameters before appending computed values (preserving compatibility with internal middleware/test `__request_body` usage).
2. In `gen.pollinations.ai/src/middleware/media-cache.ts`, strip all caller-supplied query parameters whose lowercase name starts with `"__"` from `cacheUrl` before setting `__caller_list_key`, `__request_body`, or `__flux_png`.
3. Added regression tests in `gen.pollinations.ai/test/media-cache.test.ts`.
