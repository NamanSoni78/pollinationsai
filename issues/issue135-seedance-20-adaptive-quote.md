# Issue 135 — The new media quote misses seedance-2.0's adaptive reference-video mode: preflight admits a 5-second price for a clip that can bill 15

- **Severity:** High (billing integrity — a paid-only video model is admitted on a quote up to 3x below its settlement; $1.10 admitted vs $3.30 settled at the 15 s ceiling, with the caller choosing the reference clip that steers the model-picked length)
- **Affected:** `shared/registry/image.ts:1284-1350` (`bytedance/seedance-2.0` entry, no `billedSecondsFollowReference*` field), `gen.pollinations.ai/src/image/quote.ts:24-34` (the defer condition), `gen.pollinations.ai/src/image/models/seedanceV2VideoModel.ts:50-69,146-158` (`duration: -1` when a reference video is present and `duration` is omitted; settlement uses `videoOutputDurationSeconds`) — upstream `pollinations/pollinations` main @ `fd5c32219` (2026-11-29)
- **Fix branch:** `solution135-seedance-20-adaptive-quote` (`b8f0e8f40`, off `fd5c32219`) — fork PR [#151](https://github.com/NamanSoni78/pollinationsai/pull/151)
- **Dedup:** issues 32/35/39 are the per-second preflight family — 32 and 35 use seedance-2.0 as the PoC for the *generic* estimate (1 s / 5 s / 15 s under-reservation), and 39 is seedance-2.5's adaptive + cost-variant residual. None covers the quote feature's new per-model contract: `3e0e5e1db` (2026-11-19) added `billedSecondsFollowReference` so the balance check defers when the provider picks the length, but `0e7b8a8f7` (2026-11-24) gave seedance-2.0 the same model-picked path without the flag. The issue-39 fix branch only declares `adaptiveMaxDuration` on 2.5 (verified by branch diff), so the pending fix does not close this. `git grep -i "seedance-2.0"` over `issues/*.md` and `filtered_issues/*.md` returns only the 32/35/96 generic-preflight mentions, not this quote-flag gap.

## Root cause

`quoteMediaRequest` (new in `3e0e5e1db`) prices a video request from its options. It defers to the 7-day average when the provider, not the caller, sets the billed length:

```ts
if (definition.billedSecondsFollowReference && input.hasReferenceVideo) {
    return undefined;
}
```

Only `bytedance/seedance-2.5` (`shared/registry/image.ts:2370`) and `mirelo/sfx-2.0` declare `billedSecondsFollowReference`. Seedance-2.0 does not — yet its adapter does the same thing:

- `seedanceV2VideoModel.ts:50-52`: `canChooseDuration = safeParams.duration === undefined && !!safeParams.reference_videos?.length`
- `:68-69`: `autoDuration ? -1 : (safeParams.duration ?? 5)` — `-1` tells Replicate to choose the output length
- `:146-148`: `billedDuration = actualDurationSeconds ?? duration` → `usage.completionVideoSeconds`

The request schema documents the path (`schemas/image.ts:177`): *"With `reference_videos` and an adaptive aspect ratio, omit `duration` to let Replicate choose the length. Each reported output second is billed at the video-input rate."* `maxDuration` is 15.

So the quote falls through to `params.duration ?? definition.defaultDuration` = 5 and prices 5 × $0.22 = **$1.10**, while settlement can bill 15 × $0.22 = **$3.30**. A caller with $1.10 passes the balance check and overdrafts by up to $2.20 on a paid-only model.

## Safe reproduction (deterministic offline; $0 live)

`gen.pollinations.ai/test/image/quote.test.ts` (extended on the fix branch):

| Assertion | Unpatched `fd5c32219` | Fixed |
|---|---|---|
| `quote("bytedance/seedance-2.0", { reference_videos: ref })` | `1.1` (5 s × $0.22) | `undefined` |
| `quote("bytedance/seedance-2.0", { duration: 10, reference_videos: ref })` | `$2.20` (correct) | `$2.20` (unchanged) |

The adapter side is pinned by the existing `seedanceV2VideoModel` tests: with `reference_videos` and no `duration`, the input is `{duration: -1, aspect_ratio: "adaptive"}` and `usage.completionVideoSeconds` is the provider-reported length. The quote test alone is RED on unpatched main (**2 failed / 12 passed**) and GREEN with the fix (**14/14**).

## Fix (`solution135-seedance-20-adaptive-quote`)

- `shared/registry/registry.ts`: add `billedSecondsFollowReferenceWhenDurationOmitted?: boolean` — the model-picked length applies only when the caller omits `duration`; an explicit duration is billed as requested.
- `shared/registry/image.ts`: set it on `bytedance/seedance-2.0`.
- `gen.pollinations.ai/src/image/quote.ts`: defer when either `billedSecondsFollowReference` (the 2.5/sfx semantics: the adapter ignores an explicit duration) or the new flag with `params.duration === undefined`.
- `gen.pollinations.ai/test/image/quote.test.ts`: the reference-media group now covers 2.0, plus a new explicit-vs-omitted duration case.

## Verification

- RED on unpatched main: **2 failed / 12 passed** (`test/image/quote.test.ts`).
- GREEN with the fix: **14/14**.
- Full gen image suite: **1068/1068** (51 files).
- `gen` `tsc --noEmit` clean.
- Live probes: **$0** (offline registry/quote tests only).

## Notes for reviewers

- The explicit-duration path is deliberately kept quotable: unlike 2.5, the 2.0 adapter honours `safeParams.duration`, so deferring there would under-quote a 10 s request to the 5 s average.
- If maintainers prefer a single flag, `billedSecondsFollowReference` could be extended with a tri-state, but that changes 2.5/sfx semantics; the separate boolean is the minimal, local change.
