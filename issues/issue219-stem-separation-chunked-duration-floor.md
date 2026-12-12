# Issue 219 — Stem separation output-duration billing floor disabled when upstream omits `Content-Length`

- **Severity:** High (under-billed ElevenLabs stem-separation spend on chunked ZIP responses)
- **Affected (HEAD `c936d1f`):**
  - `gen.pollinations.ai/src/audio/stem-separation.ts:187-228` (`handleStemSeparation`)
- **Fix branch:** `solution219-stem-separation-chunked-duration-floor` (`6b19716`, off `origin/main` `c936d1f`) — fork PR [#250](https://github.com/NamanSoni78/pollinationsai/pull/250)
- **Dedup:** Distinct from `#181` (pre-request `stemRequestCost` MP3 Xing hold floor); covers the post-upstream ZIP output-size floor when `Content-Length` is absent.

## Root cause

`handleStemSeparation` computes an output-size duration floor from `Number(response.headers.get("content-length"))` to counter uploaded container headers that under-report duration. When ElevenLabs returns `Transfer-Encoding: chunked` without `Content-Length`, `Number(null)` is `0`, `outputSeconds` is negative, and `billedSeconds` silently falls back to `inputSeconds` while `response.body` is streamed uncounted. The upstream ElevenLabs `fetch` call also omitted `AbortSignal.timeout(...)`.

## Safe offline verification ($0 live spend)

- **RED on pristine `c936d1f`:** A chunked `1,922,000`-byte `two_stems_v1` ZIP response (~60s at 128 kbps) without `Content-Length` falls back to `inputSeconds` (`1s`).
- **GREEN on `solution219-stem-separation-chunked-duration-floor` (`6b19716`):** Verified offline with Node 24 (`resolveStemResponseBilling` counts `1,922,000` bytes and bills `60s`) and added Vitest tests in `gen.pollinations.ai/test/audio/stem-separation-chunked-floor.test.ts`.

## Fix

1. Extract `resolveStemResponseBilling(response, inputSeconds, variation)`: when `Content-Length` is absent or non-positive, read and count the archive via `readResponseBytes` (capped at `128 MiB`) before computing `outputSeconds` and `billedSeconds`.
2. Attach `AbortSignal.timeout(300_000)` to the ElevenLabs stem-separation `fetch` call.
