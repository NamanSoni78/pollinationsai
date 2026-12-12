# Issue 322 — PR #22052's single-call audio safety scan leaves `input`, `instructions`, `negative_prompt` and early `composition_plan` strings outside the guardrail window

- **Severity:** High — safety guardrail bypass with a false `X-Safety-Applied` attestation (same class as issue #210, which this PR is the upstream fix of)
- **Target:** open upstream PR [pollinations/pollinations#22052](https://github.com/pollinations/pollinations/pull/22052) "fix(safety): scan composition_plan, instructions, and negative_prompt on audio routes (issue 208)" @ head `95b9e0be33` (still open, unmerged — the code exists only in the PR; base `55c52b27f1` is an ancestor of `main` `4378408`)
- **Base Commit:** upstream PR #22052 head `95b9e0be33`; fork mirror branch `pr22052-base` (PR diff shows only the amendment, the issue-305 pattern)
- **Status:** Confirmed offline by executing the PR head's verbatim-extracted helper code against the real `selectGuardrailInputs` (bun harness, no network, $0)
- **Fix Branch:** `solution322-audio-safety-plan-window-bypass` (`b6482cfbc7`, based directly on the PR head) — fork PR [#366](https://github.com/NamanSoni78/pollinationsai/pull/366) (base `pr22052-base`)
- **Dedup:** issue #210 filed the original missing-scan bug and its fix *endorses* the single-call approach ("scan/redact them in a single `applySafetyToInput(c, texts, safe)` call") without noting the window limitation; #246/#289 are the chat/responses-safety variants (different routes and collection paths); no entry among #1–#321 covers the window interaction. This is an incomplete-fix finding on the exact bug #210 describes, the #304 precedent applied (PR-fix completion family).

## Root cause

The PR's new `applySafetyToAudioFields` (`gen.pollinations.ai/src/routes/audio.ts:4006-4052` in the PR tree) collects `[input, instructions?, negativePrompt?, ...composition_plan strings]` — up to 3 + 256 parts — into one array and calls `applySafetyToInput(c, texts, safe)` **once**. But the guardrail path (`middleware/safety.ts`, `checkSafetyTexts` → `selectGuardrailInputs`, ~:308-329) scans only the **latest 25 non-empty parts / 50 000 characters** of each call, iterating backward from the array's end (chat-context semantics: "scan the latest text window"). Parts outside the window pass through unchanged, and `X-Safety-Applied` is stamped unconditionally before the scan (`setSafetyHeader(c, "X-Safety-Applied", ...)` at safety.ts:119).

Consequences at the PR head:

- **Parts path:** with ≥ 23 non-empty `composition_plan` strings (3 + 23 = 26 > 25), `input` (index 0) is never scanned; at ≥ 24, `instructions` drops out too; at ≥ 25, `negative_prompt` as well. Only the last ≤ 25 of up to 256 plan strings are scanned.
- **Chars path:** plan strings totaling ≥ 50 000 trailing characters evict every part before them, including `input`.
- On ElevenLabs Music, `composition_plan` **replaces** the prompt (issue #210's root cause), so unscanned *early* plan strings are the actual generation content.
- `composition_plan` is `z.unknown().optional()` in the request schema (audio.ts:172) — fully attacker-controlled, so a caller evades `safe`/`privacy`/`secrets`/`shield` and model-required safety features by putting prohibited/PII text in `input` or early plan strings and padding the array tail with benign strings, while still receiving `X-Safety-Applied`.

## Safe repro (offline, executed — verbatim-extracted code, no network, $0)

Bun harness executing the PR head's actual `applySafetyToAudioFields` (+ `collectNestedStrings`/`replaceNestedStrings`) against the real `selectGuardrailInputs`, with `applySafetyToInput` mocked to record exactly which parts the guardrail sees:

| Scenario | PR head (RED) | Fixed branch (GREEN) |
|---|---|---|
| `input`+`instructions`+`negativePrompt` + 23 benign plan strings | ONE guardrail call over 26 parts; window = indices 1..25; **index 0 (`input`) never scanned** | core call `[0,1,2]` fully scanned (index 0 in) + 23-part plan chunk fully scanned; **all 26 parts reach the guardrail** |
| `input` + 25 plan strings × 2 100 chars (52 500 trailing chars) | window covers 24/26 parts; **`input` never scanned** | 1-part core call + 23-part + 2-part chunks, each fully covered; **all 26 parts scanned** |

Harness: `scripts/verify_safety_window.ts` + verbatim extractions in `poll/verify/` (RED from `pr22052`, GREEN from the fix branch) — 11/11 checks pass; the PR-head column fails closed on both bypass paths.

## Fix

`solution322-audio-safety-plan-window-bypass` (off the PR head):

1. Scan the core fields in their **own** `applySafetyToInput` call (≤ 3 parts — always inside a window): `const coreSafe = await applySafetyToInput(c, coreTexts, safe)`.
2. Chunk the plan strings with the new exported `chunkPlanTextsForSafety` (≤ 25 parts AND ≤ 50 000 chars per chunk, order preserved) so every chunk fits exactly one guardrail window; a single part longer than the character budget keeps the existing single-string semantics (its head stays unscanned, exactly like an over-long `input` string today).
3. `replaceNestedStrings(fields.compositionPlan, [...coreSafe, ...planSafe], { index: coreSafe.length })` — nested-plan rebuild alignment preserved (verified byte-identical for nested objects/arrays).

Test: `gen.pollinations.ai/test/audio-safety-plan-window.test.ts` — chunk-bound invariants (≤ 25 parts / ≤ 50 000 chars per chunk, order preserved, over-long part isolated, empty plan) + source-order assertions that the helper issues the core-field call and the chunked plan calls and no longer contains the single-call pattern.

## Notes

- Concurrency: this fix was first pushed as `solution314-*`, detected a collision with sibling `solution314-drizzle-journal-resync` (issue #314 OpenRouter poll caps) at push time, and was re-indexed to **322** (siblings raced 311–321 / fork PRs #340–#365 during this round; all sibling branches honored, zero overlap).
- Related watch: the same window applies to `track`'s stream fallback parse site and the chat-context path by design (latest-window semantics are intended there); only the audio auxiliary-fields call mixed non-chat core fields into a chat-shaped window.
