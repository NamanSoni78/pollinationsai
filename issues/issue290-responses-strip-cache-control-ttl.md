# Issue 290: `/v1/responses` Request Builder Omits `withoutCacheTtl` Billing Guard

- **Severity:** High
- **Branch:** `solution290-responses-strip-cache-control-ttl`
- **Commit:** `ba24b4292`
- **Affected Files:** `gen.pollinations.ai/src/text/requestUtils.ts`, `gen.pollinations.ai/src/text/responses/request.ts`

## Summary
Unlike `/v1/chat/completions` (which strips non-default `ttl` values from `cache_control` via `withoutCacheTtl`), `buildDirectResponsesRequestBody` forwarded caller-supplied `cache_control: { type: "ephemeral", ttl: "1h" }` verbatim to OpenRouter/Vercel Responses endpoints. On Claude routes, `ttl: "1h"` incurs a 2x provider cache-write rate while Pollinations bills `promptCacheWriteTokens` at the 1.25x 5-minute rate.

## Defensive Fix
- Exported `withoutCacheTtl` from `requestUtils.ts` and applied it to the cleaned request body returned by `buildDirectResponsesRequestBody`.

## Offline Verification
- Bundled `responses/request.ts` with `esbuild` and invoked `buildDirectResponsesRequestBody`:
  - **RED:** Top-level and nested `cache_control` retained `{ type: "ephemeral", ttl: "1h" }`.
  - **GREEN:** Both normalized to `{ type: "ephemeral" }`.
