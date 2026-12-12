# Issue 295 (PR #327) — `apps/mcp/composio`: Unbounded `POST /connections` Body, Missing Input Validation, and Proxy Auth/Cookie Header Leakage

- **Severity:** Medium–High (memory exhaustion DoS + unvalidated `callbackUrl` forwarding + caller `Authorization`/`Cookie` leakage to third-party MCP endpoints)
- **Affected File:** `apps/mcp/composio/worker.js`
- **Fix Branch:** `solution295-composio-connections-bounds-and-proxy-header-strip` (`185a03a`)
- **Fork PR:** https://github.com/NamanSoni78/pollinationsai/pull/327

## Root Cause
1. `handleManagement()` parsed `POST /connections` via unbounded `await request.json()`, did not validate `body.toolkit` or `body.callbackUrl` (permitting non-HTTPS/custom schemes), and surfaced malformed JSON as HTTP `500` instead of `400`.
2. `proxyRouter()` copied incoming `request.headers` and only deleted `MCP_USER_ID_HEADER` and `MCP_USER_GITHUB_HEADER`, forwarding any caller `Authorization` or `Cookie` header to `session.mcp.url` alongside `x-api-key`.

## Defensive Fix
- Added `readConnectionRequestBody()` with a `64 KiB` streaming byte cap (`413` on overflow), strict JSON object parsing (`400` on invalid JSON/shape), `TOOLKIT_SLUG_RE` validation, and `https:` protocol enforcement for `callbackUrl`.
- Stripped `authorization`, `cookie`, and `host` headers in `proxyRouter()` before forwarding to `session.mcp.url`.

## Offline Verification
- `tsx --test apps/mcp/composio/worker.test.js`: **18/18 passing** (`$0` live spend), including regression tests for `Authorization`/`Cookie` header stripping and `400`/`413` rejection on malformed, non-HTTPS, or oversized `POST /connections` payloads.
