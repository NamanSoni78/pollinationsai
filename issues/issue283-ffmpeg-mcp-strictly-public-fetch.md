# Issue 283: Missing `global_fetch_strictly_public` Runtime SSRF Guard in FFmpeg MCP Worker

- **Severity:** High
- **Target:** `apps/mcp/ffmpeg/wrangler.jsonc`, `apps/mcp/ffmpeg/worker.test.js`
- **Branch / Commit:** `solution249-ffmpeg-mcp-strictly-public-fetch` (`a856722`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/297

## Root Cause
`apps/mcp/ffmpeg/worker.js` fetches caller-supplied `https://` media URLs via `globalThis.fetch(url, { redirect: "manual" })`. `validateUserMediaUrl` (`shared/user-media-url.ts`) only performs syntactic checks (`localhost` and literal IP addresses) and cannot inspect DNS resolution. Unlike the other MCP workers (`pollinations`, `code-mode`, `packages`, `research`, `news`, `network`, `machines`, `calculators`, `repo`, `ask-jev`), `apps/mcp/ffmpeg/wrangler.jsonc` omitted `"global_fetch_strictly_public"` in `compatibility_flags`, leaving DNS-based private-IP resolution and internal same-zone routing unblocked at the Cloudflare Workers runtime layer.

## Fix
Added `"global_fetch_strictly_public"` to top-level `compatibility_flags` in `apps/mcp/ffmpeg/wrangler.jsonc` (inherited by `env.staging`).

## Offline Verification
- Added a contract test in `apps/mcp/ffmpeg/worker.test.js` asserting `wrangler.jsonc` `compatibility_flags` includes `"global_fetch_strictly_public"`.
- Verified RED (15/16 passing, 1 failed) -> GREEN (`npm test` 16/16 passing) and `wrangler deploy --dry-run --containers-rollout=none --env=""` clean (`$0` live-probe spend).
