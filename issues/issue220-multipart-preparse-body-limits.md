# Issue 220 — Missing pre-parse `bodyLimit` before `resolveModel` on sibling multipart upload routes

- **Severity:** High (Worker memory exhaustion before handler file-size checks execute)
- **Affected (HEAD `c936d1f`):**
  - `gen.pollinations.ai/src/routes/audio.ts:4630, 4686` (`/v1/audio/voice-changer`, `/v1/audio/voice-isolator`)
  - `gen.pollinations.ai/src/routes/stem-separation.ts:87` (`/alpha/audio/stem-separation`)
  - `gen.pollinations.ai/src/routes/proxy.ts:1393` (`/v1/images/edits`)
- **Fix branch:** `solution220-multipart-preparse-body-limits` (`e78eac6`, off `origin/main` `c936d1f`) — fork PR [#251](https://github.com/NamanSoni78/pollinationsai/pull/251)
- **Dedup:** Distinct from `#180` (counted-byte middleware helper) and `#223` (`media.pollinations.ai` multipart wire cap); these four `gen.pollinations.ai` routes omitted `bodyLimit` entirely ahead of `resolveModel`.

## Root cause

`/v1/audio/transcriptions` registers `bodyLimit({ maxSize: 51 * 1024 * 1024 })` before `resolveModel` because `resolveModel` buffers `c.req.formData()` into memory. The four sibling multipart routes (`/v1/audio/voice-changer`, `/v1/audio/voice-isolator`, `/alpha/audio/stem-separation`, and `/v1/images/edits`) omit `bodyLimit` ahead of `resolveModel`, allowing oversized multipart uploads (or large non-`file` fields) to be buffered before route-level `file.size` checks run.

## Safe offline verification ($0 live spend)

- **RED on pristine `c936d1f`:** None of the four routes register `bodyLimit` before `resolveModel`.
- **GREEN on `solution220-multipart-preparse-body-limits` (`e78eac6`):** Verified offline with Node 24 and added Vitest suite `gen.pollinations.ai/test/multipart-preparse-body-limits.test.ts` asserting `bodyLimit({ maxSize: 51 * 1024 * 1024 })` precedes `resolveModel` on all four routes.

## Fix

Registered `bodyLimit({ maxSize: 51 * 1024 * 1024 })` throwing `HTTPException(413)` immediately before `resolveModel` on `/v1/audio/voice-changer`, `/v1/audio/voice-isolator`, `/alpha/audio/stem-separation`, and `/v1/images/edits`.
