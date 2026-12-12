# Issue 304 — Missing pre-parse `bodyLimit` before `resolveModel` on the speech routes

- **Severity:** High (unauthenticated pre-401 Worker memory exhaustion → deterministic Cloudflare 1102 isolate kill on the shared gen worker; same class as the filed #56/#100/#109/#220 family)
- **Affected (HEAD `4378408`):**
  - `gen.pollinations.ai/src/routes/audio.ts:4857-4866` — `/v1/audio/speech` chain: `resolveModel` → `track` → `prepareGenerationRequest` → `speechAudioCache` → `generationAccess` (no `bodyLimit`)
  - `gen.pollinations.ai/src/routes/audio.ts:4982-4996` — `/v1/audio/speech/with-timestamps`, same shape (double pre-auth parse: `resolveModel` + `textCache`'s `formData()`)
  - Parse sites: `gen.pollinations.ai/src/middleware/model.ts:274-284` (`resolveModel` buffers `await c.req.formData()` for every multipart POST, before any rejecting gate) and `gen.pollinations.ai/src/middleware/generation-cache.ts:185,194` (second parse); `parseSpeechRequest` (`audio.ts:2322-2400`) explicitly accepts `multipart/form-data`
- **Fix branch:** `solution304-speech-preauth-body-limit` (`c99d6e08f9`, off `origin/main` `4378408`) — fork PR [#329](https://github.com/NamanSoni78/pollinationsai/pull/329)
- **Dedup:** the mount-list completion of the filed body-limit family, the issue-109 precedent applied. Issue #220 (`solution220`, fork PR #251) named exactly four routes — `/v1/audio/voice-changer`, `/v1/audio/voice-isolator`, `/alpha/audio/stem-separation`, `/v1/images/edits` — and upstream's own PR #22064 caps those same four. The two speech routes appear in none of #56 / #100 / #109 / #117 / #180 / #220 / #223, and #284 (`largeChatBody`) is the chat-route auth-bypass family, different route and middleware. No other open upstream PR touches the speech chains.

## Root cause

Both speech routes are multipart-capable POSTs. Their middleware chains run `resolveModel` before `generationAccess` can reject an anonymous caller, and `resolveModel`'s generic branch parses the entire body (`await c.req.formData()`, `model.ts:274-284`) for every `multipart/form-data` POST to extract the `model` field. Neither chain mounts a `bodyLimit`, so an unauthenticated request of arbitrary size is fully buffered into the 128 MB isolate **before** the first rejecting gate. `with-timestamps` is worse: its chain contains `textCache`, whose cache-key builder parses the body a second time (`generation-cache.ts:185` multipart `formData()` / `:194` `c.req.text()`), so the body is held twice. The documented per-field caps and the 50 MB-style checks inside `parseSpeechRequest` only run after the parse.

Upstream merged none of the fork's family fixes; it is independently fixing the family via PR #22064, which added the `bodyLimit({ maxSize: 51 * 1024 * 1024 })` mount to the four routes #220 named — the two speech routes were missed by both #220 and #22064.

## Safe repro (non-destructive, anonymous, $0 spend — executed live)

| Probe | Result |
|---|---|
| Tiny JSON `POST /v1/audio/speech` (no key) | 401 in **0.30 s** (nothing to buffer — timing baseline) |
| 51 MiB multipart `POST /v1/audio/speech` | 401 in **2.03 s** (53,477,594 bytes buffered pre-auth; the 401 gate sits *after* the `resolveModel` parse site) |
| 51 MiB multipart `POST /v1/audio/speech/with-timestamps` | 401 in **2.12 s** (double pre-auth parse via `resolveModel` + `textCache`) |
| Single 100 MiB multipart `POST /v1/audio/speech/with-timestamps` | **503 `error code: 1102`** — deterministic Cloudflare isolate memory kill, one anonymous request |
| Control: 51 MiB multipart `POST /v1/audio/transcriptions` | **413** "Transcription audio must be 50 MB or smaller." in 0.6 s (the capped sibling route refuses cheaply) |

Offline: source-order assertion (mirrors #22064's `multipart-preparse-body-limits.test.ts`) is RED on `origin/main` — no `bodyLimit` precedes either speech `resolveModel` — and GREEN on the fix branch.

## Fix

`bodyLimit({ maxSize: 51 * 1024 * 1024, onError: () => { throw new HTTPException(413, { message: "…must be 50 MB or smaller." }) } })` mounted between `describeRoute` and `resolveModel` in both speech chains (`audio.ts`), the identical pattern and ceiling PR #22064 uses on the four sibling routes. `bodyLimit` (audio.ts:35) and `HTTPException` (audio.ts:38) are already imported at HEAD. New test `gen.pollinations.ai/test/speech-preparse-body-limits.test.ts` pins the ordering and the ceiling for both routes.
