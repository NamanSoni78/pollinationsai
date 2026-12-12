# Issue 246: Safety Filter Bypass on `/v1/responses` for `type: "text"` and `type: "refusal"` Content Parts

- **Severity:** High
- **Affected Files:**
  - `gen.pollinations.ai/src/text/responses/safety.ts` (`collectTextParts`)
- **Fix Branch:** `solution246-responses-safety-text-and-refusal-parts` (`3417eaa`)
- **Base Commit:** `origin/main` (`15c191d`)

## Root Cause
`collectTextParts()` in `gen.pollinations.ai/src/text/responses/safety.ts` only extracted strings from content parts with `type: "input_text"` or `type: "output_text"`, ignoring `type: "text"` (`part.text`) and `type: "refusal"` (`part.refusal`). However, `chatPart()` in `adaptedChat.ts` translates both `text` and `refusal` parts directly into standard `{ type: "text", text }` chat messages without re-running `applySafetyToInput`.

## Impact
Callers targeting Chat-adapted models via `POST /v1/responses` (including models with `requiredSafetyFeatures` or `safe: true`) could bypass input safety screening and rewriting by wrapping prompt text in `{ type: "text", text: "..." }` or `{ type: "refusal", refusal: "..." }`.

## Fix
Updated `collectTextParts()` in `gen.pollinations.ai/src/text/responses/safety.ts` to also collect and rewrite `part.type === "text"` (`part.text`) and `part.type === "refusal"` (`part.refusal`).

## Offline Verification
- Bundled `safety.ts` with `esbuild` and verified in Node (`test_r122_243`):
  - **Before (RED):** `type: "text"` and `type: "refusal"` parts passed through `applySafetyToResponseRequest` unscreened.
  - **After (GREEN):** Both `text` and `refusal` content parts are screened and rewritten identically to `input_text`.
- **Live-probe spend:** `$0` (strictly offline).
