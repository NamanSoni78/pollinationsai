# Issue 154 — The post-sweep Pruna media legs' paid failures settle $0: lipsync/replace/upscale throw after a SUCCEEDED prediction with no `billedUsage`

- **Severity:** Medium-High (billing integrity: 100% revenue loss per affected request — issue 96's class on the three models that post-date that sweep)
- **Affected:** `gen.pollinations.ai/src/image/models/prunaModel.ts` — `generatePrunaVideoFromMedia`'s missing-duration guard + `downloadOutput` fetch failure (serves `prunaai/p-video-2-pro-lipsync` #21273 and `p-video-2-pro-replace` #21261), and `callPrunaUpscaleTurboAPI`'s resolution guard + output download + content-length guard (`p-video-upscale`) — upstream `pollinations/pollinations` main @ `19642bc2c4` (2026-12-08)
- **Fix branch:** `solution154-pruna-lipsync-upscale-settlement` — fork PR [#174](https://github.com/NamanSoni78/pollinationsai/pull/174)
- **Dedup:** issue 96 (the Replicate fleet post-paid settlement sweep) covered the models existing at 2026-11-18 — its site list names the then-existing p-video download leg and the DeepInfra no-image leg; these three models were added after (2026-12-01+, #21261/#21273) and appear in no filed issue (grep). Issue 96's fix branch `solution89` is still unmerged upstream; the branches compose (this fix leaves the old p-video call site untouched).

## Root cause

`middleware/track.ts:834` settles a failed request only from `error.billedUsage`. `runPrunaPrediction` returns once the Replicate prediction reaches `succeeded` — the paid event (every model in this family is priced per output second: 0.025/s lipsync, 0.1/s replace, 0.007/s upscale; Replicate bills completed runs). All four post-success throw sites carry no `billedUsage`:

| Site | Trigger | Paid units lost |
|---|---|---|
| `generatePrunaVideoFromMedia` missing-duration guard | prediction succeeded, `video_output_duration_seconds` metric missing/invalid | the registry `minDuration` floor (1 s) |
| `generatePrunaVideoFromMedia` → `downloadOutput` fetch failure | output download 5xx after success | the reported duration metric |
| `callPrunaUpscaleTurboAPI` resolution/duration guard | succeeded + invalid resolution tier or missing duration metric | reported seconds, else the floor |
| upscale output-download failure + content-length guard | download 5xx / missing content-length | the reported seconds |

Every failed request on these routes bills the caller $0 while the platform pays Replicate for the output seconds.

## Safe reproduction (isolated, red on unpatched main)

`gen.pollinations.ai/test/image/pruna-postpaid-settlement.test.ts` — 5 paid-leg settlements + 2 correctly-unbilled controls, all through the real call functions with a stubbed `fetch`:

- **PL1** lipsync download failure (prediction OK with `video_output_duration_seconds: 3`, output URL 500): pre-fix `billedUsage: undefined`, post-fix `{ completionVideoSeconds: 3 }`;
- **PL2** lipsync missing-duration guard: pre-fix undefined, post-fix `{ completionVideoSeconds: 1 }` (the registry `minDuration` floor — issue 96's R6 convention);
- **PU1–PU3** upscale: download failure settles the metric (2 s); resolution-guard throw settles the reported seconds; missing-duration guard settles the floor;
- **PC1/PC2** controls (failed prediction, null output) stay **unbilled** pre- and post-fix — Replicate does not charge failed runs (issue 96's control convention).

Red on unpatched `19642bc2c4`: 5 failed / 2 passed; green with the fix: 7/7. `prunaModel` suite 9/9; `tsc --noEmit` clean.

## Fix

Attach `error.billedUsage` at each paid throw site with the exact units the success path reports: the provider's `video_output_duration_seconds` metric when in hand, the registry's `minDuration` floor when the metric itself is missing. `downloadOutput` gains an optional `billedUsage` param that attaches to the `fetchUpstream` failure via `Object.assign` without disturbing the old p-video call site (issue 96's filed scope stays its own — the branches compose).

## Renumber note

Round-67 original numbering held (154 was this session's from push time 09:16 UTC, before the worklog's round-66 "next index 154" statement — the claim is prior and aligned).
