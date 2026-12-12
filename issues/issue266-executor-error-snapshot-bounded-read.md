# Issue #266: Unbounded Failed-Run Error-Snapshot Buffering in the Generation Coordinator Executor

- **Severity**: High
- **Target**: `gen.pollinations.ai/src/utils/execute-generation.ts`
- **Base Commit**: `4378408` (`origin/main`)
- **Fix Branch**: `solution266-executor-error-snapshot-bounded-read` (`42a0ed5`)
- **PR**: https://github.com/NamanSoni78/pollinationsai/pull/285

## Root Cause

In `gen.pollinations.ai/src/utils/execute-generation.ts` at base `4378408`:

1. `captureError()` (lines 29–34 at HEAD) read the failed-run response with `(await response.arrayBuffer()).slice(0, ERROR_BODY_BYTES)` — the 64 KiB cap was applied only **after** the complete body had been buffered. The cap bounded what was *stored*, not what was *read into the isolate*. `executeGeneration()` is invoked by the `GenerationCoordinator` durable-object alarm (and by the `/internal/generation` handoff worker leg at line 231), so **every failed public media generation** (`GET /image/:prompt`, `GET /video/:prompt`, `POST /v1/images/generations`, `/v1/audio/*`, and the chat/responses media legs) funnels the full upstream error envelope — whose `details.upstreamBody` embeds the raw provider error body — into the single-threaded DO executor. A community-endpoint publisher (or a misbehaving provider) can size that body arbitrarily, exhausting the executor isolate and pinning the coordination point for all joiners of the job. The sibling families that cap error bodies (issue 84 speech, 71 transcription/embeddings, 16 text proxy, 240 the e2b routes, 258 image direct fetch) all guard the **fetch-site per modality**; none guarded the executor-side snapshot read, which is the last-resort layer for every provider and modality (and on upstream HEAD the community fetch-site caps are themselves not yet merged, so the vector is live end-to-end).
2. Companion leg, same family: the `uncached` text outcome (line 148 at HEAD) buffered the entire 200 body with `await response.text()` ahead of the coordinator RPC — bounded only de facto by the ~32 MiB RPC cap, and past it the RPC throws *after* the DO has already buffered the whole body.

Not present in the 267-issue registry or any `solution*` branch; the round-123 continuation session's residual queue (WORKLOG) also does not list the executor snapshot read.

## Safe Offline Reproduction

Workers Vitest suite `gen.pollinations.ai/test/execute-generation-error-snapshot.test.ts` (100% offline, $0 live spend):

- **Before patch (RED):** `captureError` on a 25 MiB failed-run body pulled **26,214,400 bytes** through a counting stream before slicing to 64 KiB (assertion `pulled <= 327,680` fails).
- **After patch (GREEN):** pulled at most cap + one chunk (327,680); stored snapshot bytes, status, and header filtering (`content-type`, `retry-after`, `x-moderation-*`, `x-safety-*`) byte-identical for normal bodies; `readUncachedTextBody` returns ordinary bodies unchanged and fails closed past the 8 MiB cap without draining the stream.
- Suite 4/4 green; `tsc --noEmit` clean; adjacent suites `generation-coordinator` + `async-jobs` + `media-responses` 56/56 green.

## Fix

- `captureError()` reads at most `ERROR_BODY_BYTES` via a new bounded reader (`readAtMost`) that **cancels the remainder of the stream** (truncate-mode: stored snapshot unchanged for bodies ≤ 64 KiB, so zero behavior change on the normal path).
- The uncached-text branch routes through the existing shared `readResponseText` primitive with an **8 MiB fail-closed cap** (far above any legitimate text completion, far below the isolate/RPC bounds).
- Commit `42a0ed5` on `solution266-executor-error-snapshot-bounded-read` → fork PR #285.
