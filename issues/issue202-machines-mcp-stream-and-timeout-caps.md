# Issue 202 — Worker OOM (`read_file` full buffering + `[...text]` amplification), `timeoutMs: 0` hang, and unbounded pagination in `machines` MCP

- **Severity:** High (Worker isolate OOM DoS & unbounded command/pagination execution)
- **Affected (HEAD `55c52b2`):**
  - `apps/mcp/machines/worker.js:15-20, 146-148, 249-288, 339-348`
- **Fix branch:** `solution202-machines-mcp-stream-and-timeout-caps` (`c6c8241`, off `origin/main` `55c52b2`) — fork PR [#230](https://github.com/NamanSoni78/pollinationsai/pull/230)
- **Dedup:** Checked `issues/` through #199; E2B/sandbox entries (#33, #97, #140, #177) covered login expiry, edge rate limiter, proxy body limit, and sandbox ID interpolation — none covered `apps/mcp/machines/worker.js` memory/timeout/pagination bounds.

## Root cause

1. `read_file` called `sandbox.files.read(path, { format: "text", user })`, buffering arbitrarily large sandbox files into the 128 MB Cloudflare Worker isolate heap before truncating.
2. `cut(text)` unconditionally allocated `[...text]` across the entire string before slicing to `OUTPUT_LIMIT` (`100_000`).
3. `run_command` accepted `timeoutMs: 0` ("0 disables the timeout"), allowing unbounded execution.
4. `list_sandboxes` looped `while (paginator.hasNext)` with no page or item cap.

## Safe offline verification ($0 live spend)

Verified via offline Node `node --test` (`test_202.mjs`):
- **RED on pristine `55c52b2`:** `cut()` spreads `[...text]`, `read_file` uses `format: "text"` with no byte cap, `timeoutMs` allows `0` with no `.max(...)`, and `list_sandboxes` has no page cap.
- **GREEN on `solution202-machines-mcp-stream-and-timeout-caps` (`c6c8241`):** 2/2 tests pass — `cut()` slices by Unicode code points in O(1) extra memory (verified on ASCII + surrogate-pair emoji strings), `read_file` streams with a 400 KiB byte cap and cancels on overflow, `timeoutMs` is bounded to `1_000..300_000` ms, and `list_sandboxes` caps at 20 pages / 500 items.

## Fix

Hardened `apps/mcp/machines/worker.js` with `readBoundedTextStream` (`format: "stream"`, 400 KiB cap), O(1)-space `cut()`, `timeoutMs` bounds (`1_000..300_000` ms), and `list_sandboxes` pagination limits.
