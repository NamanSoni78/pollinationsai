# Issue 308: Unvalidated Multi-Hop Redirect Following (SSRF & HTTPS Downgrade) in Network MCP RDAP Lookups

- **Severity:** High
- **Base Commit:** `43784088` (`upstream/main`)
- **Affected Files:** `apps/mcp/network/tools/rdap.js` (lines 10–42)
- **Fix Branch:** `solution278-network-mcp-rdap-redirect-ssrf-guard` (`42630823`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/334

## Root Cause
`lookup()` in `apps/mcp/network/tools/rdap.js` queries `https://rdap.org/{autnum,domain,ip}/{target}` with `redirect: "follow"`. Because `rdap.org` is a bootstrap redirector that delegates to decentralized third-party TLD/RIR/registrar RDAP servers, automatic redirect following permits up to 20 unvalidated hops—including redirects to loopback/private IP addresses, internal hostnames (`*.local`, `*.internal`), custom ports, embedded credentials, and `https://` to `http://` downgrades. In contrast, sibling `apps/mcp/network/tools/http.js` uses `redirect: "manual"`, `publicUrl()`, and a 5-hop cap.

## Safe Verification (Offline Unit Tests)
Verified offline with `esbuild` + `node --experimental-global-webcrypto --test` against `apps/mcp/network/worker.test.js` using mocked `globalThis.fetch` (zero live network requests):
- Valid HTTPS public registry redirects (`302` -> `https://rdap.verisign.com/...`) succeed with `redirect: "manual"` on every hop.
- Redirects to `http://` (downgrade), `https://127.0.0.1/...`, `https://metadata.internal/...`, and custom ports (`:8443`) are rejected before issuing a second `fetch` (`calls === 1`).
- Redirect chains exceeding 5 hops fail with `RDAP stopped after five redirects`.

## Fix
Replaced `redirect: "follow"` in `apps/mcp/network/tools/rdap.js` with a bounded manual redirect loop (`MAX_REDIRECTS = 5`, shared 10s `AbortSignal.timeout`), cancelling each redirect response body and validating every resolved `Location` URL with `publicUrl()` plus `next.protocol === "https:"`.
