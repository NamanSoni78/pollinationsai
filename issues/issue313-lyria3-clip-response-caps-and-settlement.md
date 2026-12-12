# Issue #313: `generateLyria3Clip` Reads the Vertex Response Unbounded, Lets a Malformed Body 500, and Settles Nothing on the Failure Path

- **Severity:** Medium-High (provider-output memory exhaustion class + postpaid settlement drop — the issue-123 mechanism on the one remaining inline-JSON TTS leg)
- **Affected:** `gen.pollinations.ai/src/routes/audio.ts` `generateLyria3Clip` (:2139 on `upstream/main` `437840881`)
- **Base Commit:** `upstream/main` @ `437840881` (`chore: release SDK 5.1.0-alpha.50 and CLI 0.1.108 (#22023)`)
- **Fix Branch:** `solution264-lyria3-clip-response-caps-and-settlement` (`d19786911463c063918e94c3fb110f7857ad0fdf`, off `437840881`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/286
- **Dedup:** issue 123 (MAI speech / Gemini-TTS-direct / Lyria-direct `generateLyria35`) explicitly did NOT touch this function — `generateLyria3Clip` is the separate Vertex-AI-Platform `interactions` leg for `google/lyria-3-clip-preview` (audio.ts:3693 dispatch). Issue 187/PR #213 added only the fetch `AbortSignal` to this same call site (unmerged) and recorded nothing about caps or settlement. Issue 98 covered the fal Lyria download. No other registry entry names `generateLyria3Clip`.

## Root Cause

1. **Unbounded uncaught read:** the Vertex `interactions` response — which carries the full 30-second MP3 inline as base64 inside JSON — is parsed with a bare `await response.json()` (audio.ts:2162) with no catch and no byte cap. A malformed body surfaces as a raw `SyntaxError` (500) after Google has already billed the clip, and a runaway/inflated provider response buffers unbounded (base64 string + `atob` binary string + `Uint8Array` all resident).
2. **No fetch deadline at HEAD:** issue 187's `AbortSignal` lives on its unmerged branch (`solution187`); at the audited base `437840881` this fetch has no timeout of its own.
3. **Postpaid settlement drop:** the failure-path 502 (`"Lyria returned no completed MP3 audio output"`, audio.ts:2185) carries no `billedUsage` — but Vertex charges one fixed-price unit per completed interaction, and when `result.status === "completed"` while the audio block is missing/malformed the provider HAS billed. The caller is told the request was free.

## Safe Repro (deterministic offline; $0 live spend)

`gen.pollinations.ai/test/audio/lyria3-clip-caps.test.ts`, 6 cases, plain vitest + `vi.spyOn(globalThis, "fetch")` (no `cloudflare:test`):

- **RED on unpatched `437840881` — 4 failed / 2 passed:** the fetch init has no `signal`; an oversized (>64 MiB) body is fully parsed instead of rejected; malformed JSON throws a raw `SyntaxError` instead of a clean 502 `UpstreamError`; the completed-without-audio 502 has `billedUsage === undefined`.
- **Controls (pass on both):** no settlement when the provider never reported `status: "completed"`; success path unchanged (bytes out, one `completionAudioTokens` billed, `audio/mpeg` content type).

## Fix (mirrors the issue-123/solution123 conventions)

1. `signal: AbortSignal.timeout(120_000)` on the Vertex fetch (the audio-fleet budget convention).
2. `readResponseText(response, 64 * 1024 * 1024, …)` from `@shared/response-bytes.ts` — the single text cap also bounds the base64 payload before `atob`; cap breach → clean `UpstreamError` 502 `"Lyria response too large: N bytes"`.
3. `JSON.parse` inside try/catch → clean `UpstreamError` 502 `"Lyria returned a malformed JSON response"` (parse error preserved as `cause`) — never a raw 500.
4. The failure 502 settles `billedUsage: { completionAudioTokens: 1 }` exactly when the provider reported `result.status === "completed"` (the issue-123 Lyria convention: settle one song per completed interaction); the not-completed path settles nothing.

## Tests

**GREEN with the fix: 6/6**; the full `test/audio/` suite stays green (34/34 across 8 files); `npx tsc --noEmit` in `gen.pollinations.ai` clean; `biome check` clean on both changed files.

## Residuals

- Issue 187's unmerged branch also patches this fetch's `AbortSignal` — merging both branches is additive, not conflicting (both add `signal` with the same 120 s value only once per side; a trivial merge resolution if both land).
