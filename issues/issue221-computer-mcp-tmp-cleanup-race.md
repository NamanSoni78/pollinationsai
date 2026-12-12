# Issue 221 — Concurrent `/tmp` Wipe Race Across Interleaved Tool Calls in `apps/mcp/computer`

- **Severity:** Medium–High (cross-request data loss & failed billed executions in single-DO workspace)
- **Affected:** `apps/mcp/computer/src/server.ts:96-143`
- **Base commit:** `pollinations/pollinations` `main` @ `c936d1f` (2026-12-12)
- **Fix branch:** `solution221-computer-mcp-tmp-cleanup-race` (`8be53d7`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/245

## Root Cause

Each user maps to a single `Computer` Durable Object (`idFromName(\`user:${userId}\`)`) that handles concurrent `bash` and `javascript` tool calls against the same `WorkspaceClient`. In `run()`, the `finally` block unconditionally runs `workspace.fs.rm("/tmp", { recursive: true })` whenever any single call completes, without checking whether sibling calls are still active.

## Impact

When two tool calls overlap in the same user's Durable Object (common with parallel agent tool calls), the faster call wipes `/tmp` while the slower call is still reading or writing scratch files, causing `ENOENT` failures and silent scratch-data loss on already-billed executions.

## Safe Offline Verification (`$0` live spend)

- Transpiled `apps/mcp/computer/src/server.ts` with `esbuild` (`0` errors).
- Verified via offline `node --test` (`1/1` pass) that overlapping executions keep `/tmp` intact until the final active call finishes, and new executions wait for any in-flight `/tmp` cleanup before recreating `/tmp`.

## Fix

- Maintain a `WeakMap<WorkspaceClient, { active: number; cleanup: Promise<void> }>` in `apps/mcp/computer/src/server.ts`.
- Before registering a new execution from idle (`active === 0`), await any in-flight `cleanup` promise.
- Increment `active` before `mkdir("/tmp")` and decrement in `finally`, running `workspace.fs.rm("/tmp", { recursive: true })` only when `active` drops back to `0`.
