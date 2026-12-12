# Issue 216 — SSRF via unchecked HTTP redirects in `fetchReferenceAudio`

- **Severity:** High (SSRF bypass of `validateUserMediaUrl` on `/v1/audio/speech` reference audio downloads)
- **Affected (HEAD `55c52b2`):**
  - `gen.pollinations.ai/src/routes/audio.ts:264-295` (`fetchReferenceAudio`)
- **Fix branch:** `solution212-audio-reference-redirect-ssrf` (`e008db8`, off `origin/main` `55c52b2`) — fork PR [#234](https://github.com/NamanSoni78/pollinationsai/pull/234) *(filed as `issue216` on `issues_mds` to avoid colliding with sibling Round 114's `issue212-async-job-cross-account-refusal-isolation.md`)*
- **Dedup:** Checked `issues/` through `#215` and `fork` branches; no prior issue covers `fetchReferenceAudio` redirect handling.

## Root cause

`fetchReferenceAudio` validates the caller-supplied `reference_audio` URL with `validateUserMediaUrl`, which blocks non-HTTP(S) schemes, credentials, `localhost`, and literal IPv4/IPv6 addresses. However, it then calls `fetch(url, { headers, signal })` without `redirect: "manual"`, defaulting to automatic redirect following. A public URL returning a `3xx` `Location` header to a blocked loopback, link-local, or private IP target bypasses `validateUserMediaUrl`. Every sibling user-media fetcher (`prunaModel.ts`, `imageUrlToBase64Transform.ts`, `mediaToBedrock.ts`, `shared/community-media.ts`) sets `redirect: "manual"`.

## Safe offline verification ($0 live spend)

- **RED on pristine `55c52b2`:** `fetchReferenceAudio` omits `redirect: "manual"` and never inspects `3xx` `Location` headers.
- **GREEN on `solution212-audio-reference-redirect-ssrf` (`e008db8`):** Added `gen.pollinations.ai/test/audio/reference-audio-redirect.test.ts` covering `redirect: "manual"`, `400` rejection of `302` redirects to `127.0.0.1`, bounded public redirect following, and hop-cap enforcement (`MAX_REFERENCE_AUDIO_REDIRECTS = 3`); verified `validateUserMediaUrl` and structural invariants offline with Node 24.

## Fix

1. Pass `redirect: "manual"` in `fetchReferenceAudio` and follow at most `MAX_REFERENCE_AUDIO_REDIRECTS = 3` hops, resolving each `Location` header against the current URL and re-validating it via `validateUserMediaUrl` before fetching.
2. Cancel `response.body` on `3xx` and non-`ok` responses.
3. Exported `fetchReferenceAudio` and added regression tests in `gen.pollinations.ai/test/audio/reference-audio-redirect.test.ts`.
