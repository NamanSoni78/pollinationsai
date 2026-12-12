# Issue #336: Scribe Realtime Proxy — Unbounded Queued Client Input (no frame/byte cap) → Isolate OOM

- **Severity:** High (availability: authenticated OOM kill of the shared gen isolate, evicting co-tenant requests; same class as the accepted JSON-upload isolate OOM #12)
- **Affected:** `gen.pollinations.ai/src/routes/realtime.ts` — `proxyScribeOpenAIRealtime` (queue declared :1289, funding re-queue :1304, connect-window queueing :1482), ElevenLabs scribe path (`/v1/realtime?model=scribe-realtime` and scribe-capable models)
- **Base Commit:** `upstream/main` @ `437840881` (`chore: release SDK 5.1.0-alpha.50 and CLI 0.1.108 (#22023)`)
- **Fix Branch:** `solution329-scribe-realtime-input-queue-caps` (`0383370bc5`, off `437840881`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/384
- **Dedup:** issue 101 (realtime *wallet-hold reserve leak*), issue 125 (audio TTS *fetch deadlines*) — neither covers queued-input amplitude; `geminiLiveSocket.ts:135-142` (1024 frames / 8 MiB) and `geminiLiveEvents.ts:54,278-283` (8 MiB / 1024 frames) already enforce exactly these caps on the Gemini transcription siblings — the scribe path alone had none. Index note: sibling sessions concurrently claimed `solution329-calculators-diff-cell-cap` (issue 329, calculators diff_text DP cap), `solution334-track-referer-redaction-and-caps` and `solution335-events-ingest-deadline-and-error-caps` (docs pending at filing time); this report files as **issue 336** while its fix branch keeps the `solution329-*` name (same renumber convention as the historical issue-12 note).

## Root Cause

The scribe realtime proxy queues client `input_audio_buffer.append` frames in two windows with **no length cap and no byte cap**:

1. **Upstream-connect window** — `enqueueInput` does `else queue.push(input)` (:1482) while `connectScribeRealtime` is pending, and
2. **Wallet-hold drain window** — `sendQueuedInput` re-queues every input (:1304) while `tracking.funding` is true, because each chunk waits behind a serialized per-chunk D1 wallet-hold write (`addSessionUsage → fundSession`).

`inspectAudioBase64` (:356-381) validates only base64 well-formedness and sample alignment — no size limit. The two Gemini transcription implementations in the same routes directory enforce 1024-frame / 8-MiB caps on their equivalent buffers ("Gemini transcription setup buffer exceeded" / "Pending realtime input is full"); the scribe queue is the asymmetric, unguarded path.

## Impact

An authenticated caller (auth + balance required to open the session) sends `input_audio_buffer.append` frames faster than the upstream connects or faster than the serialized D1 wallet-hold drain completes. Every frame's full JSON payload is retained in the isolate-scoped queue: ~128 MB of payloads kills the 128 MB isolate (OOM / `error code: 1102`-style eviction), evicting co-tenant requests in the same isolate. Repeated open→pump→kill cycles are a sustained availability DoS on the gen worker for the cost of a few billed seconds of audio. Secondary: each queued chunk adds a serialized D1 write, widening the window further.

## Safe Repro (deterministic offline; $0 live spend)

New regression test `gen.pollinations.ai/test/realtime-scribe-input-queue-cap.test.ts` (cloudflare:test, `globalThis.fetch` mocked; the ElevenLabs connect fetch returns a never-settling promise to hold the connect window open):

- **RED on pristine `437840881`:** 1030 two-byte frames (frame-count leg) and 17 × 512 KiB frames (≈8.9 MiB payload leg, each message under the platform's 1 MiB per-WebSocket-message limit) are all silently accepted — no error event, no close, socket still open after 2 s.
- **GREEN with the fix:** the same pumps produce a `provider_error` error event ("Realtime transcription input queue exceeded.") and a 1011 close; a 100-frame normal burst still passes through untouched (control test).

## Fix

Mirror the Gemini caps at both queue-entry points: at most **1024 queued inputs** and **8 MiB of queued payload** (accounted via `queuedBytes`, adjusted in `sendQueue`'s drain and `pushToQueue`). On overflow: drop the queue, send the error event, close both sockets (1011), and schedule settlement — the same shutdown path as the existing `SCRIBE_ERROR_MESSAGE_TYPES` provider-error branch. A `closed` guard was added to `sendQueuedInput` so the drain loop halts after a reject.

## Tests

- New `test/realtime-scribe-input-queue-cap.test.ts`: **4/4 green** on the fix branch (3 cap assertions + 1 normal-burst control).
- Realtime family regression: `realtime.test.ts`, `scribe-transcription.test.ts`, `realtime-default-transcription.test.ts`, `realtime-session-model-identity.test.ts`, `openrouter-gemini-transcribe.test.ts` — **70/70 green**.
- `tsc --noEmit`: zero new errors over the 32 pre-existing baseline errors (all in unrelated image-model files).
