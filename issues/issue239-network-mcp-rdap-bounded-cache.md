# Issue #239: Unbounded In-Memory RDAP Cache Retains Raw Up-to-8 MiB Payloads (`apps/mcp/network`)

- **Severity:** High (Worker Isolate Memory Exhaustion / OOM DoS)
- **Affected Files:**
  - `apps/mcp/network/tools/rdap.js` (lines 7–42, 61–147)
- **Fix Branch:** `solution239-network-mcp-rdap-bounded-cache` (`e178c2f7`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/258
- **Base Commit:** `pollinations/pollinations@4090ef71`

## Root Cause
`lookup()` in `apps/mcp/network/tools/rdap.js` parsed up to `8 MiB` of raw RDAP JSON (`readResponseText(..., 8 * 1024 * 1024)`) into a full V8 object graph and cached the entire unprojected payload in a module-level `Map` capped only by entry count (`MAX_CACHE = 200`) with a 10-minute TTL and no byte budget—allowing up to ~`1.6 GiB` of raw JSON (multi-GiB V8 heap) to accumulate inside a 128 MiB Cloudflare Worker isolate even though all three tools (`asn_whois`, `domain_whois`, `ip_whois`) immediately discard almost the entire document and return a ~1 KiB summary. Refreshing an expired entry at capacity also evicted an unrelated oldest key before replacing the expired entry.

## Fix
- Passed a `project` callback into `lookup(kind, target, project)` so only the compact projected tool summary is cached; raw `entities`, `notices`, `remarks`, and `links` are never retained in `cache`.
- Enforced `MAX_CACHE_BYTES = 2 * 1024 * 1024` (2 MiB total) and `MAX_ENTRY_BYTES = 64 * 1024` (64 KiB per projected entry) alongside `MAX_CACHE = 200`, deleting expired entries for the refreshed URL before checking capacity and evicting oldest entries until both count and byte budgets fit.

## Isolated Unit Test Verification
Verified offline with Vitest (`apps/mcp/network/tools/rdap.test.js`): **2/2 passing**:
1. A 2 MiB padded RDAP JSON response caches only the projected summary (`< 1 KiB` tracked cache bytes) and serves the second lookup from cache (`fetch` called once).
2. A projected summary exceeding `64 KiB` is not cached, and 80 distinct medium queries stay within `MAX_CACHE_BYTES` (`<= 2 MiB`) via FIFO eviction.
3. `esbuild` transpile check on `apps/mcp/network/tools/rdap.js` passed cleanly.
4. Live spend: `$0` (100% offline unit tests).
