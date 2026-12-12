# Issue 319 — Unvalidated Multi-Hop Redirect Following in Packages and Research MCP Fetch Helpers

- **Severity:** High (redirect-based SSRF, HTTPS downgrade, and POST redirect forwarding)
- **Affected:** `apps/mcp/packages/fetch.js`, `apps/mcp/research/fetch.js`
- **Base commit:** `pollinations/pollinations` `main` @ `4378408` (2026-12-12)
- **Fix branch:** `solution319-mcp-packages-research-redirect-ssrf-guard` (`1ad654e`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/359

## Root Cause

Both MCP fetch helpers used `redirect: "follow"` with no hop cap, protocol check, or destination host validation, and `packages/fetch.js` also allowed redirects on JSON `POST` requests.

## Safe Offline Verification (`$0` live spend)

- Offline `esbuild` bundle + `node --test` (`3/3` passing) verifying valid HTTPS redirects succeed with `redirect: "manual"`, while `http://` downgrades, loopback/link-local IPs, `.internal` hosts, credentialed URLs, non-443 ports, >5 hops, and `POST` redirects are blocked on hop 1.

## Fix

- Replaced `redirect: "follow"` with a 5-hop `redirect: "manual"` loop validating every `Location` via `validateUserMediaUrl()` + HTTPS-only + port 443 + `.internal`/`.local` rejection, cancelling intermediate 3xx bodies, and rejecting redirects on `POST` requests with bodies.
