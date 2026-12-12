# Issue 221 — Concurrent `/tmp` wipe race across overlapping tool calls in `apps/mcp/computer`

- **Severity:** Medium-High (reliability / active scratch-file and `stdin` data corruption on concurrent DO calls)
- **Affected (HEAD `c936d1f`):**
  - `apps/mcp/computer/src/server.ts:96-131` (`run`)
- **Fix branch:** `solution221-computer-mcp-concurrent-tmp-race` (`4bc92f0`, off `origin/main` `c936d1f`) — fork PR [#252](https://github.com/NamanSoni78/pollinationsai/pull/252)
- **Dedup note:** A sibling agent concurrently pushed `solution221-computer-mcp-tmp-cleanup-race` mid-flight while this branch was being pushed; both branches are preserved untouched so the maintainer/user can choose the preferred implementation (`WeakMap<WorkspaceClient, number>` ref-count here).

## Root cause

`run()` creates `/tmp` and unconditionally deletes `/tmp` recursively in `finally`. Because Durable Objects interleave async `fetch()` executions across `await` boundaries (`handle.result()`), a faster concurrent tool call finishing wipes `/tmp`—including an overlapping call's active scratch files and `stdin` backing file.

## Safe offline verification ($0 live spend)

- Added `apps/mcp/computer/test/tmp-concurrency.test.ts` testing two overlapping `run()` invocations on the same `workspace` where Call B finishes before Call A; asserts `workspace.fs.rm("/tmp")` is deferred until Call A also finishes.

## Fix

Added a module-level `WeakMap<WorkspaceClient, number>` (`activeRunsByWorkspace`) in `apps/mcp/computer/src/server.ts` so `/tmp` is only cleared in `finally` when the active run count for that workspace drops to `0`.
