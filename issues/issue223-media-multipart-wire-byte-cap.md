# Issue #223: Unbounded Wire-Byte Draining in `stageMultipartUpload` on Chunked Multipart Uploads

- **Severity:** High (Unbounded Stream Draining / Worker Resource Exhaustion)
- **Affected Files:**
  - `media.pollinations.ai/src/multipart-upload.ts` (lines 149–192)
  - `media.pollinations.ai/src/index.ts` (lines 735–755)
- **Fix Branch:** `solution223-media-multipart-wire-byte-cap` (`a6fdabc6`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/243
- **Base Commit:** `pollinations/pollinations@c936d1f8`

## Root Cause
`media.pollinations.ai/src/index.ts` enforces `bufferedWireLimit` (`uploadMaxSize + 1 MiB`) only when `Content-Length` is present and valid (`Number.isSafeInteger(requestSize)`). When a `POST /upload` `multipart/form-data` request uses chunked transfer encoding (omitting `Content-Length`), that guard is bypassed and `stageMultipartUpload` pipes `request.body` directly into Busboy with no total wire-byte cap:
1. Unexpected file parts (`name !== "file"`) called `file.resume()` with no `limit` listener, so Busboy silently drained and discarded arbitrary data past `limits.fileSize` without aborting the stream.
2. Oversized text fields or trailing bytes past the closing boundary were also drained in full before Busboy finalized the part, allowing unbounded CPU and network consumption on the Worker.

## Fix
- Added `createWireByteLimiter(maxWireBytes, maxSize)` (`Transform` stream) in `media.pollinations.ai/src/multipart-upload.ts`, piping `Readable.fromWeb(request.body)` through it with a hard cap of `maxSize + 1 MiB` (matching `bufferedWireLimit` in `index.ts`) and returning HTTP `413` immediately once exceeded.
- Attached `file.once("limit", ...)` (and a teardown `file.on("error", () => {})` listener) on ignored non-`file` parts, aborting the `pipeline` via `AbortController` with HTTP `413` as soon as the limit is hit.

## Isolated Unit Test Verification
Verified offline with Vitest (`media.pollinations.ai/test/multipart-upload.test.ts` — **3/3 passing** with real `busboy`):
1. A chunked (`ReadableStream`, no `Content-Length`) multipart request with a 5 MiB ignored file part aborts immediately with `status: 413` after pulling well under 2 MiB from the source stream.
2. A chunked multipart request with a 5 MiB text field aborts immediately with `status: 413` after pulling well under 2 MiB from the source stream.
3. A valid chunked multipart upload within `maxSize` stages and returns the expected file metadata and bytes.
4. `esbuild` transpile check on `multipart-upload.ts` passed cleanly.
5. Live spend: `$0` (100% offline unit tests).
