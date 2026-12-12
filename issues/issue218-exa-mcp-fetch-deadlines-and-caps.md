# Issue 218 — Exa MCP missing fetch deadlines, unbounded upstream JSON buffering, and uncapped `maxCharacters`

- **Severity:** High (stranded D1 wallet holds / Worker OOM before `usage_receipt` settlement)
- **Affected (HEAD `c936d1f`):**
  - `apps/mcp/exa/worker.js:21-33` (`callExa`)
  - `apps/mcp/exa/worker.js:138, 175` (`web_search_exa` / `web_fetch_exa` Zod input schemas)
- **Fix branch:** `solution218-exa-mcp-fetch-deadlines-and-caps` (`a97b383`, off `origin/main` `c936d1f`) — fork PR [#249](https://github.com/NamanSoni78/pollinationsai/pull/249)
- **Dedup:** Checked `issues/` and `fork` branches; no prior issue covers `apps/mcp/exa/worker.js` fetch deadlines, upstream response byte caps, or `maxCharacters` bounds.

## Root cause

1. `callExa()` invokes `fetchImpl` against `https://api.exa.ai` without `AbortSignal.timeout(...)` or `redirect: "manual"`, and buffers the upstream response via unbounded `await response.json()`.
2. `web_fetch_exa` accepts an unbounded positive integer `maxCharacters` across up to 20 URLs (`EXA_MAX_FETCH_URLS`), and `web_search_exa` accepts an unbounded `query`.
3. Because `exa` is a billed `usage_receipt` MCP server with preflight D1 wallet holds in `gen.pollinations.ai/src/routes/mcp.ts`, a stalled or oversized Exa response can hang or OOM the Worker before `withMcpUsageHeaders` settles/releases the hold.

## Safe offline verification ($0 live spend)

- **RED on pristine `c936d1f`:** `callExa` omits `signal`, `redirect`, and any response byte limit; `maxCharacters` has no `.max(...)`.
- **GREEN on `solution218-exa-mcp-fetch-deadlines-and-caps` (`a97b383`):** Verified `readResponseText` stream cancellation at byte cap offline with Node 24 and added regression tests to `apps/mcp/exa/worker.test.js`.

## Fix

1. Enforce `AbortSignal.timeout(30_000)` + `redirect: "manual"` in `callExa()` and convert fetch/abort failures into `ExaFailure(502, "Exa request failed")`.
2. Replace `await response.json()` with `readResponseText(response, 4 * 1024 * 1024, ...)` + `JSON.parse`, cancelling `response.body` in `finally`.
3. Bound `maxCharacters` (`<= 50_000`) and `query` (`<= 2_000`) in Zod schemas.
