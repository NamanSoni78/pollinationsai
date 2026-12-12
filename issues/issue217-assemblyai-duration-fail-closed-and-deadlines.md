# Issue 217 — AssemblyAI transcription fail-open 0s billing and missing fetch deadlines

- **Severity:** High (unbilled upstream AssemblyAI spend + hung Worker/wallet slots on stalled upstream HTTP calls)
- **Affected (HEAD `55c52b2`):**
  - `gen.pollinations.ai/src/routes/assemblyai-transcription.ts:167, 232, 263, 307` (unbounded `fetch` calls)
  - `gen.pollinations.ai/src/routes/assemblyai-transcription.ts:369-387` (`getAssemblyAiDuration`)
- **Fix branch:** `solution213-assemblyai-duration-fail-closed-and-deadlines` (`1a9bf55`, off `origin/main` `55c52b2`) — fork PR [#236](https://github.com/NamanSoni78/pollinationsai/pull/236) *(filed as `issue217` on `issues_mds` to avoid colliding with sibling Round 114's `issue213-require-account-funds-apikey-reservation.md`)*
- **Dedup:** Checked `issues/` through `#215` and `fork` branches (distinct from `#187`, which covered speech fetch deadlines).

## Root cause

1. `getAssemblyAiDuration()` returns `0` when a completed AssemblyAI transcript lacks positive `audio_duration` and `words`, allowing `transcribeWithAssemblyAi` to return `200 OK` with `x-usage-prompt-audio-seconds: 0` (billed `$0`), unlike every sibling transcription provider (`transcribeWithGpt`, `transcribeWithElevenLabs`, `transcribeWithVertexGemini`, `transcribeWithOpenRouterGemini`, Whisper) which fails closed with `UpstreamError(502)`.
2. All four `fetch()` calls (`uploadAssemblyAiFile`, `submitAssemblyAiTranscript`, `pollAssemblyAiTranscript`, `fetchAssemblyAiSubtitles`) omit `signal: AbortSignal.timeout(...)`. Inside `pollAssemblyAiTranscript`, a stalled `fetch` outlives the `deadline` loop check indefinitely.

## Safe offline verification ($0 live spend)

- **RED on pristine `55c52b2`:** `getAssemblyAiDuration` explicitly logs `"billing 0s"` and returns `0`; none of the 4 `fetch()` calls pass an `AbortSignal`.
- **GREEN on `solution213-assemblyai-duration-fail-closed-and-deadlines` (`1a9bf55`):** Added two Vitest regression tests in `gen.pollinations.ai/test/assemblyai-transcription.test.ts` verifying `502` fail-closed on missing duration/words and `AbortSignal` presence on all 4 fetch stages; verified structural invariants offline with Node 24.

## Fix

1. Fail closed in `getAssemblyAiDuration()` with `UpstreamError(502)` unless a finite positive `audio_duration` or `words[-1].end` is present.
2. Attach `AbortSignal.timeout(ASSEMBLYAI_REQUEST_TIMEOUT_MS)` (`60_000 ms`) to upload, submit, and subtitle fetches, and `AbortSignal.timeout(Math.min(30_000, remainingMs))` inside `pollAssemblyAiTranscript`.
3. Added regression tests to `gen.pollinations.ai/test/assemblyai-transcription.test.ts`.
