# Issue 315 — User-Media URL Policy Bypass on the Chat Route: Raw `video_url`/`audio_url` Forwarding to Provider-Fetched Fields (SSRF-by-Proxy)

- **Severity:** High (SSRF by proxy against Vercel/Fireworks partner networks from internal/loopback/literal-IP hosts the platform's URL policy exists to block; the image legs of the same route are enforced, so this is the remaining unvalidated surface)
- **Affected:**
  - `gen.pollinations.ai/src/text/transforms/mediaToVercelFiles.ts:17-33` (audio_url/video_url → Vercel `file_data`)
  - `gen.pollinations.ai/src/text/transforms/inputAudioToFireworks.ts:33-37` (any `https://` URL inside `input_audio.data` → Fireworks `audio_url`)
  - Reachable on `POST /v1/chat/completions` via `google/gemini-2.5-flash-lite` and `google/gemini-2.5-flash-lite:search:vercel` (`availableModels.ts:1161,1203`)
- **Base commit:** `pollinations/pollinations` `main` @ `4378408` (2026-12-12)
- **Fix branch:** `solution315-vercel-media-url-policy` (`a742741eb`, off `origin/main` `4378408`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/355

## Root Cause

The chat route applies the platform's user-media URL policy to **images only**: `imageUrlToBase64Transform` (applied to every model, `generateTextPortkey.ts:118`) fetches each image via `fetchUserImage` → `validateUserMediaUrl` and re-inlines it as a data URI — the file's own comment states this exists so providers never fetch user URLs server-side. **Audio and video parts get no such treatment:**

1. `mediaToVercelFiles` takes the raw user string from `{type:"video_url", video_url:{url}}` or `{type:"audio_url", audio_url:{url}}` and hands it to Vercel Chat Completions as `file_data` — a field **the provider fetches server-side**. The schema union admits these parts with zero URL constraints (`shared/schemas/openai.ts:97-105`: `url: z.string()` — "Supports YouTube URLs, gs://, https://, or data: URLs") plus a catch-all `z.object({type: z.string()}).passthrough()` part (`:158`), so a client can send `http://169.254.169.254/latest/meta-data/` verbatim.
2. `inputAudioToFireworks` forwards any `https://` URL it finds in `input_audio.data` — a field documented as base64-only — straight to Fireworks' provider-fetched `audio_url` shape. Only `https://media.pollinations.ai/` and `data:audio/` are special-cased; any other https URL (e.g. an internal host) passes raw.

The same class was already fixed on the `/3d/` routes (issue 16 — `image=` parameter); issue 54/74/226 cover *our own* server-side fetch legs. No prior filing covers the chat route's audio/video part forwarding (dedup: grep over all 350 issue files for `mediaToVercelFiles`, `inputAudioToFireworks`, `video_url`, `audio_url`, `vercel search`, `file_data`; the only prior `inputAudioToFireworks` note is a below-gate case-sensitivity residual with no bypass).

## Impact

An authenticated caller of either Vercel-backed model can make the provider's backend issue a GET to a host the platform's URL policy refuses: loopback names, literal IPv4s (metadata services, internal ranges), credentialed URLs. This is a network-position proxy: the fetch originates from the provider's egress, disclosing internal topology/reachability to the attacker via error and timing behavior, and consuming provider quota.

## Safe Repro (offline, unit-level, $0 live spend)

`test/text/transforms/mediaToVercelFiles.test.ts` — RED on unpatched `origin/main`:

- `{type:"video_url", video_url:{url:"http://169.254.169.254/latest/meta-data/"}}` → output part is `{type:"file", file:{file_data:"http://169.254.169.254/latest/meta-data/", filename:"video.mp4"}}` — the raw internal URL forwarded, no validation ran.
- `{type:"audio_url", audio_url:{url:"https://localhost:8443/secret"}}` → forwarded verbatim into `file_data`.

## Fix

Both transforms now run `validateUserMediaUrl` (the repo's shared policy: HTTP(S) only, no credentials/loopback/literal-IP hosts) on non-`data:` URLs before forwarding; rejected parts become a short explanatory text part so the request degrades, not fails. `data:` URIs and `https://media.pollinations.ai/` (our own media host, HTTPS-only by construction) pass unchanged — mirroring the image route's treatment.

## Verification

- RED 2/2 on unpatched main (cases above), GREEN 4/4 with the patch (clean pass-through, IP reject, localhost reject, `data:` passthrough).
- `inputAudioToFireworks.test.ts` unchanged-green (5/5 including the existing suite's unchanged expectations).
- Adjacent transform suites (`imageUrlToBase64Transform` 20, `pdfFileParts` 8, `createMessageTransform` 1) — 34/34 total.
- `tsc --noEmit` clean.
- Live spend: $0 (all verification offline at the transform level).
