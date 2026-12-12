# Issue 289: `/v1/chat/completions` Safety Middleware Skips `input_text`, `output_text`, and `refusal` Text Fields

- **Severity:** High
- **Branch:** `solution289-chat-safety-input-text-and-refusal-parts`
- **Commit:** `fb097b141`
- **Affected File:** `gen.pollinations.ai/src/middleware/safety.ts` (`collectChatTextTargets`, `rebuildChatInput`)

## Summary
`collectChatTextTargets` only inspected `body.system`, string `message.content`, and content parts with `type === "text"`. However, `/v1/chat/completions` schemas use `.passthrough()` and `chatToResponsesRequest` forwards `input_text`, `output_text`, `refusal` content parts, and top-level `message.refusal` to Responses-API models. Text placed exclusively in those fields bypassed Bedrock Guardrails/Shield checks and redaction.

## Defensive Fix
- Extended `ChatTextTarget` with `field: "content" | "text" | "refusal"`.
- Updated `collectChatTextTargets` to inspect `message.refusal`, content parts with `type` in `("text", "input_text", "output_text")`, and `type === "refusal"` parts.
- Updated `rebuildChatInput` to write redacted text back to the corresponding field.

## Offline Verification
- Bundled `safety.ts` with `esbuild` and tested `applySafetyToInput` with a mocked Bedrock guardrail:
  - **RED:** 0 guardrail calls; `input_text`, `output_text`, `refusal` part, and `message.refusal` passed through unredacted.
  - **GREEN:** 1 guardrail call scanning all 4 parts; every occurrence redacted cleanly.
