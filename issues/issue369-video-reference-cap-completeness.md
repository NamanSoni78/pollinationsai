# Issue 369 — The #22732 shared video-reference cap framework ships incomplete: 17/12/8 model ids accept unbounded `reference_images`/`reference_videos`/`reference_audios` lists (and `flux-3.1-video:openrouter` escapes the combined-8 check), so unbounded user-supplied lists survive the schema and reach providers verbatim on paid video routes

- **Severity:** Medium-High — issue-364 class precedent (unbounded user-supplied list surviving schema parse into per-request amplification + provider submission under platform credentials), now on the video-reference fields of the framework that #22732 itself introduces
- **Affected:** upstream open PR #22732 (head `46e0771e3e41`, "feat: share video reference limits and frame conflicts across Gen and Play") — `shared/registry/image.ts` (capability-declaring models without per-field limits), `gen.pollinations.ai/src/image/params.ts:329-348` (the `references` loop is `limit !== undefined`-guarded, so undefined = unbounded) and `:378-383` (the FLUX 3.1 Video combined-8 matches only the base id by strict equality). If #22732 lands as drafted, the gap lands with it.
- **Fix branch:** `solution369-video-reference-cap-completeness` (`3ca6d9bba480`, based on #22732's head `46e0771e3e41` — the framework this patch completes only exists in the open PR; basing off upstream/main would duplicate #22732 wholesale and conflict on landing) — fork PR [#442](https://github.com/NamanSoni78/pollinationsai/pull/442).

## Root cause

#22732 centralizes the per-field reference caps into one schema loop:

```ts
const references = [
    ["reference_images", definition.maxVideoReferenceImages, "image"],
    ["reference_videos", definition.maxReferenceVideos, "video"],
    ["reference_audios", definition.maxReferenceAudios, "audio clip"],
] as const;
...
} else if (limit !== undefined && count > limit) { ctx.addIssue(...) }
```

The check is conditional on the registry value, so every model declaring the capability without a limit accepts **any count** — the same `!== undefined`-guarded structure that made #22693's audio caps incomplete (issue 364, fixed fork-side by owner-merged PRs #430/#431). The `referenceUrls` zod schema (`z.array(referenceUrl)`) has no `.max()`, and every accepting adapter forwards the entire list to the provider under platform credentials (e.g. `openRouterVideoModel.ts:304` maps the whole `reference_videos` list into the submission body; the fal/Vercel/Replicate legs likewise; the happyWan legs historically forwarded `reference_audio_urls` verbatim — issue 364's adapter inventory). The FLUX 3.1 Video combined-8 check kept #22693-era strict equality (`data.model === "black-forest-labs/flux-3.1-video"`), so the `:openrouter` route variant — resolvable through `IMAGE_SERVICES` like every variant — matches neither the combined check nor any registry declaration.

Schema-resolution-level enumeration (the exact `IMAGE_SERVICES` map the schema reads, mergeFallbacks-resolved, so route variants are included):

- **reference_images uncapped (17 ids):** `alibaba/happywan`, `alibaba/happywan:fal`, `alibaba/happywan-prime`, `alibaba/happywan-prime:fal`, `alibaba/wan-2.7`, `alibaba/wan-3.0`, `alibaba/wan-3.0:fal`, `black-forest-labs/flux-3.1-video` (combined-8 covered), `black-forest-labs/flux-3.1-video:openrouter` (**not** combined-8 covered), `bytedance/seedance-2.5-flash`, `bytedance/seedance-2.5-flash:openrouter`, `heygen/heygen-avatar-6` (+`-turbo`, ±`:openrouter` — bounded by a bespoke exactly-one guard, verified), `minimax/minimax-h3-max`, `prunaai/p-video-2-pro-replace`
- **reference_videos uncapped (12 ids):** the happywan family (4), `wan-2.7`, `wan-3.0`(±`:fal`), `flux-3.1-video` (combined-8) + `flux-3.1-video:openrouter` (**escaped**), `seedance-2.5-flash`(±`:openrouter`), `minimax-h3-max`
- **reference_audios uncapped (8 ids):** the upstream-persisting issue-364 set — happywan family (4), `flux-3.1-video` (combined-8) + `:openrouter` (**escaped**), `seedance-2.5-flash`(±`:openrouter`) (the fork's #430/#431 caps have not been upstreamed)

## Attack (offline RED-verified against pristine #22732 head; no network, no credentials, $0 spend)

`ImageParamsSchema.safeParse` on the pristine PR head accepts arbitrary counts for the uncapped ids — e.g. 100 `reference_videos` URLs parse cleanly for `alibaba/happywan`, `bytedance/seedance-2.5-flash` (and its `:openrouter`), `alibaba/wan-3.0`, `alibaba/wan-2.7`, `minimax/minimax-h3-max`; 100 `reference_images` for the same plus `prunaai/p-video-2-pro-replace`; 100 `reference_audios` for happywan/seedance-2.5-flash; and 9 combined references parse on `black-forest-labs/flux-3.1-video:openrouter` while the base id correctly 400s ("accepts at most 8 ... in total"). Impact per issue-364's owner-validated precedent: the zod `superRefine` runs `validateUserMediaUrl` (URL constructor + regex) per URL, the submission body grows linearly with count, and the full list is POSTed to the provider with platform credentials — per-request amplification on paid video routes (issue-362 CPU-parse precedent; issue-364 provider-submission precedent). Customer billing is duration-fixed per output, so unbounded inputs are platform-provider-cost amplification, exactly the asymmetry that motivated #22693's "reject excess reference audio clips **before** video generation" and the maintainer's own registry pattern (every frame-accepting model declares `maxReferenceImages`).

## Safe reproduction (offline harness)

1. `safeParse({ model: "bytedance/seedance-2.5-flash", reference_videos: Array.from({length: 100}, (_, i) => \`https://example.com/${i}\`) })` → **success** at #22732 head; with the fix → 400 "supports at most 10 reference videos" (registry contract). Same shape for the other uncapped ids and fields.
2. `safeParse({ model: "black-forest-labs/flux-3.1-video:openrouter", reference_images: <9 URLs> })` → **success** at head; with the fix → 400 (combined-8 now variant-inclusive).
3. **Registry invariant:** iterate `IMAGE_SERVICES`; every id whose `videoCapabilities` includes a reference field must reject (declared limit ?? backstop) + 1 — at #22732 head the sweep lists the 17/12/8 inventory above; with the fix it lists none (and can never list a future model: joining with reference capabilities without a declaration gets the backstop, and removing the backstop fails the invariant by name — the #410 fleet-leg-gate pattern applied here).

## Fix

- `shared/registry/image.ts` — documented-contract declarations (the same sources issue 364 cited): `alibaba/happywan` + `alibaba/happywan-prime` get `maxVideoReferenceImages: 50, maxReferenceVideos: 10, maxReferenceAudios: 10` (Alibaba HappyWan input contract: 50 images / 10 videos / 10 audio clips); `bytedance/seedance-2.5-flash` gets 30/10/10 (ByteDance Seedance 2.5 family contract, matching the non-flash tier's existing values). Route variants inherit through mergeFallbacks (verified by test).
- `gen.pollinations.ai/src/image/params.ts` — **`VIDEO_REFERENCE_BACKSTOPS` (50 images / 10 videos / 10 audio clips):** models with reference capabilities but no published per-field contract (wan-3.0, wan-2.7, minimax-h3-max, prunaai p-video-2-pro-replace, and any future addition) are bounded by the family maximum instead of accepting unbounded lists; a registry declaration always wins. No documented contract anywhere in the registry exceeds these values, so no legitimate request shape is rejected. The combined-8 check now covers `flux-3.1-video:openrouter` (strict-equality fix mirroring issue 364's fork-side `isFlux31Video` fix).
- `gen.pollinations.ai/test/image/videoFrameValidation.test.ts` — 23 new rows: contract rows for the three models (+`fal`/`openrouter` variant inheritance), backstop rows for the no-contract models, the flux:openrouter combined-8 pair, and the three invariant sweeps (one per reference field) over `IMAGE_SERVICES`.

## Verification (RED → GREEN)

- **RED** at pristine #22732 head: the probe suite (16 tests: 14 unbounded-acceptance rows + the flux:openrouter escape + the enumeration) shows 15 GAP rows **passing** (the schema accepts what it must not) — the enumeration lists the 17/12/8 uncapped inventory.
- **GREEN** with the fix: all 15 GAP rows flip to rejected; permanent suite `videoFrameValidation.test.ts` **65/65** (42 baseline + 23 new), `params.test.ts` **104/104**, `models-retrieve.test.ts` **40/40** (the new `max_video_reference_images`/`max_reference_videos` metadata surfacing breaks no pinned expectation), `costVariants-e2e.test.ts` **19/19**, Play-side `playground-model-overrides` + `video-options` **11/11**; `tsc --noEmit` **0 errors** in touched files; biome clean. All offline, $0 live spend, bounty key untouched.

## Dedup

- **Issue 364** owns the reference-**audio** gap fork-side (owner-merged fork PRs #430/#431); upstream has not received those caps — this patch's happywan/seedance-2.5-flash audio declarations close the upstream side for those models as a composable side effect, and the backstop bounds the rest. The video/reference-images fields and the flux:openrouter combined-8 escape were explicitly out of issue 364's minimal-fix scope ("a pre-existing, larger gap noted below-gate for a maintainer decision").
- **Round 177 (session web-70bba014)** read #22732's incompleteness first ("Incomplete as drafted... recorded for the supersession ledger, not filed") and prescribed exactly this remediation ("#22732 must add the missing declarations — otherwise the #22693-class gap re-opens for reference_videos/video-ref-images on 5 models"). This issue + fork PR #442 executes that recorded prescription with independently derived enumeration (schema-level, variant-inclusive: 17/12/8 ids + the flux escape + the backstop invariant, none of which the note covered).
- **Rounds 178/180** swept #22715-#22731 and #22704-#22731 CLEAN — #22732 was outside both windows. Rounds 174/175/176 adjudicated #22693/#22666/#22724/#22735; none filed the video-side gap.

## Notes for review

The branch is based on #22732's head (`46e0771e3e41`) because the framework it completes exists only in the open PR; the fork PR diff therefore includes #22732's changes until fork/main gains them (fork PR #442 documents this). If the maintainer revises #22732 before landing, this stack rebases; if #22732 lands with its own declarations, the backstop + variant-equality + invariant layers remain independently valuable. Backstop-only models surface no per-field limit in `ModelInfo`/Play while Gen enforces the family maximum — the divergence is bounded by the backstop value (no legitimate request shape is rejected; the registry escape hatch documents per-model overrides). Upstream PR creation remains blocked by token scope (standing protocol): this fork PR + issue entry are the delivery surface.
