# Issue 272: Early-Disconnect 0-Pollen Billing Bypass & Unbounded Scribe Audio Queue in `gen.pollinations.ai/src/routes/realtime.ts`

- **Severity:** Critical (Billing Bypass — 0-pollen consumption of generated audio/text) + High (Worker Isolate OOM DoS)
- **Component:** `gen.pollinations.ai/src/routes/realtime.ts`
- **Base Commit:** `upstream/main` `4378408`
- **Fix Branch:** `solution272-realtime-drain-and-scribe-queue-caps` (`c28d8c7`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/340

## Root Cause
1. **Early-disconnect billing bypass (`wireClose` / `proxyRealtimeWebSockets`):** `collectBillingEvents` records usage only when upstream emits terminal `response.done` or transcription completion events, after output deltas have already been streamed to the client. Disconnecting `downstream` immediately closed `upstream` (unlike `geminiLiveSocket.ts`, which holds upstream open for a 15s `drainTimer`), leaving `hasPositiveUsage(usage) === false` and releasing the wallet hold for `0` pollen.
2. **Unbounded Scribe audio queue & handshake hangs (`proxyScribeOpenAIRealtime`, `inspectAudioBase64`, `connectOpenAIRealtime`, `connectScribeRealtime`):** `queue` had no frame/byte cap, `inspectAudioBase64` enforced no chunk size cap, and both upstream WebSocket handshake `fetch()` calls lacked `AbortSignal.timeout`.

## Safe Offline Verification (Unit Test)
Verified strictly offline (`$0` live spend) in Node 18 and added regression tests in `gen.pollinations.ai/test/realtime-hardening.test.ts`.

## Remediation
- Tracked `pendingTurns` (`response.created` / `input_audio_buffer.committed` vs `response.done` / transcription completion) and held `upstream` open for a bounded `15_000 ms` drain window via `c.executionCtx.waitUntil` when `downstream` closes mid-turn.
- Enforced `MAX_SCRIBE_CHUNK_BASE64_CHARS = 1_400_000`, `MAX_SCRIBE_QUEUE_FRAMES = 512`, `MAX_SCRIBE_QUEUE_BYTES = 8 MiB` (closing with `1008` on overflow), and `AbortSignal.timeout(10_000)` on upstream handshakes.
