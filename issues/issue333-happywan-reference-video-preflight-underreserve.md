# Issue 333 — HappyWan/HappyWan-Prime preflight under-reserves 14.5–23.5× when a reference video sets the billed seconds: one $0.40 wallet hold admits a $9.40 Replicate bill

- **Severity:** High — money-path loss (unsecured overdraft on paidOnly per-second video routes; wallet holds are the platform's only pre-spend fence)
- **Target:** `shared/registry/image.ts` (`alibaba/happywan` :1766, `alibaba/happywan-prime` :1833) consumed by `gen.pollinations.ai/src/image/quote.ts:25-27` and the wallet-hold chain (`routes/images.ts` `mediaRequestPrice` → `utils/generation-access.ts` `checkBalance` → `utils/wallet-hold.ts`)
- **Base Commit:** `43784088107b9af211337ad930a1a113ddd15287` (2026-12-12 HEAD)
- **Status:** Confirmed offline (esbuild harness over the real registry + `quoteMediaRequest` + `calculateUsageBilling` + `ImageParamsSchema`; $0 live spend, bounty key unused, no provider API called — the only network read was Replicate's public model docs page)
- **Fix Branch:** `solution333-happywan-reference-billing-defer` (`baa09a2a53`, off `origin/main`) — fork PR [#383](https://github.com/NamanSoni78/pollinationsai/pull/383)
- **Dedup:** corpus `rg -il happywan issues/` → only 162 (fal settlement rate math), 170 (Responses error usage settlement), 291 (poll deadlines) — none is the preflight quote; WORKLOG happywan mentions (2665/2666/2690) cover the poll loop, download byte cap and 2 postpaid throw sites; the per-second preflight family (32/35/39 = seedance-generic, 135 = seedance-2.0's missing flag) predates HappyWan and none names it; no `solution*` branch ever touched the HappyWan registry entries.

## Root cause

Replicate bills HappyWan per **output second plus reference-video second** — both entries' own registry comments admit it:

- `alibaba/happywan` (:1773-1774): *"Replicate reports billed seconds at the output resolution, **including reference video**."*
- `alibaba/happywan-prime` (:1841-1842): *"Replicate reports billed seconds **including reference video weighted at 60% of the output rate**."*

But neither entry carries `billedSecondsFollowReference: true`, and neither has `promptVideoSeconds` rates — the only two designed mechanisms that make `quoteMediaRequest` defer (`return undefined`) when a reference video sets the charge (`quote.ts:25-27` and the `promptVideoSeconds` case). Every other reference-billed per-second model has one of them:

| model | mechanism | registry line |
|---|---|---|
| `bytedance/seedance-2.5` | `billedSecondsFollowReference: true` | :2644 |
| `prunaai/p-video-2-pro-replace` | `billedSecondsFollowReference: true` | :3441 |
| `prunaai/p-video-2-pro-lipsync` | `billedSecondsFollowReference: true` | :3468 |
| `prunaai/p-video-upscale` | `billedSecondsFollowReference: true` | :3516 |
| `mirelo/sfx-2.0` | `billedSecondsFollowReference: true` | :3591 |
| `alibaba/wan-3.0` | `promptVideoSeconds` rates + defer | :1707-1717 |
| `alibaba/happywan` / `-prime` | **neither** | :1766 / :1833 |

So the quote prices only `duration × resolution`, `checkBalance` admits any wallet ≥ that quote, and the wallet hold equals it — while settlement (`happyWanVideoModel.ts:101-128`) charges the Replicate receipt's `videoBilling.video_output_duration_seconds`, which *"already includes weighted input seconds"*, unclamped.

## Impact (offline-verified arithmetic on the real billing code)

`POST /v1/video` with `model=alibaba/happywan, duration=2, resolution=1080p, reference_videos=[<45 s public mp4>]` (45 s is Replicate's documented per-reference cap; 10 references / 45 s total allowed):

- preflight quote = 2 s × $0.20 = **$0.40** → any wallet ≥ $0.40 is admitted and holds exactly $0.40
- Replicate bills 2 s output + 45 s input = 47 s × $0.20 = **$9.40** → **$9.00 unsecured overdraft per request (23.5× the hold)**
- prime: 2 + 0.6 × 45 = 29 s × $0.28 = **$8.12** vs **$0.56** hold = **14.5×**
- `paidOnly: true` (Quest keys unaffected); sequential repeats stop at the first negative balance by design, but every request admitted **before settlement** (concurrent, each holding $0.40 against a $9.40 bill) multiplies the overdraft until the wallet-concurrency cap — e.g. a $1-balance account admitted on 2 concurrent holds bills $18.80.

## Safe repro (offline, $0 — esbuild harness over the real code)

Harness bundles the real `@shared/registry/image.ts`, `quote.ts`, `registry.ts` and `ImageParamsSchema` (no mocks of the pricing logic). 9/9 checks behaved as the finding predicts on pristine `4378408`:

1. **P1 (the bug):** `quoteMediaRequest("alibaba/happywan-prime", {duration:2, resolution:"1080p", reference_videos:[url]})` → **finite $0.56** — it should defer to `undefined`
2. **P2:** settlement of the documented receipt (2 s + 0.6 × 60 s) → **$10.64 = 19× the hold**; documented-cap variant: standard **$0.40 → $9.40 (23.5×)**, prime **$0.56 → $8.12 (14.5×)**
3. **P3/P4 (sibling differential):** the same request on `alibaba/wan-3.0` and `prunaai/p-video-2-pro-lipsync` → **`undefined`** (deferred — correct)
4. **P5 (control):** HappyWan without a reference video still quotes $0.56 (no false positive)
5. **fix-check:** with `billedSecondsFollowReference: true` the reference-video quote defers to `undefined` (GREEN)

Plus the repo's own suite: new regression rows in `gen.pollinations.ai/test/image/quote.test.ts` ("gives no price when the reference media sets the charge") are **RED on pristine main** (finite quote instead of `undefined`) and **GREEN on the fix branch** (14/14; full `test/image/` suite **1196/1196**; `tsc --noEmit` clean).

## Fix

`solution333-happywan-reference-billing-defer` (2 files, +6 lines):

1. `billedSecondsFollowReference: true` on `alibaba/happywan` and `alibaba/happywan-prime` — placed at the entry tail exactly like seedance-2.5. The quote now defers for reference-video requests, the hold falls to the designed unsized-hold path (same as every other reference-billed model), and text-only/frames-only requests keep their exact quote.
2. Four regression rows in `quote.test.ts`: both HappyWan models defer with `reference_videos`, both still quote `> 0` without one.

**Tests:** `quote.test.ts` 14/14; `test/image/` 54 files 1196/1196; gen `tsc --noEmit` exit 0.

## Notes

- Deliberately mirrors the family's established convention (issue 135 fixed seedance-2.0's missing flag the same way; upstream #21720's flux-3.1-video added reference rates instead because fal bills them at request time — HappyWan's reference seconds only appear in the receipt, so defer is the correct mechanism).
- Below-gate residual ledgered, not filed: HappyWan reference-media input has no count/duration cap in `params.ts` (upstream caps at 10 refs / 45 s total); `downloadHappyWan` streams with no byte cap (repo-wide video convention); p-video-2-pro-lipsync never reads source duration (upstream-enforced only).
