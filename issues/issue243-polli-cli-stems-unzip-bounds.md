# Issue 243: Unbounded ZIP Bomb Decompression & Dot-Segment Path Traversal in `packages/polli-cli/src/commands/gen/stems.ts`

- **Severity:** High (Client-Side Zip Bomb DoS & Path Traversal in `polli-cli` stem extraction)
- **Component:** `packages/polli-cli/src/commands/gen/stems.ts` (`unzip`)
- **Base Commit:** `upstream/main` `15c191d`
- **Fix Branch:** `solution243-polli-cli-stems-unzip-bounds` (`6fea31e`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/263

## Root Cause
`unzip()` in `packages/polli-cli/src/commands/gen/stems.ts` parsed ZIP EOCD/central-directory/local headers without bounds checks, inflated entries with uncapped `inflateRawSync(...)` (no entry-count, per-entry, or cumulative output byte limits), and accepted filenames containing dot-segments or backslashes (`foo/..`, `..\`), exposing CLI users to memory exhaustion via zip bombs and unsafe path traversal when extracting untrusted or tampered stem archives.

## Safe Offline Verification (Unit Test)
Verified strictly offline (`$0` live spend; no live endpoints probed) with regression tests in `packages/polli-cli/src/commands/gen/stems-unzip.test.ts`:
- Verified zip-bomb payloads exceeding per-entry (`100 MiB`), total (`250 MiB`), or entry-count (`64`) limits are rejected cleanly via `inflateRawSync(..., { maxOutputLength })` and cumulative counters.
- Verified malformed/out-of-bounds EOCD, central-directory, and local headers fail closed.
- Verified dot-segment and backslash traversal filenames (`foo/..`, `../x`, `a\b`) are rejected.

## Remediation
- Exported hardened `unzip()` in `packages/polli-cli/src/commands/gen/stems.ts` with entry count cap (`64`), per-entry (`100 MiB`) and total (`250 MiB`) decompression caps (`inflateRawSync(..., { maxOutputLength })`), EOCD/central-directory/local-header bounds checks, and strict rejection of dot-segment/backslash traversal filenames.
- Added regression tests in `packages/polli-cli/src/commands/gen/stems-unzip.test.ts`.
