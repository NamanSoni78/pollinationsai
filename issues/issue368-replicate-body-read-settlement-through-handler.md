# Issue 368 — The Replicate fleet's body-read settlement fix family (upstream #22661 / fork #391) is end-to-end ineffective: `throwImageError`'s first re-wrap drops raw-carrier `billedUsage`, so the paid prediction still settles $0

- **Severity:** High (billing integrity — the fix family's entire purpose is defeated: every artifact body-read failure on the Replicate fleet keeps settling $0 after the fix, 100% revenue loss per affected request — the exact class of issues 25/72/81/82/91/96; invisible to both the upstream and fork test suites, so it reads as "fixed" while it isn't)
- **Affected:** upstream `main` @ `a0b911142` + the open PR [pollinations#22661](https://github.com/pollinations/pollinations/pull/22661) (cherry-picked here as `f4c168e40`); identically present on `fork/main` since fork PR #391 (`8ccd9c2e9`). Three-link chain:
  1. **Producers (8 models, #22661's own change):** `qwenImageModel.ts`, `wanVideoModel.ts`, `seedreamReplicateModel.ts`, `ideogramReplicateModel.ts`, `replicateFallbackImageModel.ts`, `seedance25VideoModel.ts`, `seedanceReplicateVideoModel.ts`, `seedanceV2VideoModel.ts` — each attaches `billedUsage` to the **raw** `arrayBuffer()` error via `Object.assign(error, { billedUsage })`.
  2. **The drop point:** `gen.pollinations.ai/src/image/handler.ts` — `generateImageOrVideoResponse`'s catch is the *only* model-error exit (`:522`), and `throwImageError`'s first wrap re-wraps every non-UpstreamError carrier into a **fresh** `new UpstreamError(500, { message, cause })` that does not copy `billedUsage` (`:263-270`). The bottom re-wrap spreads `...upstream` (UpstreamError own properties survive) — the loss is specifically the **first** wrap for raw carriers.
  3. **The reader:** `gen.pollinations.ai/src/middleware/track.ts:876-877` — `const billed = error instanceof UpstreamError ? error : undefined; const usage = billed?.billedUsage`. The raw carrier is now buried in `cause`; the top-level UpstreamError has `billedUsage: undefined` → `notBilled()` → **$0 settlement**.
- **Fix branch:** `solution368-replicate-body-read-settlement-through-handler` (off upstream/main `a0b911142`; carries #22661's model-side attach verbatim so the branch is standalone) — fork PR [#441](https://github.com/NamanSoni78/pollinationsai/pull/441). Upstream PR creation remains blocked by the token's scope (403 re-verified this round) — standing protocol.

## Root cause

Issue 96 filed the family and fork PR #109 (#391's ancestor) delivered the model-side attach — but every verification in the chain (issue 96's own `post-paid-failure-settlement-replicate.test.ts`, fork #391's `replicate-fleet-body-read-settlement.test.ts`, upstream #22661's same-named copy) asserts `error?.billedUsage` **at the model layer only**, calling `callWanAPI`/`callQwenImageAPI` directly and inspecting the caught raw error. None routes the error through `throwImageError`, the single choke point every real request passes through. The settlement pipeline was therefore never exercised end-to-end, and the re-wrap drop — which the ledger's own plumbing table (`billedUsage plumbing per route family`) missed because that audit only checked the UpstreamError-carrier paths (`throwImageError` *does* rethrow/spread those) — survived three reviews.

Disease precedent: issue 91's "the rewrap that dropped inner `billedUsage`" (Vercel Gemini, a site-specific rewrap) and the ledger #3-family `throw3dError` nit — same class, but those were producer-side site rewraps; this is the **generic image-route exit** silently eating the whole fork+upstream fix family.

## Safe reproduction (offline RED → GREEN; $0 live spend)

`gen.pollinations.ai/test/image/replicate-body-read-settlement-through-handler.test.ts` (new, 3 tests, committed on the fix branch):

1. **Producer control:** mock fetch returns a SUCCEEDED Replicate prediction (`qwen/qwen-image-2.1-turbo`), then an artifact `Response` whose `arrayBuffer()` rejects `TypeError("terminated")`; `callQwenImageAPI` throws with `billedUsage: { completionImageTokens: 1 }` at the model layer — **passes with #22661's attach alone** (the level both existing suites check, and the highest level they check).
2. **Route-level settlement shape (RED on main+#22661 / GREEN with this fix):** the same model error is routed through `throwImageError`; the rethrown error is an `UpstreamError` but **`billedUsage: undefined`** — exactly the object `track.ts:876` settles from. With the handler fix it carries `{ completionImageTokens: 1 }`.
3. **Plain-error control (GREEN both):** `throwImageError(new TypeError(...))` still re-wraps to an UpstreamError with `billedUsage: undefined` — no usage is invented for ordinary failures; the NOT-PROVABLY-PAID convention is preserved.

RED first-hand confirmed at `a0b911142` + cherry-picked `f4c168e40` (test 2 fails: `expected undefined to deeply equal { completionImageTokens: 1 }`).

## Fix

One choke point, additive and optional-field-safe: `throwImageError`'s first wrap now copies `billedUsage`/`billedPricingInput` from the raw carrier into the fresh UpstreamError (plain errors carry neither property and stay unbilled — control test). `billedPricingInput` is carried too because `UpstreamError` defines it for exactly this purpose (prunaModel's `chargedAfterGeneration` sets both). The bottom moderation/status re-wrap already spreads `...upstream`, so the property now survives the full pipeline. The 8-model attach is #22661's own diff, byte-identical (cherry-picked `a762a9eeb`), so this branch merges cleanly with or before the upstream PR and completes it.

## Verification

- RED: test 2 fails on pristine main + #22661 attach (settlement shape undefined).
- GREEN: 3/3 with the handler fix; #22661's own 2 model-layer tests 2/2.
- Regression: full `test/image/` + `test/error-observability.test.ts` — **1287/1287 green (57 files)**; `tsc --noEmit` 0 errors; biome clean on both touched files (2 `any` warnings mirroring #22661's own test convention).
- $0 live spend: offline vitest only; the bounty key was untouched.

## Dedup

- **Issue 96** — the underlying finding; its fix is the thing made ineffective. This issue documents the transit loss (fix-completeness), the same pattern as issue 360 (a landed gate bypassed) and issue 92 (a funnel dropping sites' billedUsage): not a re-file of the bug but of the broken fix. One root cause, one fix, zero file overlap with issue 96's filed sites (handler.ts was never in issue 96's affected list).
- **Issue 91** — site-specific rewrap drop (Vercel Gemini); different organ, same disease; that fix is correct and untouched here.
- **Ledger plumbing note (round 3x table, line "billedUsage plumbing per route family")** — asserted image routes preserve `billedUsage` ("rethrows/spreads it"); true for UpstreamError carriers, false for raw carriers; this issue is the recorded counterexample and the note's correction.
- **Upstream #22661 / fork #391** — the fix attempts this completes; neither is a ledger issue number.
- WORKLOG grepped live at filing time (through Round 179): no prior entry mentions `throwImageError` dropping billedUsage; rounds 174-179's sweeps (#22691-#22714, #22715-#22740 windows) do not cover #22661 (open PR, created 13:26, before those windows; this round's first-hand + subagent adjudication of the #22629-#22699 open-PR wave found it).

## Notes for review

If upstream prefers, the alternative shape is converting the 8 attach sites to `UpstreamError.fromProvider(502, { message, cause, billedUsage, billedPricingInput })` (the prunaModel `chargedAfterGeneration` pattern) — carrier survives the first wrap natively. This branch chose the choke-point fix because it is one file, protects every future raw-carrier producer, and keeps #22661's diff mergeable as-is.
