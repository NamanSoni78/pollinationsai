# Issue 211 — Composio MCP missing fetch deadlines and unbounded upstream JSON buffering

- **Severity:** High (stranded D1 wallet holds / Worker hang & OOM before `usage_receipt` settlement)
- **Affected (HEAD `55c52b2`):**
  - `apps/mcp/composio/worker.js:25-52` (`callComposio`)
  - `apps/mcp/composio/worker.js:281-294` (`proxyRouter`)
- **Fix branch:** `solution211-composio-mcp-fetch-deadlines-and-cap` (`cddb2b8`, off `origin/main` `55c52b2`) — fork PR [#233](https://github.com/NamanSoni78/pollinationsai/pull/233)
- **Dedup:** Checked `issues/` through `#215` and `fork` branches; no prior issue covers `apps/mcp/composio/worker.js` fetch deadlines or response byte caps.

## Root cause

1. Neither `callComposio()` (all `backend.composio.dev` API calls) nor `proxyRouter()` (MCP JSON-RPC forwarding to `session.mcp.url`) passes `AbortSignal.timeout(...)` to `fetchImpl`, and `callComposio()` omits `redirect: "manual"`.
2. `callComposio()` buffers upstream responses via `await response.json()` with no byte cap or stream cancellation.
3. Because `composio` is a billed `usage_receipt` MCP server with preflight D1 wallet holds in `gen.pollinations.ai/src/routes/mcp.ts`, a stalled upstream connection or oversized API response can hang or OOM the Worker before `withMcpUsageHeaders` emits a receipt and settles/releases the hold.

## Safe offline verification ($0 live spend)

- **RED on pristine `55c52b2`:** Direct Node 24 invocation of `createWorker` confirmed `init.signal` was `undefined` on both `callComposio` and `proxyRouter` fetches.
- **GREEN on `solution211-composio-mcp-fetch-deadlines-and-cap` (`cddb2b8`):** `node --test apps/mcp/composio/worker.test.js` passes **11/11** (8 existing + 3 new regression tests verifying `AbortSignal` & `redirect: "manual"` on both paths, 25ms stall abort emitting `502` with `x-pollinations-mcp-status: 502` and `x-pollinations-mcp-cost: 0`, and stream cancellation on oversized API responses).

## Fix

1. Enforce `AbortSignal.timeout(30_000)` + `redirect: "manual"` in `callComposio()` and `AbortSignal.timeout(60_000)` in `proxyRouter()` (configurable via `createWorker` options for deterministic testing).
2. Replace `await response.json()` in `callComposio()` with `readResponseText(response, MAX_COMPOSIO_API_BYTES, ...)` (`4 MiB`) + `JSON.parse`, cancelling `response.body` in `finally`.
3. Added 3 regression tests in `apps/mcp/composio/worker.test.js`.
