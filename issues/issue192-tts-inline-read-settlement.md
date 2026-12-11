# Issue 192 — the remaining inline TTS legs read provider JSON unbounded and uncaught, and their post-paid failure paths settle $0

- **Severity:** High (provider-output memory exhaustion + postpaid settlement — the issue-123 class on the legs its branch did not reach, plus the Stable Audio 3 failure shapes issue 115's deferral mis-attributed to the settled 25/57/72 family)
- **Affected (all on `bfa7d0ee6b`):**
  - `gen.pollinations.ai/src/routes/audio.ts` `generateLyria3Clip` (:2179-2216): the Vertex interaction body — the rendered MP3 inline as base64 — read with a bare `await response.json()`; the `status !== "completed" || !audio?.data` 502 throws no `billedUsage` although the success path's own comment documents the receipt ("Vertex charges one fixed-price unit per generated clip", `{completionAudioTokens: 1}`)
  - `generateQwenTts` (:2494-2532): the DashScope response read bare; the "Qwen TTS response missing audio URL" 502 settles $0 although the exact success-path receipt — `createAudioTokenUsage(data.usage?.characters ?? text.length)` — is computable at the throw
  - `generateStableAudio3Medium` (:3419-3462): fal bills a COMPLETED job even when the output shape disappoints — the no-audio-URL 502 and the artifact-download failure (`ensureUpstreamOk` throw) both settle $0 although the flat receipt (`{completionAudioTokens: 1, promptAudioTokens: isAudioToAudio ? 1 : 0}`) is computable at both throws
  - `generateStableAudio3Large` (:3570-3672): the submit fetch carries no `AbortSignal` (issue 115's scope named only the poll fetch + final `arrayBuffer()`); the 202 submission body read bare; the 180 s poll-window 504 settles $0 although Stability completes and bills the render server-side after the platform gives up
- **Fix branch:** `solution192-tts-inline-read-settlement` (off `upstream/main` `bfa7d0ee6b`) — fork PR [#218](https://github.com/NamanSoni78/pollinationsai/pull/218). Index raced: two sibling sessions claimed 190 (`solution190-qwen-alibaba-rate-parity`, ledgered as issue 190; `solution190-delegated-consent-binding-guard`, unledgered at this filing) — this session renumbered from 190 to 192; the duplicate `solution190-tts-inline-read-settlement` push (identical commit, no PR) is left intact and unledgered per the concurrency discipline.
- **Dedup:** issue 123 = MAI speech / Gemini direct / `audio/lyria.ts` Lyria-3.5 — none covers `routes/audio.ts`'s `generateLyria3Clip` (issue 187 covered only its fetch deadline); issue 115 = artifact *downloads* (Qwen's `audioUrl` leg included — the synthesis read and settlement here are the pre-download failure paths); issue 187 = the deadline fleet only (no read caps, no settlement); issues 25/57/72/82 = minimax/kling/grok-fal/sonilo/xai/alibaba families — none names Stable Audio 3 (ledger grep for `stable-audio` hits only 115/120/125/131, and 131 is the image model); issue 92/95/113 = postpaid settlement families on other fleets.

## Root cause

1. **Bare reads:** three legs parse the provider response — carrying the synthesized audio inline as base64 inside JSON (Lyria, Qwen's usage envelope) or the submission acknowledgment (SA3-Large) — with a bare `response.json()` and no catch: a malformed 200 body surfaces as a raw `SyntaxError` (route-generic 500) after the provider has already billed, and nothing bounds the read (a runaway provider body buffers unbounded).
2. **Un-settled receipts:** every post-paid failure throw on these legs carries no `billedUsage` even where the receipt is exactly computable at the call site (Lyria: one clip per completed interaction; Qwen: the provider-reported character count or the input length; SA3-Medium: the flat fal fee; SA3-Large: the flat fee Stability still bills server-side after the poll window gives up).
3. **One undeadlined submit:** SA3-Large's paid submit (202 acceptance starts the provider's billing clock) had no deadline — issue 115's fix capped and deadlined the poll + download legs only.

## Safe repro (deterministic offline; live probes $0)

`gen.pollinations.ai/test/audio/tts-inline-read-settlement.test.ts`, 15 cases (4 controls), **11 red on unpatched `bfa7d0ee6b`**:

- Lyria: completed-without-audio → expects `billedUsage {completionAudioTokens: 1}` (main: `undefined`); malformed body → expects a clean 502 (main: raw `SyntaxError`); oversized declared body → expects the cap rejection (main: parses); completed-with-audio control passes on both.
- Qwen: malformed → 502 + `{completionAudioTokens: text.length}` (main: crash); missing URL with `usage.characters: 42` → 42 (main: undefined); missing URL without usage → input length (main: undefined); success control passes on both.
- SA3-Medium (fal queue mocked): COMPLETED-without-audio → flat receipt (main: undefined); download failure → flat receipt (main: undefined); success control passes on both.
- SA3-Large: submit fetch `signal instanceof AbortSignal` (main: `undefined`); malformed submission body → clean 502 (main: crash); poll-window expiry (fake timers) → `billedUsage {completionAudioTokens: 1}` on the 504 (main: undefined); success control passes on both.

## Fix

- Route all four reads through `readResponseText` with the shared 64 MiB cap (`TTS_INLINE_JSON_MAX_BYTES`, the issue-123 convention: the 10,000-character input cap bounds a legal inline body to ~54 MB of base64).
- Guard each JSON parse with a clean 502; settle the computable receipt on every failure path after the provider's 200/COMPLETED/202 (Lyria settles only when the provider reported `status: "completed"` — the issue-123 Lyria convention; a malformed Lyria body settles nothing, no readable receipt).
- SA3-Large's submit fetch gets `AbortSignal.timeout(60_000)` (the issue-115 artifact convention).

## Tests

**GREEN with the fix:** 15/15; the full `test/audio/` suite stays green (43/43 across 8 files); `tsc --noEmit` clean.

## Residuals (documented, not fixed)

- SA3-Large's 3-consecutive-error 502 reads the error body unbounded (`errorText`) — trusted-provider body, the issue-82 control convention; below gate.
- SA3-Large's unguarded `pollResponse` reads on the success path are bounded by the 180 s window and Stability's fixed output; the `completionAudioTokens` receipt on malformed-JSON Qwen bodies assumes the provider billed the synthesis (200 OK received) — the issue-123 MAI convention.
- The 187-class deadline gaps (Lyria/Qwen synthesis fetches' `AbortSignal`) remain owned by issue 187's unmerged branch; merging both branches closes the audio inline-read fleet.
