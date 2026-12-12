# Issue 206: `textAttemptCost` Preflight Hold-Sizing Bypass via `.passthrough()` Fields

- **Severity:** High (billing integrity / wallet hold collapse)
- **Target:** `gen.pollinations.ai/src/utils/wallet-hold.ts` (`textAttemptCost`, lines 61, 133–146, 178–192)
- **Fix Branch:** `solution206-text-attempt-cost-passthrough-bypass` (`08392fd`, based on `upstream/main` `55c52b2`)

## Root Cause
`CreateChatCompletionRequestSchema` and every `ChatCompletionRequest*MessageSchema` in `shared/schemas/openai.ts` use `.passthrough()`, allowing unvalidated keys to reach `textAttemptCost`:
1. `OUTPUT_LIMITS` unconditionally checks `max_output_tokens` even on `/v1/chat/completions` requests (`messages !== undefined`), where Chat Completions never enforces `max_output_tokens`. Passing `max_output_tokens: 1` collapses `outputTokens` from `ASSUMED_OUTPUT_TOKENS` (`16,384`) to `1`.
2. The `JSON.stringify({ messages, input }, replacer)` callback drops any object whose `.type` is `"image_url"` or `"input_image"`, even a top-level message object (`{ role: "user", type: "image_url", content: "..." }`), pricing an arbitrarily large prompt as `IMAGE_TOKENS` (`4,096`).

## Impact
Preflight wallet holds and API key budget reservations collapse by 24x–3,300x+, allowing low-balance accounts or low-budget keys to pass admission and run uncapped completions that overdraw balances on settlement.

## Offline Verification (RED -> GREEN)
Tested offline via Node 18 + `esbuild` bundle importing `textAttemptCost` and `getRegistryModelDefinition("openai/gpt-5.4-nano")`:
- **RED (`55c52b2`):**
  - Chat Completions baseline hold `0.01536285` collapsed to `0.0000046125` with `max_output_tokens: 1`.
  - 400 KB message hold `0.015004275` collapsed to `0.000617775` with `type: "image_url"` on the message object.
- **GREEN (`08392fd`):** 4/4 assertions pass (`0.015363675 >= 0.01536285`, `0.0150049875 >= 0.015004275`, legitimate base64 image parts still priced by `IMAGE_TOKENS`, Responses API `max_output_tokens` still honored).

## Fix
- Select `OUTPUT_CAP_PARAMETERS` when `messages !== undefined` and `OUTPUT_LIMITS` only on Responses requests.
- Restrict the image-part replacer to non-message objects (`!("role" in record) && !("content" in record)`) and strip only image payload fields (`type`, `image_url`, `url`, `detail`) so unexpected sibling properties remain counted.
- Added regression tests in `gen.pollinations.ai/test/wallet-holds.test.ts`.
