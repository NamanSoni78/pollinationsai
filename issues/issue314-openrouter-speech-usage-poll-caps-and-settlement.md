# Issue #314: The OpenRouter Speech Usage Poll Reads Unbounded Without a Wall-Clock Deadline, and a Failed Usage Read Reports an Already-Billed Synthesis as Free

- **Severity:** Medium-High (worker pinning class + postpaid settlement drop)
- **Affected:** `gen.pollinations.ai/src/routes/audio.ts` `readOpenRouterSpeechUsage` (:2949) and `generateOpenRouterGeminiSpeech` (:2992) on `upstream/main` `437840881`
- **Base Commit:** `upstream/main` @ `437840881` (`chore: release SDK 5.1.0-alpha.50 and CLI 0.1.108 (#22023)`)
- **Fix Branch:** `solution265-openrouter-speech-usage-deadlines-and-settlement` (`e0cefbe3805b8f2877f7918df8fccf3d67b2b533`, off `437840881`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/345
- **Dedup:** issue 187/PR #213 (unmerged) added only per-fetch `AbortSignal`s to this poll and the synthesis POST — its own scope line records nothing about the poll's unbounded `response.json()`, the unbounded `arrayBuffer()` PCM read, or settlement; issues 120/124 covered the transcription fleet; issue 113 the OpenRouter *image* receipt settlement (different route file and mechanism); issue 123 the MAI/Gemini-direct/Lyria-direct TTS legs. No registry entry covers the OpenRouter speech usage poll's body cap or its settlement drop.

## Root Cause

1. **Poll pinning:** `readOpenRouterSpeechUsage` loops up to 30 attempts with 2 s sleeps; at the audited base each poll `fetch` has no `AbortSignal` (issue 187's deadline lives on its unmerged branch) **and no overall wall-clock deadline** — even with a per-attempt timeout, 30 rounds × 30 s of legal retries hold the worker and its generation slot for up to ~15 minutes for one request.
2. **Unbounded reads:** each poll body is read with a bare `await response.json()` (unbounded; a usage document is tiny — anything megabyte-scale is malicious or a routing mistake), and `generateOpenRouterGeminiSpeech` reads the synthesized PCM via a bare `await response.arrayBuffer()` (unbounded).
3. **Postpaid settlement drop:** by the time the poll runs, the synthesis POST has already succeeded — OpenRouter has billed it. When the usage read fails (30 exhausted attempts → terminal 502, or a mid-flight poll error through `ensureUpstreamOk`), the thrown `UpstreamError` carries no `billedUsage`, so the caller is told the request was free. The poll's zod failure path (`"OpenRouter returned invalid speech usage"`) likewise settles nothing.

## Safe Repro (deterministic offline; $0 live spend)

`gen.pollinations.ai/test/audio/openrouter-speech-usage.test.ts`, 8 cases, plain vitest + `vi.spyOn(globalThis, "fetch")`:

- **RED on unpatched `437840881` — 6 failed / 2 passed:** poll fetch has no per-attempt `signal`; an oversized usage document is fully parsed instead of rejected; malformed poll JSON is not a clean 502; the exhausted-polls terminal 502 carries no `billedUsage`; a mid-flight poll error carries no `billedUsage`; an oversized PCM body is fully buffered instead of rejected.
- **Controls (pass on both):** the 30-attempt cap and the terminal-502 error shape stay intact; the success path still bills the OpenRouter-reported usage with the right headers.

## Fix

1. **Poll:** per-attempt `AbortSignal.timeout(30_000)` (the metadata convention) plus a 120 s wall-clock deadline checked at the top of every iteration — the deadline exceeded throws the same terminal 502, now *with* settlement. Poll body via `readResponseText` (1 MiB cap) → `JSON.parse` in try/catch → clean 502 (zod `safeParse` kept).
2. **Synthesis:** `AbortSignal.timeout(120_000)` on the POST; PCM via `readResponseBytes` (64 MiB audio convention).
3. **Settlement:** `generateOpenRouterGeminiSpeech` wraps the usage read — on `UpstreamError` it rethrows a new `UpstreamError` preserving every diagnostic (status/message/requestUrl/upstreamStatus/responseBody/upstreamHeaders/errorCode, original as cause) plus `billedUsage: createAudioTokenUsage(inputBytes)` — the conservative input-byte receipt, the same billing dimension the success path's prompt tokens come from (`shared/registry/usage-headers.ts:480`). Non-`UpstreamError` failures propagate untouched.

## Tests

**GREEN with the fix: 8/8**; the full `test/audio/` suite stays green (36/36 across 8 files); `npx tsc --noEmit` in `gen.pollinations.ai` clean.

## Residuals

- Issue 187's unmerged branch also patches the same fetches' `AbortSignal`s; both branches are additive at the same sites (trivial `signal` merge if both land upstream).
- The exhausted-poll 502 shape (`upstreamStatus: 404`) is preserved for client compatibility; only the missing settlement and unbounded reads are new behavior.
