# Issue 318 — Unbounded Recursion Stack-Overflow DoS in Gemini/Vertex `sanitizeToolSchemas`

- **Severity:** High (low-bandwidth Worker `RangeError` crash before upstream dispatch or billing across 22 Gemini/Vertex models)
- **Affected:** `gen.pollinations.ai/src/text/transforms/sanitizeToolSchemas.ts`
- **Base commit:** `pollinations/pollinations` `main` @ `4378408` (2026-12-12)
- **Fix branch:** `solution318-sanitize-tool-schemas-depth-node-cap` (`f0115a5`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/358

## Root Cause

`FunctionParametersSchema` accepts arbitrary JSON objects for `tools[].function.parameters`, and `sanitize()` recursively walks arrays, `properties`, `$defs`, and nested objects with no nesting-depth or node-count cap, allowing deeply nested schemas to trigger `RangeError: Maximum call stack size exceeded`.

## Safe Offline Verification (`$0` live spend)

- Offline `esbuild` bundle + `node --test` (`3/3` passing) verifying deterministic HTTP `400` rejection on depth > 32 and node count > 5,000 while preserving valid nested schemas.

## Fix

- Added `MAX_SCHEMA_DEPTH = 32` and `MAX_SCHEMA_NODES = 5_000` checks throwing `HTTPException(400)`.
