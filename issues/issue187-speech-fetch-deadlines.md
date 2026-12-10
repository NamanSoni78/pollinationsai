# Issue 187 — the remaining first-party speech fetches have no deadline (the issue-125 handoff, verbatim)

- **Severity:** Medium (the issue-51/115/125 class: a silent or stalling model server pins the request — and its generation slot — indefinitely, on seven paid speech synthesis legs plus a 30-round usage poll)
- **Affected (all on `5b00ff58`):**
  - `gen.pollinations.ai/src/routes/audio.ts` `generateLyria3Clip` (:2161 POST aiplatform.googleapis.com …/interactions)
  - `generateQwenTts` (:2455 POST the DashScope `config.endpoint`)
  - `generateOpenRouterFishSpeech` (:2526 POST `OPENROUTER_SPEECH_ENDPOINT`)
  - `readOpenRouterSpeechUsage` (:2956 GET openrouter.ai/api/v1/generation — the 30-attempt poll, 2 s sleeps between rounds)
  - `generateOpenRouterGeminiSpeech` (:3020 POST `OPENROUTER_SPEECH_ENDPOINT`)
  - `generateXaiSpeech` (:3086 POST `XAI_TTS_ENDPOINT`)
  - `generateOpenAISpeech` (:3166 POST api.openai.com/v1/audio/speech or the Azure tts-1/tts-hd deployment leg)
  - `generateDeepInfraSpeech` (:3230 POST `DEEPINFRA_TTS_ENDPOINT`)
- **Fix branch:** `solution187-speech-fetch-deadlines` (off `upstream/main` `5b00ff58`) — fork PR [#213](https://github.com/NamanSoni78/pollinationsai/pull/213)
- **Dedup:** issue 125 = the nine ElevenLabs legs — its residuals section is this issue's handoff list verbatim ("Qwen TTS synthesis, Fish speech, the OpenRouter speech-usage poll, OpenRouter Gemini speech, xAI TTS, Azure tts-1, DeepInfra TTS, Lyria-3-clip"); issue 123 = MAI speech / Gemini direct / Lyria direct (their AbortSignals live on that unmerged branch — not re-filed); issue 120 = the transcription fleet (Azure GPT, xAI STT, ElevenLabs Scribe, MAI); issue 124 = Vertex-Gemini / OpenRouter-Gemini transcribe / whisper legs; issue 115 = artifact *downloads* (Qwen's audioUrl leg et al. — a different mechanism). None cover these eight sites.

## Root cause

Every other first-party fleet got deadlines in rounds 33–39 and in issues 123/125; issue 125 recorded these eight as the remainder and closed. A provider that accepts the request and then stalls (or a network path that blackholes) holds the worker invocation for as long as the platform proxy allows — with no bound of the code's own. The usage poll compounds the class: each of its 30 rounds can pin a slot before its 2 s sleep, so a stalling generation metadata endpoint stretches a single request's occupancy to minutes.

## Safe repro (deterministic offline; live probes $0)

`gen.pollinations.ai/test/audio/speech-fetch-deadlines.test.ts`, 8 cases (one per site), **all 8 red on unpatched `5b00ff58`**: each function is called against a fresh-Response provider mock and its first fetch is asserted to carry `init.signal instanceof AbortSignal` — on main every `init.signal` is `undefined`.

## Fix

- `SPEECH_SYNTHESIS_TIMEOUT_MS = 300_000` on the seven synthesis legs — the issue-125 convention: the 10,000-character input cap yields ~833 s of audio; a streaming synthesis at even 3× realtime completes in ~278 s, inside 300 s.
- `SPEECH_USAGE_POLL_TIMEOUT_MS = 30_000` on the usage-poll fetch — the reference-audio metadata convention (`REFERENCE_AUDIO_FETCH_TIMEOUT_MS`).

## Tests

**GREEN with the fix:** 8/8; the full `test/audio/` suite stays green (36/36 across 8 files); `tsc --noEmit` clean.

## Residuals (recorded, not fixed)

- The MAI speech, Gemini-direct-TTS, and Lyria-direct fetches still carry no `AbortSignal` on `origin/main` — covered by issue 123's branch (unmerged); merging both branches closes the audio fleet's synthesis legs.
- Qwen's artifact-download fetch (`data.output.audio.url`) and the remaining `audioUrl` downloads are issue 115's family (downloads, not synthesis) — untouched here.
