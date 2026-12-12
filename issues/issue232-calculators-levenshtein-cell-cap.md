# Issue 232 — Calculators MCP `levenshtein` allows 10,000 × 10,000 (100M) synchronous DP iterations per call, starving the shared Cloudflare Worker isolate

- **Severity:** High (availability / CPU starvation on the shared `calculators-mcp` Worker isolate)
- **Affected (`upstream/main` `55c52b27f`):**
  - `apps/mcp/calculators/tools/levenshtein.js:53-66` — `a` and `b` are each independently capped at `10,000` characters via zod (`z.string().max(10000)`), with no cap on the DP cell product `s1.length * s2.length`. Unlike `apps/mcp/calculators/tools/diff.js:159` (which caps both sides at 2,000 lines), `computeLevenshtein` executes up to `10,000 * 10,000 = 100,000,000` synchronous inner-loop iterations per tool call.
- **Fix branch:** `solution201-calculators-levenshtein-cell-cap` (`115a69d4b`, off `upstream/main` `55c52b27f`) — fork PR [#238](https://github.com/NamanSoni78/pollinationsai/pull/238)
- **Dedup:** No prior issue covers `apps/mcp/calculators/tools/levenshtein.js`.

## Root cause

`levenshtein` validates each string length independently (`max(10000)`), keeping buffer memory small (`Uint32Array(min(n, m) + 1)` ≈ 40 KB) while leaving synchronous CPU work quadratic (`O(n * m)` = 100M iterations). A single call with two 10,000-character strings blocks the single-threaded Worker event loop for ~180 ms+ on fast server hardware (exceeding Cloudflare Workers' 50 ms CPU budget and stalling concurrent requests on the shared isolate).

## Safe verification (deterministic offline; live probes $0)

- **RED (`55c52b27f`):** Calling `levenshtein({ a: "a".repeat(10000), b: "b".repeat(10000), case_sensitive: true })` executes all 100,000,000 synchronous DP iterations in ~177.7 ms with no error.
- **GREEN (`115a69d4b`):** New regression test in `apps/mcp/calculators/worker.test.js` confirms `5,000 × 5,000` (25M cells) is immediately rejected with a tool error matching `/cell limit/i`, while asymmetric inputs within the 2,000,000-cell budget (`10,000 × 100`) still succeed.
- Full test suite: `npm test` **77/77 passing**; `npm run check` (`wrangler deploy --dry-run`) clean.

## Fix

Enforce `MAX_DP_CELLS = 2_000_000` on `s1.length * s2.length` in `apps/mcp/calculators/tools/levenshtein.js` before invoking `computeLevenshtein`, throwing a descriptive error when exceeded.
