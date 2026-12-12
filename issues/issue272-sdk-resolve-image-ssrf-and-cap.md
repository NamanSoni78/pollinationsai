# Issue 272 — Full-Read SSRF & Unbounded Memory Read in `Pollinations.resolveImageItem()` (`@pollinations/sdk`)

- **Severity:** High (server-side SSRF + OOM DoS in Node.js / worker SDK deployments)
- **Affected:** `packages/sdk/src/client.ts:640-662` (`resolveImageItem`, called by `imageGenerate` and `imageEdit`)
- **Base commit:** `pollinations/pollinations` `main` @ `4378408` (2026-12-12)
- **Fix branch:** `solution256-sdk-resolve-image-ssrf-and-cap` (`baf2ae2`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/299

## Root Cause

`resolveImageItem()` passes server-supplied `item.url` directly to `fetchWithTimeout(url, {}, ...)` with no scheme/host validation, default `redirect: "follow"`, and unbounded `imgResponse.arrayBuffer()`.

## Impact

A malicious or compromised upstream/BYOM image provider returning an internal URL (or a public URL that `302`-redirects to loopback/RFC1918/metadata) causes server-side SDK hosts to fetch internal resources and return raw bytes in `ImageResponse.buffer`, or exhaust process memory on oversized responses.

## Safe Offline Verification (`$0` live spend)

- Bundled `packages/sdk/src/client.ts` with `esbuild` and ran `node --test` directly against `Pollinations.imageGenerate()` (`3/3` pass): metadata URL blocked before second fetch, `302`-to-loopback blocked with `redirect: "manual"`, oversized `Content-Length` rejected without buffering.

## Fix

- Add `assertSafeImageUrl()` enforcing `https:`, rejecting credentials, localhost/`.local`/`.internal`, IPv6 literals, and private/loopback/link-local IPv4 ranges.
- Use `redirect: "manual"` with a bounded hop loop (`MAX_IMAGE_REDIRECTS = 3`), cancelling bodies and re-validating every `Location` hop.
- Add `readBoundedArrayBuffer()` enforcing a `50 MiB` cap with `Content-Length` pre-check and stream cancellation.
