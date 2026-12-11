# Issue 196 — Unbilled compute & settlement bypass on Gemini Live / Gemini Transcribe via malformed client JSON frame

- **Severity:** High (direct billing/settlement bypass on Vertex AI Gemini Live & Gemini Transcribe realtime sessions)
- **Affected (HEAD `b2595be`):**
  - `gen.pollinations.ai/src/routes/geminiLiveSocket.ts:67-100, 268-296`
  - `gen.pollinations.ai/src/routes/geminiTranscribeEvents.ts:180-206, 222-223, 260-262`
- **Fix branch:** `solution196-gemini-live-malformed-frame-drain` (`0822437`, off `origin/main` `b2595be`) — fork PR [#223](https://github.com/NamanSoni78/pollinationsai/pull/223)
- **Dedup:** Checked `issues/` through #194; #66 covered client *disconnect* while a response is in flight (which introduced `disconnect()` and `drainTimer`), #84 covered Scribe pre-connect queueing, and #101 covered budget reservation leaks. None covered the `JSON.parse` catch path in `geminiLiveSocket.ts:289-296` bypassing `disconnect()`.

## Root cause

Normal WebSocket `close` and `error` events invoke `disconnect()` (`geminiLiveSocket.ts:268-286`), which calls `events.disconnect()` (sending `activityEnd` on `google/gemini-3.5-transcribe-live` so Vertex emits final `usageMetadata`) and keeps the upstream Vertex socket open for up to 15 seconds (`drainTimer`) whenever `events.pendingTurn()` is true.

However, the `downstream` `message` listener (`geminiLiveSocket.ts:289-296`) catches `JSON.parse` errors and invokes `finish("Invalid Gemini Live realtime frame")` directly. Calling `finish()` aborts `lifetime`, closes the upstream Vertex socket immediately, skips `events.disconnect()` and `drainTimer`, and calls `billing.settle()` before terminal `usageMetadata` arrives — settling streamed model output or interim transcription at `$0.00` (and logging a `provider_error` / `1011` instead of a client `invalid_event` / `1008`).

## Safe offline verification ($0 live spend)

Verified statically and via offline Node 22 unit check against `gen.pollinations.ai/src/routes/geminiLiveSocket.ts`:
- **RED on pristine `b2595be`:** `catch` block at lines 293-295 calls `finish("Invalid Gemini Live realtime frame")` directly, bypassing `disconnect()`.
- **GREEN on `solution196-gemini-live-malformed-frame-drain` (`0822437`):** malformed JSON emits `invalid_request_error` (`code: "invalid_event"`), closes `downstream` with `1008`, and delegates teardown to `disconnect()` so `events.disconnect()` and `drainTimer` execute identically to a normal client disconnect.

## Fix

In `gen.pollinations.ai/src/routes/geminiLiveSocket.ts:289-296`, parse `JSON.parse(data)` in its own `try/catch`; on parse error, send an `invalid_event` error frame to the client, close `downstream` with status `1008`, and call `disconnect()` instead of `finish()`.
