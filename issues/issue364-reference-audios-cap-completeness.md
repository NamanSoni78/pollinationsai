# Issue 364 — The #22693 reference-audio clip gate misses HappyWan, HappyWan Prime and Seedance 2.5 Flash; the FLUX 3.1 Video combined checks miss the `:openrouter` route (unbounded user-supplied clip lists reach the provider verbatim on paid video routes)

- **Severity:** Medium-High (issue-362 class precedent: unbounded user-supplied list surviving schema parse into per-request amplification + provider submission; the maintainer's own same-day fix #22693 declares the exact invariant this violates — "reject excess reference audio clips **before video generation**")
- **Affected:** upstream `main` @ `74969bfe99`→`998055f563` (fix rebased to current head) — `shared/registry/image.ts` (`alibaba/happywan` ~:1852, `alibaba/happywan-prime` ~:1919, `bytedance/seedance-2.5-flash` ~:2572 accept `reference_audios` in `videoCapabilities` but declare no `maxReferenceAudios`), `gen.pollinations.ai/src/image/params.ts:315-325` (the #22693 gate is `maxReferenceAudios !== undefined`-guarded → undefined = no cap), `:343-365` (the two FLUX 3.1 Video model-specific checks use strict `data.model === "black-forest-labs/flux-3.1-video"` → the `:openrouter` variant matches neither), and the adapters that forward the whole list verbatim: `happyWanVideoModel.ts:84-86,180` (Replicate `reference_audios` + fal `reference_audio_urls`), `seedanceFlashVercelModel.ts:77` (`bytedance: { referenceAudio: params.reference_audios ?? [] }`), `openRouterVideoModel.ts:308-310` (`audio_url` parts), `fluxMaxVideoModel.ts:245` (`audio_urls`). The `referenceUrls` zod schema (`params.ts:70` = `z.preprocess(parseReferenceUrls, z.array(referenceUrl))`) has **no array max**, so the count is bounded by nothing at the schema level.
- **Fix branch:** `solution364-reference-audios-cap-completeness` (`d7099ede8a`, off upstream/main current head) — fork PR [#430](https://github.com/NamanSoni78/pollinationsai/pull/430) (upstream PR creation remains blocked by the token's scope — standing protocol).

## Root cause

Upstream #22693 (`4023973cc5`, "reject excess reference audio clips before video generation") added `maxReferenceAudios` to **six** of the **ten** models that declare `reference_audios` in `videoCapabilities`, plus the schema check:

```ts
const audioLimit = definition.maxReferenceAudios;
if (audioLimit !== undefined && (data.reference_audios?.length ?? 0) > audioLimit) { ctx.addIssue(...); }
```

The check is conditional on the registry value, so the four models left without `maxReferenceAudios` have **no clip cap at all**. One of them (`black-forest-labs/flux-3.1-video`) happens to be covered by a model-specific combined check (`references.reduce(...) > 8`), but that check — and its frame+reference exclusion sibling — tests `data.model === "black-forest-labs/flux-3.1-video"` with strict equality, so the **`:openrouter` route variant of the same model has no cap of any kind**. The completeness asymmetry is provable against the maintainer's own pattern: every model accepting `reference_images` declares `maxReferenceImages` (**11/11**), while `reference_audios` sits at **6/10**.

`z.array(referenceUrl)` has no `.max()`, and each accepting adapter forwards the entire list to the provider: the Replicate/fal HappyWan legs (`reference_audios` / `reference_audio_urls`), the Vercel gateway's ByteDance leg (`referenceAudio`), OpenRouter `audio_url` parts, and fal `audio_urls`. Nothing downstream truncates.

## Attack (offline RED-verified against pristine upstream; no network, no credentials)

`ImageParamsSchema.safeParse` on the pristine head accepts an arbitrary clip count for the three uncapped models — e.g. 100+ `reference_audios` URLs parse cleanly — and the invariant sweep (see test) enumerated **seven uncapped ids**: `alibaba/happywan`, `alibaba/happywan:fal`, `alibaba/happywan-prime`, `alibaba/happywan-prime:fal`, `bytedance/seedance-2.5-flash`, `bytedance/seedance-2.5-flash:openrouter`, `black-forest-labs/flux-3.1-video:openrouter`.

**Impact:** per-request amplification on paid video routes — the zod `superRefine` runs `validateUserMediaUrl` (URL constructor + regex) per URL, the submission body grows linearly with clip count, and the full list is POSTed to the provider with platform credentials (each clip a server-side fetch by Replicate/fal/Vercel/OpenRouter under the platform's account — the input seconds are receipt-weighted on fal legs, but the platform pays the provider invoice first and the request itself is exactly what #22693's title says to reject **before** generation). Issue-362 precedent (unbounded comma-split model list → CPU DoS, gate-passing) covers the schema-parse amplification class.

## Safe reproduction

1. **Offline harness (no network, no spend):** import pristine `ImageParamsSchema`; `safeParse({ model: "alibaba/happywan", reference_images: ["https://example.com/photo.jpg"], reference_audios: Array.from({length: 100}, (_, i) => \`https://example.com/${i}.mp3\`) })` → **success** on pristine head (any count parses); with the fix → 400 "supports at most 10 reference audio clips". Same for `bytedance/seedance-2.5-flash` and `alibaba/happywan-prime`; for the flux variant, 9 references on `black-forest-labs/flux-3.1-video:openrouter` parse on pristine head and 400 with the fix ("at most 8 reference images, videos and audio clips in total").
2. **Registry invariant:** iterate `getVideoModelIds()`; every model whose `videoCapabilities` includes `reference_audios` must declare `maxReferenceAudios` or be covered by a schema-level combined check — pristine head lists the 7 ids above; the fixed head lists none.

## Fix

- `shared/registry/image.ts`: `maxReferenceAudios: 10` on `alibaba/happywan`, `alibaba/happywan-prime` (Alibaba's documented HappyWan input contract: 50 images / 10 videos / 10 audio clips — help.aliyun.com model-studio, mirrored on Replicate's happywan schema page "up to 70 reference inputs") and on `bytedance/seedance-2.5-flash` (ByteDance's documented Seedance 2.5 contract: 30 images / 10 videos / 10 audio clips — the same 10 that #22693 chose for `bytedance/seedance-2.5`, so the flash tier is family-consistent). Route variants (`:fal`, `:openrouter`) inherit through merge-fallbacks.
- `gen.pollinations.ai/src/image/params.ts`: the two FLUX 3.1 Video model-specific checks now use `isFlux31Video = base || :openrouter`, covering the OpenRouter route with the same combined-8 and frame-exclusion contract.
- `gen.pollinations.ai/test/image/videoFrameValidation.test.ts`: three new it.each rows (limit-10 models), a flux combined-8 row for **both** flux ids, and the **registry-completeness invariant** — every `reference_audios`-accepting model must carry a pre-generation limit (registry cap or the schema-level combined check, enumerated in a `AUDIOS_CAPPED_BY_COMBINED_CHECK` allowlist that shrinks as models gain caps). The invariant is the #410 fleet-leg-gate pattern applied here: a future audio model cannot ship uncapped without this test failing and naming it.

## Verification (RED → GREEN)

- **RED** (pristine head, before the registry/schema patch): 4 failures — the three new it.each rows (limit+1 clips **parse cleanly** instead of 400) and the invariant (lists the 7 uncapped ids).
- **GREEN** (with fix): `videoFrameValidation.test.ts` **41/41**; siblings `models-retrieve` + `model-registry` + `happyWanVideoModel` + `nanobanana3-reference-cap` **112/112**; `costVariants-e2e` (the #22693 e2e home, proves rejection happens with zero Replicate calls and no billed usage) + `fluxMaxVideoModel` + `editSizeAspectRatio` + `falFallbackMediaModel` **89/89**; `tsc --noEmit` 0 errors; biome clean. Rebased onto the current main head (`a0b9111421` docs-only) and re-verified: 41/41, tsc 0.
- **No metadata breakage:** `max_reference_audios` surfacing to `/models` (the #21797 metadata field) gains three new model entries; no pinned `models-retrieve` expectations exist for these models (verified 112/112 above).

## Dedup

Ledger grepped — no prior entry covers reference-audio clip caps: **issue 362** = MCP comma-split model list (different surface, same unbounded-list class); **issue 363** = decisions `state` media URL policy (different mechanism); upstream **#22693** is the fix whose incompleteness this issue files (the six capped models are untouched by this branch); upstream **#21797** merely surfaces the metadata. The `maxReferenceVideos` registry field is **never enforced in the image schema** (only the text/chat path consumes it via `fallbackCompatibility.ts:195-198`) — a pre-existing, larger gap noted below-gate for a maintainer decision (enforcing the five declared `=1` values would change behavior for currently-accepted requests), deliberately **not** folded into this minimal fix.

## Notes for review

The seedance-2.5-flash **keyframe-exclusion** check also matches only the base id, so `bytedance/seedance-2.5-flash:openrouter` accepts keyframes+references (the base 400s) — the OpenRouter adapter leg was not traced this round; noted for the maintainers alongside the videos-enforcement decision. Upstream PR creation remains blocked by token scope (standing protocol); this fork PR + issue entry are the delivery surface.
