# Issue #222: Unbounded Uncommitted Audio Streaming in Gemini Transcribe Bypasses Mid-Session Budget Enforcement

- **Severity:** High (Billing / Budget Enforcement Bypass)
- **Affected Files:**
  - `gen.pollinations.ai/src/routes/geminiTranscribeEvents.ts` (lines 67–76, 114–119, 187–205)
  - `gen.pollinations.ai/src/routes/geminiLiveSocket.ts` (lines 130–143)
- **Fix Branch:** `solution222-gemini-transcribe-utterance-cap` (`a43bce83`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/241
- **Base Commit:** `pollinations/pollinations@c936d1f8`

## Root Cause
`realtime.ts` (`handleRealtimeWebSocket` → `reserveSessionFunds`) opens a realtime transcription session with a bounded initial hold and only enforces ongoing wallet and API-key budgets (`fundSession` → `tracking.stop()`) when `onUsage(usage)` fires on utterance settlement.

Unlike `geminiLiveEvents.ts` (which enforces cumulative per-turn input caps) and `geminiLiveSocket.ts` (which caps `queue` at `1024` frames / `8 MiB` only *before* the upstream Vertex WebSocket opens), `createGeminiTranscribeEvents` only validated the length of each individual `input_audio_buffer.append` frame (`audio.length > 8 * 1024 * 1024`). Once the Vertex socket was open, a client could stream arbitrarily many uncommitted audio frames without ever sending `input_audio_buffer.commit`, receiving live `conversation.item.input_audio_transcription.delta` events while `onUsage(usage)` was never called.

## Fix
- Added cumulative per-utterance caps in `createGeminiTranscribeEvents` matching `geminiLiveEvents.ts` and `geminiLiveSocket.ts`: `maxUtteranceInput = 8 * 1024 * 1024` (base64 characters) and `maxUtteranceFrames = 1024`.
- Rejected `input_audio_buffer.append` frames with an `invalid_event` error (without forwarding to `sendGoogle`) once either per-utterance cap would be exceeded, requiring the client to commit and settle the utterance first.
- Reset both counters in `endItem()` when the committed utterance completes or fails.

## Isolated Unit Test Verification
Verified offline with Vitest (`gen.pollinations.ai/test/gemini-live-events.test.ts` — **16/16 passing**, including 2 new regression tests):
1. Appending two 4 MiB valid PCM16 base64 frames reaches the 8 MiB cap; a third append is rejected with `type: "error"` (`code: "invalid_event"`) and is not forwarded to `sendGoogle`. After `input_audio_buffer.commit` and terminal `usageMetadata` settlement, the counters reset and subsequent appends succeed.
2. Appending 1,024 small valid frames reaches the frame cap; the 1,025th append is rejected with `type: "error"` and not forwarded to `sendGoogle`.
3. `esbuild` transpile check on `geminiTranscribeEvents.ts` passed cleanly.
4. Live spend: `$0` (100% offline unit tests).
