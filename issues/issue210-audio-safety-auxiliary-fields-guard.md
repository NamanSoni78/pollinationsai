# Issue 210: Safety Guardrail Bypass on Audio Routes (`composition_plan`, `instructions`, `negative_prompt`)

- **Severity:** High (safety guardrail bypass with false `X-Safety-Applied` attestation)
- **Target:** `gen.pollinations.ai/src/routes/audio.ts:3972, 4061-4094`
- **Fix Branch:** `solution210-audio-safety-auxiliary-fields-guard` (`201d573`, based on `upstream/main` `55c52b2`)

## Root Cause
`generateAudioFromSpeechRequest` only passed `input` to `applySafetyToInput(c, input, safe)`, forwarding `composition_plan` (which completely replaces `prompt` on ElevenLabs Music), `instructions` (Gemini/Qwen TTS), and `negative_prompt` (Stable Audio 3) unscanned to upstream providers while stamping `X-Safety-Applied` on the response.

## Impact
Callers or model policies relying on `safe` / `X-Safety` / `requiredSafetyFeatures` (content moderation, PII `privacy` redaction, `secrets` redaction, `shield`) were completely bypassed on those auxiliary text fields while receiving a false `X-Safety-Applied` header.

## Offline Verification
- Verified `collectNestedStrings` / `replaceNestedStrings` round-trip redaction offline (`GREEN 2/2`) and `esbuild` transpile check clean.

## Fix
Added `applySafetyToAudioFields` (bounded at depth `<= 16` and `<= 256` strings) to collect strings from `input`, `instructions`, `negative_prompt`, and `composition_plan`, scan/redact them in a single `applySafetyToInput(c, texts, safe)` call, and pass the sanitized values to `dispatchAudioGeneration`.
