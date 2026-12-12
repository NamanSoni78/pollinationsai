# Issue 201 — Unvalidated outbound egress, redirect-chain SSRF, and missing fetch deadline in `computer` MCP

- **Severity:** High (SSRF to loopback/RFC1918/link-local/platform-zone hosts, 30x redirect bypass, and unbudgeted egress hangs)
- **Affected (HEAD `55c52b2`):**
  - `apps/mcp/computer/src/index.ts:87-98` (`Egress.fetch`)
- **Fix branch:** `solution201-computer-egress-ssrf-guard` (`68ee7a5`, off `origin/main` `55c52b2`) — fork PR [#229](https://github.com/NamanSoni78/pollinationsai/pull/229)
- **Dedup:** Checked `issues/` through #199; prior `computer` entry #168 covered exit-code billing only; SSRF entries (#11, #14, #57, #78, #127) covered `polli-scraper`, `user-media`, and `community-endpoints`, not `apps/mcp/computer`.

## Root cause

`Egress.fetch()` (`apps/mcp/computer/src/index.ts:87-98`) serves as the `http-gateway` for both `WorkerShellBackend` (`curl`) and `CodemodeBackend` (`javascript` `fetch()`), yet forwards `fetch(outbound)` with no destination URL validation, no platform-zone host restriction, default `redirect: "follow"` (allowing public URLs to redirect to internal/platform hosts), and no `AbortSignal.timeout(...)` deadline.

## Safe offline verification ($0 live spend)

Verified statically and via offline Node `node --test` check (`test_201.mjs`) against `apps/mcp/computer/src/index.ts`:
- **RED on pristine `55c52b2`:** `Egress.fetch()` calls `fetch(outbound)` directly with no `validateUserMediaUrl` / `isBlockedHostname` check, no manual redirect validation, and no timeout signal.
- **GREEN on `solution201-computer-egress-ssrf-guard` (`68ee7a5`):** `assertPublicEgressUrl` validates initial URLs and every manual redirect target (max 5 hops) against `validateUserMediaUrl`, `isBlockedHostname`, and platform-zone suffixes (`.pollinations.ai`, `.myceli.ai`, `.workers.dev`, `.internal`, `.local`, `.localhost`, `.arpa`, `.onion`), strips `Authorization`/`Cookie` on cross-origin redirects, and enforces `AbortSignal.timeout(30_000)`.

## Fix

Added `assertPublicEgressUrl()` and hardened `Egress.fetch()` in `apps/mcp/computer/src/index.ts` with destination validation, manual redirect re-validation (max 5 hops), cross-origin credential stripping, and a 30s `AbortSignal.timeout`.
