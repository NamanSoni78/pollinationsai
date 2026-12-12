# Issue 311: Cross-Tenant Shared-Cache Leakage (`Cache-Control: public, immutable`) and Unpartitioned Keys for Agent Runs and Private/Owner-Reserved Models

- **Severity:** High (Cross-Tenant Cache Leakage, Post-Publication Private Data Replay, and Unreachable Orphan R2 Writes)
- **Base Commit:** `pollinations/pollinations@437840881`
- **Affected Files:**
  - `gen.pollinations.ai/src/middleware/model.ts`
  - `gen.pollinations.ai/src/middleware/text-cache.ts`
  - `gen.pollinations.ai/src/middleware/media-cache.ts`
  - `gen.pollinations.ai/src/utils/media-cache.ts`
- **Fix Branch:** `solution311-private-and-agent-model-cache-isolation` (`06cb375b1`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/353

## Root Cause
1. **Agent runs (`cacheScope`):** `gen.pollinations.ai/src/middleware/model.ts:216-230` sets `cacheScope: "agent:<id>"` so agent outputs are never shared across callers, but `gen.pollinations.ai/src/middleware/text-cache.ts:54-66` omitted `cacheScope` from `c.set("generationCachePrivate", true)`. As a result, `GET /text/:prompt?model=<owner>/<agent>` emitted `Cache-Control: public, max-age=31536000, immutable`. Streaming single-use runs (`cacheScope` or `seed === -1`) also wrote unreachable orphan objects to `TEXT_BUCKET`.
2. **Private community & owner-reserved models (`ownerUserId`):** `resolveModelDefinition()` did not propagate a private/owner cache flag, and neither `text-cache.ts` nor `media-cache.ts` partitioned cache keys or set `generationCachePrivate` for private models. Private model responses therefore emitted `Cache-Control: public, immutable` and wrote into the global public cache key space—allowing third parties to hit the owner's pre-publication private cached output if visibility was later changed to `"public"`.

## Offline Verification (Isolated Unit Tests, `$0` Live Spend)
Verified via `gen.pollinations.ai/test/private-and-agent-cache-isolation.test.ts` using mocked in-memory `TEXT_BUCKET` and `MEDIA` bindings:
- **Before fix (RED):** `0/3` passing — agent runs and private text/image models all emitted `Cache-Control: public, max-age=31536000, immutable`, streaming agent runs wrote orphan R2 entries, and post-publication public requests matched private-phase cache keys.
- **After fix (GREEN):** `3/3` passing — agent runs and private text/image models emit `Cache-Control: private, no-store`, streaming agent runs perform `0` R2 writes, and post-publication requests get `X-Cache: MISS`.

## Fix Summary
- Added `privateOwnerId?: string` to `ModelVariables["model"]` in `model.ts`.
- Updated `text-cache.ts` to set `generationCachePrivate = true` for `cacheScope` and `privateOwnerId`, partition keys by `private:<ownerId>`, and set `generationCacheSkipWrite = true` for streaming single-use runs.
- Updated `media-cache.ts` and `utils/media-cache.ts` to set `generationCachePrivate = true` and pass `private:<ownerId>` as `privateScope` into `generateCacheKey(...)`.
- Added offline regression tests in `gen.pollinations.ai/test/private-and-agent-cache-isolation.test.ts`.
