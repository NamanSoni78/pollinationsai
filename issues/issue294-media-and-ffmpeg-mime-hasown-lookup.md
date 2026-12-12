# Issue 294: Prototype Property Lookup in `MIME_TYPES` Causes 500 Crash or Metadata Corruption on `.constructor` / `.__proto__` Filenames

- **Severity:** Medium
- **Branch:** `solution294-media-and-ffmpeg-mime-hasown-lookup`
- **Commit:** `7d45204ec`
- **Affected Files:** `media.pollinations.ai/src/index.ts` (`detectContentType`), `apps/mcp/ffmpeg/worker.js`

## Summary
`MIME_TYPES` is a plain object literal inheriting from `Object.prototype`. Indexing `MIME_TYPES[ext]` without an own-property check returned `[Function: Object]` or `Object.prototype` for filenames ending in `.constructor` or `.__proto__`, causing runtime `TypeError` 500s (e.g. `contentType.toLowerCase()`) or corrupted R2/D1 metadata.

## Defensive Fix
- Guarded `MIME_TYPES[ext]` lookups with `Object.hasOwn(MIME_TYPES, ext)` in both `media.pollinations.ai/src/index.ts` and `apps/mcp/ffmpeg/worker.js`.

## Offline Verification
- Extracted and executed `detectContentType` from `media.pollinations.ai/src/index.ts` via `esbuild`:
  - **RED:** `"report.constructor"` returned `function`, `"report.__proto__"` returned `object`.
  - **GREEN:** Both safely fall back to `"text/plain"`, while `"photo.jpg"` still returns `"image/jpeg"`.
